import { ApiProblem } from './openai.ts';
import type { ClosetOperation, ClosetRecord, RecordKind } from '../shared/closetSync.ts';

// Only the small subset of the native Worker bindings used by the closet is needed here.
interface Statement {
  bind(...values: (string | number | null)[]): Statement;
  first<T>(): Promise<T | null>;
  run(): Promise<unknown>;
}
interface Database {
  prepare(sql: string): Statement;
  batch(statements: Statement[]): Promise<{ results: Record<string, unknown>[] }[]>;
}
interface Bucket {
  put(key: string, bytes: ArrayBuffer, options: { httpMetadata: { contentType: string } }): Promise<unknown>;
  get(key: string): Promise<{ body: ReadableStream<Uint8Array>; size: number } | null>;
  delete(key: string | string[]): Promise<void>;
}
export interface ClosetBindings { DB?: Database; BUCKET?: Bucket }
type ReadBlob = (request: Request, maxBytes: number) => Promise<Blob>;

const hashPattern = /^[a-f0-9]{64}$/;
const roles: Record<RecordKind, string[]> = { item: ['image', 'thumb', 'original', 'sourcePhoto'], look: [], page: ['image'] };
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const encoder = new TextEncoder();
const json = (body: unknown) => Response.json(body, { headers });
const empty = () => new Response(null, { status: 204, headers });
const badRequest = () => new ApiProblem(400, 'invalid_request', 'This closet update could not be read.');

async function sha256(bytes: BufferSource) {
  const result = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(result), byte => byte.toString(16).padStart(2, '0')).join('');
}
function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function key(value: Record<string, unknown>): Pick<ClosetRecord, 'kind' | 'id'> {
  const { kind, id } = value;
  if ((kind !== 'item' && kind !== 'look' && kind !== 'page') || typeof id !== 'string' || !id || id.length > 32768) throw badRequest();
  return { kind, id };
}
function record(value: unknown): ClosetRecord {
  if (!object(value) || !object(value.data) || !object(value.files)) throw badRequest();
  const { kind, id } = key(value);
  const data = value.data;
  const identity = kind === 'page' ? 'key' : 'id';
  if (data[identity] !== id || JSON.stringify(data).length > 128 * 1024) throw badRequest();
  if (['image', 'thumb', 'original', 'sourcePhoto', '__proto__', 'constructor', 'prototype'].some(name => Object.hasOwn(data, name))) throw badRequest();
  const files: Record<string, string> = {};
  for (const [name, digest] of Object.entries(value.files)) {
    if (!roles[kind].includes(name) || typeof digest !== 'string' || !hashPattern.test(digest)) throw badRequest();
    files[name] = digest;
  }
  if ((kind !== 'look' && !files.image) || (kind === 'item' && !files.thumb)) throw badRequest();
  return { kind, id, data, files };
}
function operation(value: unknown): ClosetOperation {
  if (!object(value)) throw badRequest();
  if (value.type === 'put') return { type: 'put', record: record(value.record) };
  if (value.type === 'delete') return { type: 'delete', ...key(value) };
  if (value.type === 'reset') return { type: 'reset' };
  throw badRequest();
}

function pendingDeletes(db: Database, account: string) {
  return db.prepare('SELECT object_key FROM closet_garbage WHERE owner = ? LIMIT 1000').bind(account);
}

async function snapshot(db: Database, bucket: Bucket, account: string, request: Request) {
  const since = new URL(request.url).searchParams.get('since');
  const known = request.headers.get('X-Wearly-Account') === account && since !== null && /^\d+$/.test(since)
    && Number.isSafeInteger(Number(since)) ? Number(since) : -1;
  // One D1 transaction pairs a revision with the records that actually belong to it.
  const [head, rows, deletions] = await db.batch([
    db.prepare('SELECT revision, reset_revision FROM closet_heads WHERE owner = ?').bind(account),
    db.prepare(`SELECT kind, id, data, files FROM closet_records WHERE owner = ?1 AND data IS NOT NULL
      AND COALESCE((SELECT revision FROM closet_heads WHERE owner = ?1), 0) != ?2 ORDER BY kind, id`).bind(account, known),
    pendingDeletes(db, account),
  ]);
  await collect(db, bucket, account, deletions.results);
  const revision = Number(head.results[0]?.revision ?? 0);
  if (known === revision) return empty();
  return json({ account, revision, resetRevision: Number(head.results[0]?.reset_revision ?? 0),
    records: rows.results.map(row => ({ kind: row.kind, id: row.id, data: JSON.parse(String(row.data)), files: JSON.parse(String(row.files)) })) });
}

