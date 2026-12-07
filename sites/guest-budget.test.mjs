import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { build } from "esbuild";
import "fake-indexeddb/auto";
import { localUsageDB } from "./local-usage.mjs";
import { checkMonthlyBudget, imageCharge, textCharge, voiceCharge, withBudget } from "./budget.ts";

const capped = error => error.status === 429 && error.code === "beta_monthly_limit";
const charge = maximum => ({ maximum, actual: u => u.output_tokens });
const spent = async (db, month) => (await db.prepare("SELECT used_micros FROM beta_monthly_spend WHERE month = ?")
  .bind(month).first())?.used_micros ?? 0;

async function freshBudget(t) {
  const db = localUsageDB();
  t.after(() => db.close());
  await db.prepare("DELETE FROM beta_monthly_spend").run();
  return db;
}

test("concurrent guests share one $10 ceiling and uncertain calls retain their reservations", async t => {
  const db = await freshBudget(t);
  const finish = Promise.withResolvers();
  let dispatched = 0;
  const batch = await Promise.all(Array.from({ length: 12 }, () => {
    const entered = Promise.withResolvers();
    const call = withBudget(db, charge(1_000_000), async () => {
      dispatched++;
      entered.resolve(true);
      return finish.promise;
    }).catch(e => { assert(capped(e)); entered.resolve(false); });
    return entered.promise.then(started => ({ started, call }));
  }));
  assert.equal(dispatched, 10);
  await assert.rejects(checkMonthlyBudget(db), capped);
  finish.resolve({ usage: { output_tokens: 800_000 } });
  await Promise.all(batch.map(b => b.call));
  const month = new Date().toISOString().slice(0, 7);
  assert.equal(await spent(db, month), 8_000_000);
  await withBudget(db, charge(1_000_000), async () => ({}));
  await assert.rejects(withBudget(db, charge(1_000_000), async () => { throw Error("lost reply"); }), /lost reply/);
  await assert.rejects(withBudget(db, charge(1), async () => assert.fail("over budget")), capped);
  assert.equal(await spent(db, month), 10_000_000);
});

test("a late completion settles against its own UTC month", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-31T23:59:59Z") });
  const db = await freshBudget(t);
  await withBudget(db, charge(10_000_000), async () => {
    t.mock.timers.tick(2000);
    await withBudget(db, charge(10_000_000), async () => ({ usage: { output_tokens: 500_000 } }));
    return { usage: { output_tokens: 100_000 } };
  });
  assert.equal(await spent(db, "2026-12"), 100_000);
  assert.equal(await spent(db, "2027-01"), 500_000);
});

test("the opening spend counts once and survives a redeployment", async t => {
  const db = await freshBudget(t);
  const month = new Date().toISOString().slice(0, 7);
  const opening = month + ":339472";
  const send = async () => ({ usage: { output_tokens: 100 } });
  await withBudget(db, charge(200), send, opening);
  await withBudget(db, charge(200), send, opening);
  await withBudget(db, charge(200), send);
  assert.equal(await spent(db, month), 339772);
  await assert.rejects(withBudget(db, charge(9_660_229), send), capped);
});

test("unsupported prices fail closed and a changed tariff stops that month's new calls", async t => {
  assert.throws(() => textCharge("unpriced", 100));
  assert.throws(() => imageCharge("unpriced", "", 1));
  assert.throws(() => voiceCharge("unpriced", 30));
  const db = await freshBudget(t);
  await assert.rejects(withBudget(db, charge(100), async () => ({ usage: { output_tokens: 101 } })));
  await assert.rejects(withBudget(db, charge(1), async () => assert.fail("unexpected dispatch")), capped);
});

test("new tabs share a browser allowance, and a second browser has its own", async t => {
  const bundle = await build({ entryPoints: [new URL("../src/lib/betaFetch.ts", import.meta.url).pathname],
    bundle: true, format: "esm", write: false, define: { "import.meta.env.MODE": '"sites"' } });
  const tab = name => "data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].text + "\n// " + name).toString("base64");
  const first = await import(tab("tab-one")), next = await import(tab("tab-two"));
  assert.notEqual(first.betaFetch, next.betaFetch);
  const ids = [];
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    ids.push(init.headers.get("X-Wearly-Browser"));
    assert.equal(init.headers.get("Idempotency-Key"), "unchanged");
    return new Response();
  });
  const options = { method: "POST", headers: { "Idempotency-Key": "unchanged" } };
  await Promise.all([first.betaFetch("/api/intake/analyse", options), next.betaFetch("/api/editorial/card", options)]);
  assert.match(ids[0], /^[a-f0-9-]{36}$/);
  assert.equal(ids[0], ids[1]);
  const other = spawnSync(process.execPath, ["--import", "fake-indexeddb/auto", "--input-type=module"], {
    input: `import { betaFetch } from "${tab("other-browser")}";
      globalThis.fetch = async (_url, init) => { console.log(init.headers.get("X-Wearly-Browser")); return new Response(); };
      await betaFetch("/api/style", { method: "POST" });`, encoding: "utf8",
  });
  assert.equal(other.status, 0, other.stderr.slice(-500));
  assert.match(other.stdout.trim(), /^[a-f0-9-]{36}$/);
  assert.notEqual(ids[0], other.stdout.trim());
});
