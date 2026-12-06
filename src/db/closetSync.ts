import Dexie from "dexie";
import type { ClosetOperation, ClosetRecord, ClosetSnapshot, RecordKind } from "../../shared/closetSync.ts";
import type { Change, Flight, RowKey, SyncState, Values, WearlyDB } from "./db.ts";

const fileFields = new Set(["image", "thumb", "original", "sourcePhoto"]);
const kinds: RecordKind[] = ["item", "look", "page"];
const keyOf = (kind: RecordKind, id: string) => JSON.stringify([kind, id]);
const batchSize = 12;
export class SyncError extends Error {
  status: number;
  constructor(status: number) { super(`Closet request failed (${status})`); this.status = status; }
}

export type ClosetFetch = (url: string, init?: RequestInit) => Promise<Response>;
export class ClosetAPI {
  constructor(private request: ClosetFetch, readonly account?: string) {}

  async call(path = "", init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    if (this.account) headers.set("X-Wearly-Account", this.account);
    const response = await this.request("/api/closet" + path, {
      ...init, headers, cache: "no-store", credentials: "same-origin", redirect: "error",
    });
    if (!response.ok) throw new SyncError(response.status);
    return response;
  }

  async snapshot(since?: number): Promise<ClosetSnapshot | undefined> {
    const res = await this.call(since === undefined ? "" : `?since=${since}`);
    if (res.status === 204) return undefined;
    if (!res.headers.get("Content-Type")?.includes("application/json")) throw new SyncError(401);
    const snapshot: ClosetSnapshot = await res.json();
    if (!snapshot.account || (this.account && this.account !== snapshot.account)) throw new SyncError(403);
    return snapshot;
  }
}

async function digest(blob: Blob) {
  const bytes = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
}

/** File references are account-private. Reuse known bytes while building a batch. */
class Uploads {
  private available: Set<string>;
  constructor(private api: ClosetAPI, snapshot: ClosetSnapshot) {
    this.available = new Set(snapshot.records.flatMap(row => Object.values(row.files)));
  }
  async file(blob: Blob) {
    const hash = await digest(blob);
    if (!this.available.has(hash)) {
      await this.api.call("/files/" + hash, { method: "PUT", body: blob,
        headers: { "Content-Type": blob.type || "application/octet-stream" } });
      this.available.add(hash);
    }
    return hash;
  }
  async apply(record: ClosetRecord, values: Values, previousPhotos?: Record<string, Blob>) {
    for (const [path, value] of Object.entries(values)) {
      if (fileFields.has(path)) {
        const before = previousPhotos?.[path];
        if (value instanceof Blob && before && before.size === value.size && await digest(before) === await digest(value)) continue;
        if (value instanceof Blob) record.files[path] = await this.file(value);
        else if (value == null) delete record.files[path];
      } else {
        Dexie.setByKeyPath(record.data, path, value);
      }
    }
    return record;
  }
}

/** Replay the edit's actual changed fields on the latest server copy. A removed piece stays removed. */
async function operationsFor(changes: Change[], snapshot: ClosetSnapshot, uploads: Uploads) {
  if (changes[0].action === "reset") return [{ type: "reset" }] satisfies ClosetOperation[];
  const records = new Map(snapshot.records.map(row => [keyOf(row.kind, row.id), row]));
  const operations = new Map<string, ClosetOperation>();
  for (const change of changes) {
    if (change.action === "reset") break;
    const { kind, id } = change;
    const key = keyOf(kind, id);
    const current = records.get(key);
    if (change.action === "delete") {
      if (records.delete(key)) operations.set(key, { type: "delete", kind, id });
      continue;
    }
    if (change.action === "create" ? current : !current) continue;
    const record = await uploads.apply(current ? structuredClone(current) : { kind, id, data: {}, files: {} }, change.values, change.previousPhotos);
    records.set(key, record);
    operations.set(key, { type: "put", record });
  }
  return [...operations.values()];
}