async function upload(db: Database, bucket: Bucket, account: string, digest: string, request: Request, readBlob: ReadBlob) {
  const type = request.headers.get('Content-Type')?.split(';')[0].toLowerCase() || 'application/octet-stream';
  if (!/^image\/(?:jpeg|png|webp|avif|gif|heic|heif)$/.test(type) && type !== 'application/octet-stream')
    throw new ApiProblem(415, 'unsupported_type', 'This photo format could not be saved.');
  const file = await readBlob(request, 16 * 1024 * 1024);
  const bytes = await file.arrayBuffer();
  if (!bytes.byteLength || await sha256(bytes) !== digest) throw new ApiProblem(400, 'invalid_photo', 'This photo did not finish uploading.');

  // Reserve a unique R2 key per incarnation of a digest. A late delete can never remove a replacement.
  const stored = await db.prepare(`INSERT INTO closet_files (owner, digest, object_key, content_type, touched_at)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT (owner, digest) DO UPDATE SET touched_at = excluded.touched_at
    RETURNING object_key, content_type, ready`).bind(account, digest, `closets/${account}/${digest}/${crypto.randomUUID()}`, type, Date.now())
    .first<{ object_key: string; content_type: string; ready: number }>();
  if (!stored) throw new Error('Closet file reservation failed');
  if (!stored.ready) {
    await bucket.put(stored.object_key, bytes, { httpMetadata: { contentType: stored.content_type } });
    const saved = await db.prepare(`UPDATE closet_files SET ready = 1 WHERE owner = ? AND digest = ? AND object_key = ?
      RETURNING digest`).bind(account, digest, stored.object_key).first();
    if (!saved) {
      await bucket.delete(stored.object_key);
      throw new ApiProblem(424, 'missing_photo', 'Please upload this photo again.', true);
    }
  }
  return empty();
}

async function download(db: Database, bucket: Bucket, account: string, digest: string) {
  const file = await db.prepare(`SELECT f.object_key, f.content_type FROM closet_files f WHERE f.owner = ? AND f.digest = ? AND f.ready = 1
    AND EXISTS (SELECT 1 FROM closet_records r, json_each(r.files) photo
      WHERE r.owner = f.owner AND r.data IS NOT NULL AND photo.value = f.digest)`).bind(account, digest)
    .first<{ object_key: string; content_type: string }>();
  const missing = () => new ApiProblem(404, 'photo_not_found', 'This closet photo is unavailable.');
  if (!file) throw missing();
  const image = await bucket.get(file.object_key);
  if (!image) throw missing();
  return new Response(image.body, { headers: { ...headers, 'Content-Type': file.content_type, 'Content-Length': String(image.size) } });
}

async function collect(db: Database, bucket: Bucket, account: string, jobs: Record<string, unknown>[]) {
  const keys = jobs.map(row => String(row.object_key));
  if (!keys.length) return;
  // File access was revoked in the metadata transaction. R2 keys are never reused.
  // If the bucket or D1 is temporarily unavailable, another request retries the same jobs.
  try {
    await bucket.delete(keys);
    await db.prepare('DELETE FROM closet_garbage WHERE owner = ? AND object_key IN (SELECT value FROM json_each(?))')
      .bind(account, JSON.stringify(keys)).run();
  } catch { /* The durable jobs remain. */ }
}

