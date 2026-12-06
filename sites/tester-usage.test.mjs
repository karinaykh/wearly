import assert from "node:assert/strict";
import test from "node:test";
import { localUsageDB } from "./local-usage.mjs";
import { admitAttempt, withImageQuota } from "./testerUsage.ts";

function fixture(t) {
  const db = localUsageDB();
  t.after(() => db.close());
  return db;
}
const success = async () => new Response("generated");
const rejectsWith = code => error => error.code === code;

test("parallel tidies for separate pieces admit ten, with independent accounts and Editorial slots", async t => {
  const db = fixture(t);
  let renders = 0;
  const render = async () => { renders++; return success(); };
  const requests = Array.from({ length: 12 }, (_, i) => withImageQuota(db, "tester-a", "tidy", "piece-" + i, 1, render));
  const results = await Promise.allSettled(requests);
  assert.equal(renders, 10);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 10);
  const blocked = results.filter(r => r.status === "rejected");
  assert.ok(blocked.every(r => r.reason.code === "tester_image_limit" && r.reason.status === 429));
  await withImageQuota(db, "tester-b", "tidy", "piece-0", 1, render);
  await withImageQuota(db, "tester-a", "editorial", "two-images", 2, render);
  await assert.rejects(withImageQuota(db, "tester-a", "editorial", "two-more", 2, render), rejectsWith("tester_image_limit"));
  await withImageQuota(db, "tester-a", "editorial", "third", 1, render);
  await assert.rejects(withImageQuota(db, "tester-a", "editorial", "fourth", 1, render), rejectsWith("tester_image_limit"));
  await withImageQuota(db, "tester-b", "editorial", "fourth", 1, render);
});

test("a repeated key never starts a second image, including while a request is in flight", async t => {
  const db = fixture(t);
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  let renders = 0;
  const generate = async () => { renders++; started.resolve(); await finish.promise; return success(); };
  const original = withImageQuota(db, "tester", "editorial", "request", 1, generate);
  await started.promise;
  await assert.rejects(withImageQuota(db, "tester", "editorial", "request", 1, generate), rejectsWith("image_in_progress"));
  finish.resolve();
  await original;
  await assert.rejects(withImageQuota(db, "tester", "editorial", "request", 1, generate), rejectsWith("image_already_made"));
  assert.equal(renders, 1);
});

test("failed provider calls and validation failures release reservations for a retry", async t => {
  const db = fixture(t);
  const request = callback => withImageQuota(db, "tester", "editorial", "same-key", 1, callback);
  await assert.rejects(request(async () => { throw Error("network"); }), /network/);
  assert.equal((await request(async () => new Response(null, { status: 502 }))).status, 502);
  await request(success);
  await withImageQuota(db, "tester", "editorial", "another", 2, success);
  const spent = await db.prepare("SELECT SUM(units) AS n FROM tester_image_jobs WHERE lease_until IS NULL").first();
  assert.equal(spent.n, 3);
});

test("a crashed reservation expires and a late result cannot spend its replacement slot", async t => {
  const db = fixture(t);
  let now = Date.UTC(2026, 11, 5, 12);
  t.mock.method(Date, "now", () => now);
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const slow = withImageQuota(db, "tester", "editorial", "slow", 2, async () => {
    started.resolve(); await finish.promise; return success();
  });
  await started.promise;
  await withImageQuota(db, "tester", "editorial", "first", 1, success);
  await assert.rejects(withImageQuota(db, "tester", "editorial", "other", 1, success), rejectsWith("tester_image_limit"));
  now += 21 * 60_000;
  await withImageQuota(db, "tester", "editorial", "slow", 2, success);
  finish.resolve();
  await assert.rejects(slow, rejectsWith("image_expired"));
  await assert.rejects(withImageQuota(db, "tester", "editorial", "other", 1, success), rejectsWith("tester_image_limit"));
});

test("daily allowances reset at midnight UTC and prior-day retries stay deduplicated", async t => {
  const db = fixture(t);
  let now = Date.UTC(2026, 11, 5, 23, 59, 58);
  t.mock.method(Date, "now", () => now);
  for (let i = 0; i < 3; i++) await withImageQuota(db, "tester", "editorial", "yesterday-" + i, 1, success);
  await assert.rejects(withImageQuota(db, "tester", "editorial", "today", 1, success), e => e.retryAfter === 2);
  for (let i = 0; i < 10; i++) await withImageQuota(db, "tester", "tidy", "yesterday-" + i, 1, success);
  await assert.rejects(withImageQuota(db, "tester", "tidy", "today", 1, success), e => e.retryAfter === 2);
  for (let i = 0; i < 30; i++) await admitAttempt(db, "tester", "recognition");
  await assert.rejects(admitAttempt(db, "tester", "recognition"), e => e.code === "tester_attempt_limit" && e.retryAfter === 2);
  now += 2_000;
  await withImageQuota(db, "tester", "editorial", "today", 1, success);
  await withImageQuota(db, "tester", "tidy", "today", 1, success);
  await admitAttempt(db, "tester", "recognition");
  await assert.rejects(withImageQuota(db, "tester", "editorial", "yesterday-0", 1, success), rejectsWith("image_already_made"));
});

test("raw image attempts, recognition and bursts are bounded independently of successful work", async t => {
  const db = fixture(t);
  let now = Date.UTC(2026, 11, 5, 12);
  t.mock.method(Date, "now", () => now);
  for (let i = 0; i < 9; i++) {
    await withImageQuota(db, "one", "editorial", "retry", 1, async () => new Response(null, { status: 502 }));
  }
  await assert.rejects(withImageQuota(db, "one", "editorial", "retry", 1, success), rejectsWith("tester_attempt_limit"));
  const jobs = await db.prepare("SELECT COUNT(*) AS n FROM tester_image_jobs").first();
  assert.equal(jobs.n, 0);
  for (let i = 0; i < 30; i++) await admitAttempt(db, "one", "recognition");
  await assert.rejects(admitAttempt(db, "one", "recognition"), rejectsWith("tester_attempt_limit"));
  await admitAttempt(db, "two", "recognition");
  for (let i = 0; i < 120; i++) await admitAttempt(db, "three", "other");
  await assert.rejects(admitAttempt(db, "three", "other"), rejectsWith("slow_down"));
  now += 300_000;
  await admitAttempt(db, "three", "other");
  await withImageQuota(db, "two", "editorial", "retry", 1, success);
});