/** A single synchronizer belongs to one verified account and one browser database. */
export class ClosetSync {
  private running?: Promise<void>;
  constructor(readonly db: WearlyDB, readonly api: ClosetAPI) {}

  run(initial?: ClosetSnapshot) {
    if (!this.running) this.running = this.synchronize(initial).finally(() => { this.running = undefined; });
    return this.running;
  }

  private async synchronize(initial?: ClosetSnapshot) {
    let snapshot = initial;
    let conflicts = 0;
    for (;;) {
      const state = await this.db.state.get("closet");
      if (!state || state.account !== this.api.account) throw new SyncError(403);
      if (state.flight) {
        if (!await this.send(state.flight) && ++conflicts >= 5) throw new SyncError(409);
        snapshot = undefined;
        continue;
      }
      const pending = await this.db.changes.orderBy("seq").limit(batchSize).toArray();
      if (snapshot && (snapshot.revision < state.revision || snapshot.resetRevision < state.resetRevision)) snapshot = undefined;
      if (!snapshot) {
        const upToDate = !state.migration && !pending.length && state.revision >= 0;
        snapshot = await this.api.snapshot(upToDate ? state.revision : undefined);
        if (!snapshot) return;
      }
      if (snapshot.account !== state.account) throw new SyncError(403);
      if (snapshot.resetRevision > state.resetRevision) {
        // An authenticated reset is a barrier: stale offline edits cannot restore old records.
        await this.db.transaction("rw", this.db.tables, async () => {
          const latest = await this.db.state.get("closet");
          if (!latest || latest.resetRevision >= snapshot!.resetRevision) return;
          await Promise.all([this.db.changes.clear(), this.db.mirrors.clear(), this.db.items.clear(), this.db.looks.clear(), this.db.magazinePages.clear()]);
          await this.db.state.update("closet", { resetRevision: snapshot!.resetRevision, revision: -1,
            flight: undefined, migration: undefined, generation: latest.generation + 1 });
        });
        continue;
      }
      const uploads = new Uploads(this.api, snapshot);
      if (state.migration) {
        const { id, keys, next } = state.migration;
        const rows = keys.slice(next, next + batchSize);
        const records: ClosetRecord[] = [];
        for (const [kind, rowId] of rows) {
          const local = await this.db.rows(kind).get(rowId);
          if (local) records.push(await uploads.apply({ kind, id: rowId, data: {}, files: {} }, local));
        }
        await this.stage(state, { mode: "import", id: `${id}-${next}`, records, next: next + rows.length });
        continue;
      }
      if (pending.length) {
        const reset = pending.findIndex(change => change.action === "reset");
        const changes = reset === -1 ? pending : pending.slice(0, reset || 1);
        const operations = await operationsFor(changes, snapshot, uploads);
        const through = changes[changes.length - 1].seq!;
        if (operations.length) {
          await this.stage(state, { mode: "write", id: crypto.randomUUID(), base: snapshot.revision, operations, through });
        } else {
          // Another device already removed the record or imported the same sample ID.
          await this.db.transaction("rw", [this.db.changes, this.db.state], async () => {
            await this.db.changes.where("seq").belowOrEqual(through).delete();
            await this.db.state.update("closet", { revision: -1 });
          });
        }
        continue;
      }
      if (await this.hydrate(snapshot)) return;
      snapshot = undefined;
    }
  }

  /** Store the exact request before sending; a crash or lost response reuses its receipt. */
  private async stage(state: SyncState, flight: Flight) {
    await this.db.transaction("rw", [this.db.state, this.db.changes], async () => {
      const latest = await this.db.state.get("closet");
      if (!latest || latest.flight || latest.generation !== state.generation) return;
      if (flight.mode === "import" && latest.migration?.next !== state.migration?.next) return;
      if (flight.mode === "write" && !await this.db.changes.get(flight.through)) return;
      await this.db.state.update("closet", { flight });
    });
  }