async function change(db: Database, bucket: Bucket, account: string, payload: unknown, importing: boolean) {
  if (!object(payload)) throw badRequest();
  const id = importing ? payload.migrationId : payload.mutationId;
  const base = importing ? 0 : payload.base;
  const raw = importing ? payload.records : payload.operations;
  if (typeof id !== 'string' || !id || id.length > 256 || typeof base !== 'number' || !Number.isSafeInteger(base) || base < 0
      || !Array.isArray(raw) || raw.length > 64 || (!importing && raw.length === 0)) throw badRequest();
  const operations: ClosetOperation[] = importing ? raw.map(value => ({ type: 'put', record: record(value) })) : raw.map(operation);
  const reset = operations.some(op => op.type === 'reset');
  if (reset && operations.length !== 1) throw badRequest();
  const requestId = (importing ? 'import:' : 'change:') + id;
  const attempt = crypto.randomUUID();
  const fence = [account, requestId, attempt];
  // A fresh attempt token fences every statement inside this D1 transaction. Only the caller
  // that wins the base revision and inserts the receipt can change records or unlink media.
  const receipt = 'FROM closet_receipts WHERE owner = ?1 AND request_id = ?2 AND attempt = ?3';
  const won = `EXISTS (SELECT 1 ${receipt})`;
  const canonical = JSON.stringify(operations, (_key, value) => object(value)
    ? Object.fromEntries(Object.keys(value).sort().map(name => [name, value[name]])) : value);
  const signature = await sha256(encoder.encode(canonical));
  const manifests = JSON.stringify(operations.flatMap(op => op.type === 'put'
    ? [{ kind: op.record.kind, id: op.record.id, files: Object.values(op.record.files) }] : []));
  const queries = [
    db.prepare('INSERT OR IGNORE INTO closet_heads (owner) VALUES (?)').bind(account),
    db.prepare(`INSERT INTO closet_receipts (owner, request_id, attempt, signature, revision)
      SELECT h.owner, ?2, ?3, ?4, h.revision + CASE WHEN ?5 = 1 AND h.reset_revision > 0 THEN 0 ELSE 1 END
      FROM closet_heads h WHERE h.owner = ?1 AND (?5 = 1 OR h.revision = ?6)
      AND NOT EXISTS (
        SELECT 1 FROM json_each(?7) r, json_each(r.value, '$.files') photo
        WHERE (?5 = 0 OR (h.reset_revision = 0 AND NOT EXISTS (
          SELECT 1 FROM closet_records existing WHERE existing.owner = h.owner
          AND existing.kind = json_extract(r.value, '$.kind') AND existing.id = json_extract(r.value, '$.id'))))
        AND NOT EXISTS (SELECT 1 FROM closet_files f WHERE f.owner = h.owner AND f.digest = photo.value AND f.ready = 1))
      ON CONFLICT (owner, request_id) DO NOTHING`).bind(...fence, signature, Number(importing), base, manifests),
  ];
  for (const op of operations) {
    if (op.type === 'reset') {
      queries.push(db.prepare(`DELETE FROM closet_records WHERE owner = ?1 AND ${won}`).bind(...fence));
      continue;
    }
    const { kind, id: recordId } = op.type === 'put' ? op.record : op;
    const data = op.type === 'put' ? JSON.stringify(op.record.data) : null;
    const files = op.type === 'put' ? JSON.stringify(op.record.files) : '{}';
    // A null data value is a tombstone. A second browser's legacy snapshot can fill gaps,
    // while preserving normal edits, individual deletions and the owner's last reset.
    const onConflict = importing
      ? 'AND (SELECT reset_revision FROM closet_heads WHERE owner = ?1) = 0 ON CONFLICT DO NOTHING'
      : 'ON CONFLICT (owner, kind, id) DO UPDATE SET data = excluded.data, files = excluded.files';
    queries.push(db.prepare(`INSERT INTO closet_records (owner, kind, id, data, files)
      SELECT owner, ?4, ?5, ?6, ?7 ${receipt} ${onConflict}`).bind(...fence, kind, recordId, data, files));
  }
  queries.push(
    db.prepare(`UPDATE closet_heads SET revision = (SELECT revision ${receipt}),
      reset_revision = CASE WHEN ?4 = 1 THEN (SELECT revision ${receipt}) ELSE reset_revision END
      WHERE owner = ?1 AND ${won}`).bind(...fence, Number(reset)),
    db.prepare(`UPDATE closet_files SET used = 1 WHERE owner = ?1 AND ${won}
      AND digest IN (SELECT photo.value FROM json_each(?4) r, json_each(r.value, '$.files') photo)`).bind(...fence, manifests),
    // Shared digests remain while any live record references them. Newly staged uploads
    // get a day to commit. Reset also reclaims staging from outstanding device requests.
    db.prepare(`INSERT OR IGNORE INTO closet_garbage (owner, object_key)
      SELECT f.owner, f.object_key FROM closet_files f WHERE f.owner = ?1 AND ${won}
      AND (f.used = 1 OR f.touched_at < ?4 OR ?5 = 1)
      AND f.digest NOT IN (SELECT photo.value FROM closet_records r, json_each(r.files) photo WHERE r.owner = ?1 AND r.data IS NOT NULL)`)
      .bind(...fence, Date.now() - 86_400_000, Number(reset)),
    db.prepare(`DELETE FROM closet_files WHERE owner = ?1 AND ${won}
      AND object_key IN (SELECT object_key FROM closet_garbage WHERE owner = ?1)`).bind(...fence),
    db.prepare(`SELECT h.revision AS current_revision, h.reset_revision, r.revision, r.signature FROM closet_heads h
      LEFT JOIN closet_receipts r ON r.owner = h.owner AND r.request_id = ?2 WHERE h.owner = ?1`).bind(account, requestId),
    pendingDeletes(db, account),
  );
  const results = await db.batch(queries);
  const result = results[results.length - 2].results[0];
  if (result.revision === null) {
    if (!importing && base !== result.current_revision) throw new ApiProblem(409, 'closet_conflict', 'Your closet changed on another device.', true);
    throw new ApiProblem(424, 'missing_photo', 'A closet photo needs to finish uploading.', true);
  }
  if (result.signature !== signature) throw new ApiProblem(409, 'request_reused', 'This closet update has already been used.');
  await collect(db, bucket, account, results[results.length - 1].results);
  return json({ revision: result.revision, resetRevision: result.reset_revision });
}

