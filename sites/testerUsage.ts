import { ApiProblem } from "./problem.ts";

// D1's SQL surface used by the Worker and the local SQLite runner.
interface Statement {
  bind(...values: (string | number)[]): Statement;
  run(): Promise<{ meta: { changes: number } }>;
  first<T>(): Promise<T | null>;
}
export interface UsageDB {
  prepare(sql: string): Statement;
  batch(statements: Statement[]): Promise<{ meta: { changes: number } }[]>;
}

type ImageKind = "tidy" | "editorial";
type Attempt = ImageKind | "recognition" | "other";
const DAILY_IMAGES = { tidy: 10, editorial: 3 };
const DAY = 86_400;
const BURST = 300;
// The longest supported job requests two Editorial images, each with a four-minute edit timeout.
const LEASE = 20 * 60;

export class UsageProblem extends ApiProblem {
  constructor(status: number, code: string, message: string, readonly retryAfter?: number) {
    super(status, code, message, retryAfter !== undefined);
  }
}

export async function imageRequestId(request: Request, body: unknown) {
  const key = request.headers.get("Idempotency-Key");
  if (key !== null) {
    if (!/^[A-Za-z0-9_-]{16,80}$/.test(key)) {
      throw new ApiProblem(400, "invalid_request", "This image request could not be read.");
    }
    return key;
  }
  // Older clients omit a key. Only an opaque digest enters the usage ledger.
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(body)));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

// Admit the entire set of counters or none. Each counter has one row per account even as days roll over.
// Raw attempts include failed calls. The higher safety ceilings bound paid retries and recognition work.
export async function admitAttempt(db: UsageDB, account: string, kind: Attempt, units = 1) {
  const now = Math.floor(Date.now() / 1000);
  const day = Math.floor(now / DAY);
  const window = Math.floor(now / BURST);
  const daily = { recognition: 30, tidy: 30, editorial: 9, other: 250 }[kind];
  const result = await db.prepare(`
    WITH guards(kind, bucket, cost, cap) AS (
      VALUES ('burst', ?2, 1, 120), ('daily', ?3, 1, 250), (?4, ?3, ?5, ?6)
    )
    INSERT INTO tester_attempts(account, kind, bucket, used)
    SELECT ?1, kind, bucket, cost FROM guards
    WHERE NOT EXISTS (
      SELECT 1 FROM guards g JOIN tester_attempts a ON a.account = ?1 AND a.kind = g.kind
      WHERE a.bucket > g.bucket OR (a.bucket = g.bucket AND a.used + g.cost > g.cap)
    )
    ON CONFLICT(account, kind) DO UPDATE SET
      used = CASE WHEN tester_attempts.bucket = excluded.bucket THEN tester_attempts.used + excluded.used ELSE excluded.used END,
      bucket = excluded.bucket
  `).bind(account, window, day, kind, units, daily).run();
  if (result.meta.changes > 0) return;
  const burst = await db.prepare(
    "SELECT used FROM tester_attempts WHERE account = ? AND kind = 'burst' AND bucket = ?",
  ).bind(account, window).first<{ used: number }>();
  if (burst && burst.used >= 120) {
    throw new UsageProblem(429, "slow_down", "Give the stylist a few minutes and try again.", (window + 1) * BURST - now);
  }
  throw new UsageProblem(429, "tester_attempt_limit", "Today’s request limit is reached. Try again after 00:00 UTC.", (day + 1) * DAY - now);
}

export async function withImageQuota(
  db: UsageDB, account: string, kind: ImageKind, requestId: string, units: number,
  generate: () => Promise<Response>,
): Promise<Response> {
  const now = Math.floor(Date.now() / 1000);
  const day = Math.floor(now / DAY);
  const token = crypto.randomUUID();
  // A NULL lease marks a successful generation. A finite lease recovers a slot after a Worker dies.
  // The conditional write runs on the database primary, including the check for occupied slots.
  const [, reservation] = await db.batch([
    db.prepare("DELETE FROM tester_image_jobs WHERE account = ? AND kind = ? AND day < ?")
      .bind(account, kind, day - 1),
    db.prepare(`
      INSERT INTO tester_image_jobs(account, kind, request_id, day, units, token, lease_until)
      SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7 WHERE
        (SELECT COALESCE(SUM(units), 0) FROM tester_image_jobs
         WHERE account = ?1 AND kind = ?2 AND day = ?4 AND (lease_until IS NULL OR lease_until > ?8)) + ?5 <= ?9
      ON CONFLICT(account, kind, request_id) DO UPDATE SET
        day = excluded.day, units = excluded.units, token = excluded.token, lease_until = excluded.lease_until
      WHERE tester_image_jobs.lease_until <= ?8
    `).bind(account, kind, requestId, day, units, token, now + LEASE, now, DAILY_IMAGES[kind]),
  ]);
  if (!reservation.meta.changes) {
    const existing = await db.prepare(
      "SELECT lease_until FROM tester_image_jobs WHERE account = ? AND kind = ? AND request_id = ?",
    ).bind(account, kind, requestId).first<{ lease_until: number | null }>();
    if (existing?.lease_until === null) {
      throw new UsageProblem(409, "image_already_made", "This image request has already finished.");
    }
    if (existing?.lease_until && existing.lease_until > now) {
      throw new UsageProblem(409, "image_in_progress", "This image is already being made.", 5);
    }
    const message = kind === "tidy"
      ? "The daily limit is 10 AI-tidied pieces. Keep the original crops or try after 00:00 UTC."
      : "The daily limit is 3 Editorials. Try again after 00:00 UTC.";
    throw new UsageProblem(429, "tester_image_limit", message, (day + 1) * DAY - now);
  }

  const release = () => db.prepare(
    "DELETE FROM tester_image_jobs WHERE account = ? AND kind = ? AND request_id = ? AND token = ? AND lease_until IS NOT NULL",
  ).bind(account, kind, requestId, token).run();
  let response: Response;
  try {
    await admitAttempt(db, account, kind, units);
    response = await generate();
  } catch (err) {
    await release();
    throw err;
  }
  if (!response.ok) {
    await release();
    return response;
  }
  // Fence late completions so a reclaimed slot can never be spent twice.
  const settled = await db.prepare(`
    UPDATE tester_image_jobs SET lease_until = NULL
    WHERE account = ? AND kind = ? AND request_id = ? AND token = ? AND lease_until > ?
  `).bind(account, kind, requestId, token, Math.floor(Date.now() / 1000)).run();
  if (!settled.meta.changes) throw new ApiProblem(503, "image_expired", "This image took too long. Please try again.", true);
  return response;
}