  private async send(flight: Flight) {
    const importing = flight.mode === "import";
    const payload = importing ? { migrationId: flight.id, records: flight.records }
      : { mutationId: flight.id, base: flight.base, operations: flight.operations };
    let revision: number | undefined;
    try {
      // A legacy row may have been deleted locally before its migration batch was read.
      if (!importing || flight.records.length) {
        const res = await this.api.call(importing ? "/import" : "", { method: "POST",
          headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
        ({ revision } = await res.json());
      }
    } catch (err) {
      if (!(err instanceof SyncError && (err.status === 409 || err.status === 424))) throw err;
      await this.db.transaction("rw", this.db.state, async () => {
        if ((await this.db.state.get("closet"))?.flight?.id === flight.id)
          await this.db.state.update("closet", { flight: undefined });
      });
      return false;
    }
    await this.db.transaction("rw", [this.db.state, this.db.changes], async () => {
      const state = await this.db.state.get("closet");
      if (state?.flight?.id !== flight.id) return;
      if (flight.mode === "import" && state.migration) {
        const migration = flight.next < state.migration.keys.length ? { ...state.migration, next: flight.next } : undefined;
        await this.db.state.update("closet", { migration, revision: -1, flight: undefined });
      } else if (flight.mode === "write") {
        await this.db.changes.where("seq").belowOrEqual(flight.through).delete();
        const resetRevision = flight.operations[0].type === "reset" && revision !== undefined ? revision : state.resetRevision;
        await this.db.state.update("closet", { revision: -1, flight: undefined, resetRevision });
      }
    });
    return true;
  }

  /** Stage downloaded photos before touching the local closet; a failed download leaves the cache intact. */
  private async hydrate(snapshot: ClosetSnapshot) {
    const mirrors = new Map((await this.db.mirrors.toArray()).map(row => [keyOf(row.kind, row.id), row]));
    const incoming = new Set(snapshot.records.map(row => keyOf(row.kind, row.id)));
    const removed: RowKey[] = [];
    for (const kind of kinds) {
      for (const id of await this.db.rows(kind).toCollection().primaryKeys()) if (!incoming.has(keyOf(kind, id))) removed.push([kind, id]);
    }
    const updates: { record: ClosetRecord; values: Values }[] = [];
    const fetched = new Map<string, Blob>();
    for (const record of snapshot.records) {
      const prior = mirrors.get(keyOf(record.kind, record.id));
      if (prior && JSON.stringify(prior) === JSON.stringify(record)) continue;
      const local = await this.db.rows(record.kind).get(record.id);
      const values = { ...record.data, [record.kind === "page" ? "key" : "id"]: record.id } as Values;
      for (const [field, hash] of Object.entries(record.files)) {
        const cached = local?.[field];
        let blob = fetched.get(hash);
        if (cached instanceof Blob && (prior?.files[field] === hash || await digest(cached) === hash)) blob = cached;
        if (!blob) {
          blob = await (await this.api.call("/files/" + hash)).blob();
          if (await digest(blob) !== hash) throw new Error("Incomplete closet photo");
        }
        fetched.set(hash, blob);
        values[field] = blob;
      }
      updates.push({ record, values });
    }
    return this.db.transaction("rw", this.db.tables, async () => {
      const state = await this.db.state.get("closet");
      if (!state || state.account !== snapshot.account || state.migration || state.flight || state.revision > snapshot.revision
          || state.resetRevision > snapshot.resetRevision || await this.db.changes.count()) return false;
      for (const [kind, id] of removed) await this.db.rows(kind).delete(id);
      await this.db.mirrors.bulkDelete(removed);
      for (const { record, values } of updates) {
        await this.db.rows(record.kind).put(values);
        await this.db.mirrors.put(record);
      }
      await this.db.state.update("closet", { revision: snapshot.revision });
      return true;
    });
  }
}