export async function closet(request: Request, env: ClosetBindings, path: string, readBlob: ReadBlob) {
  const user = request.headers.get('oai-authenticated-user-id');
  if (!user) throw new ApiProblem(401, 'sign_in_required', 'Sign in to open your closet.');
  const origin = request.headers.get('Origin');
  if ((origin && origin !== new URL(request.url).origin) || request.headers.get('Sec-Fetch-Site') === 'cross-site')
    throw new ApiProblem(403, 'wrong_origin', 'Open Wearly to use your closet.');
  const { DB: db, BUCKET: bucket } = env;
  if (!db || !bucket) throw new ApiProblem(503, 'closet_unavailable', 'Your closet could not connect just now.', true);
  // Sites dispatch supplies this site-scoped identity. The browser guard catches account
  // changes between requests and has no part in choosing the owner of a D1 or R2 operation.
  const account = await sha256(encoder.encode(user));
  if (path === '/api/closet' && request.method === 'GET') return snapshot(db, bucket, account, request);
  if (request.headers.get('X-Wearly-Account') !== account) throw new ApiProblem(403, 'wrong_account', 'Reopen Wearly to use this closet.');
  const digest = /^\/api\/closet\/files\/([a-f0-9]{64})$/.exec(path)?.[1];
  if (digest && request.method === 'PUT') return upload(db, bucket, account, digest, request, readBlob);
  if (digest && request.method === 'GET') return download(db, bucket, account, digest);
  if ((path === '/api/closet' || path === '/api/closet/import') && request.method === 'POST') {
    if (!/^application\/json\b/i.test(request.headers.get('Content-Type') ?? ''))
      throw new ApiProblem(415, 'unsupported_type', 'The request format could not be read.');
    const body = await readBlob(request, 2 * 1024 * 1024);
    let payload: unknown;
    try { payload = JSON.parse(await body.text()); } catch { throw badRequest(); }
    return change(db, bucket, account, payload, path.endsWith('/import'));
  }
  if (digest || path === '/api/closet' || path === '/api/closet/import') throw new ApiProblem(405, 'method_not_allowed', 'This closet action is unavailable.');
  throw new ApiProblem(404, 'not_found', 'Unknown closet route.');
}
