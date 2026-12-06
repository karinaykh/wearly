import "fake-indexeddb/auto";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { JSDOM } from "jsdom";
import assert from "node:assert/strict";
import test from "node:test";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Dexie from "dexie";
import { accountDatabase, WearlyDB } from "../src/db/db.ts";
import { ClosetAPI, ClosetSync } from "../src/db/closetSync.ts";
import { localCloset } from "./local-closet.mjs";

const samples = new URL("../public/sample-wardrobe/", import.meta.url);
const picture = async name => new Blob([await readFile(new URL(name, samples))], { type: "image/jpeg" });
const bytes = async blob => Buffer.from(await blob.arrayBuffer());
const fixtures = JSON.parse(await readFile(new URL("manifest.json", samples)));
async function sample(id) {
  const entry = fixtures.items.find(row => row.id === id);
  return { ...entry, id, image: await picture(id + ".jpg"), thumb: await picture(id + "_t.jpg"),
    original: await picture(id + "_o.jpg"), origin: "user", representation: "enhanced", partial: false, createdAt: 42 };
}
const look = { id: "look_fixture", title: "Weekend", mood: "Relaxed", rationale: "Sample outfit", occasion: null,
  savedAt: 123, slots: { top: "sample_top_01", bottom: null, shoes: null, bag: "sample_bag_01", layer: null, onePiece: null } };
const pageKey = JSON.stringify([look.title, look.mood, look.rationale, look.slots]);
async function legacy(name, items, page) {
  const database = new Dexie(name);
  database.version(1).stores({ items: "id,category,origin,createdAt", looks: "id,savedAt" });
  database.version(2).stores({ magazinePages: "key" });
  await database.table("items").bulkAdd(items);
  await database.table("looks").add(look);
  await database.table("magazinePages").add({ key: pageKey, revision: 2, image: page });
  database.close();
}

async function until(read) {
  const deadline = Date.now() + 7000;
  while (Date.now() < deadline) {
    const value = await read();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error("The closet view did not reach its expected state");
}

// Exercise the shipped React entry point, including the legacy URL. Each DOM starts
// with its own empty IndexedDB and localStorage. All image bytes come from fixtures.
async function checkView(request, count, confirmReset = false) {
  const html = await readFile("dist/client/index.html", "utf8");
  const dom = new JSDOM(html, { url: "https://wearly-fixture.test/?reset", runScripts: "outside-only", pretendToBeVisual: true });
  const { window } = dom;
  try {
    const src = window.document.querySelector('script[type="module"]').getAttribute("src");
    const bundle = await readFile("dist/client" + src, "utf8");
    Object.assign(window, { indexedDB: new IDBFactory(), IDBKeyRange, structuredClone, Blob, Headers, Response, Request,
      TextEncoder, TextDecoder, fetch: (url, init) => url.startsWith("/api/closet") ? request(url, init) : Promise.resolve(Response.json({})) });
    Object.defineProperty(window, "crypto", { value: crypto });
    window.URL.createObjectURL = URL.createObjectURL;
    window.URL.revokeObjectURL = URL.revokeObjectURL;
    window.eval(bundle);
    const confirm = await until(() => window.location.search === "" && window.document.querySelector('[role="alertdialog"]'));
    assert.match(confirm.textContent, /on all your devices/);
    assert.equal(window.location.search, "");
    if (confirmReset) {
      [...confirm.querySelectorAll("button")].find(button => button.textContent === "Start over").click();
      await until(async () => await count() === 0 && window.document.querySelector(".welcome-actions"));
      return;
    }
    assert.equal(await count(), 4, "opening the link preserves the closet");
    [...confirm.querySelectorAll("button")].find(button => button.textContent === "Keep it").click();
    await until(() => !window.document.querySelector('[role="alertdialog"]') && window.document.querySelector(".tile"));
    assert.equal(window.document.querySelectorAll(".tile").length, 2);
    assert.equal(window.document.querySelector(".welcome-actions"), null, "a fresh browser with cloud records skips onboarding");
    assert.equal(await count(), 4, "cancelling a reset preserves records and photos");
  } finally { window.close(); }
}

test("private closet migrates, syncs two clients, isolates accounts and survives a restart", { timeout: 120_000 }, async () => {
  const data = await mkdtemp(join(tmpdir(), "wearly-fixture-"));
  let system = await localCloset(data);
  const instances = new Set();
  const dispatch = (user, path, init = {}) => {
    const headers = new Headers(init.headers);
    if (user) headers.set("oai-authenticated-user-id", user);
    return system.runtime.dispatchFetch("https://wearly-fixture.test" + path, { ...init, headers });
  };
  let connection = "online";
  const request = user => async (path, init = {}) => {
    if (connection === "offline") throw new TypeError("Fixture is offline");
    const res = await dispatch(user, path, init);
    if (connection === "lose-reply" && init.method === "POST" && res.ok) {
      connection = "online";
      throw new TypeError("Fixture lost an accepted response");
    }
    return res;
  };
  const owner = "fixture-owner", stranger = "fixture-other";
  const open = async (name, user, root) => {
    const first = await new ClosetAPI(request(user)).snapshot();
    const db = await accountDatabase(first.account, root ?? new WearlyDB(name));
    instances.add(db);
    return new ClosetSync(db, new ClosetAPI(request(user), first.account));
  };
  try {
    const top = await sample("sample_top_01"), bag = await sample("sample_bag_01");
    bag.sourcePhoto = await picture("sample_bag_02_o.jpg");
    const editorial = await picture("sample_top_04.jpg");
    const originalName = "fixture-browser-a", freshName = "fixture-browser-b";
    await legacy(originalName, [top, bag], editorial);
    let a = await open(originalName, owner);
    let b = await open(freshName, owner);
    connection = "lose-reply";
    await assert.rejects(a.run(), /lost an accepted response/);
    assert.equal(await a.db.items.count(), 2);
    a.db.close();
    a = await open(originalName, owner);
    await a.run();
    await b.run();
    const baseline = await b.api.snapshot();
    assert.equal(baseline.records.length, 4);
    assert.equal(baseline.revision, 1, "repeating the migration applied exactly once");
    const copy = await b.db.items.get(bag.id);
    for (const field of ["image", "thumb", "original", "sourcePhoto"]) assert.deepEqual(await bytes(copy[field]), await bytes(bag[field]));
    assert.deepEqual(await b.db.looks.get(look.id), look);
    assert.deepEqual(await bytes((await b.db.magazinePages.get(pageKey)).image), await bytes(editorial));
    assert.equal(await b.db.changes.count(), 0, "hydrated rows do not enqueue uploads");
    assert.equal(await b.api.snapshot(baseline.revision), undefined);
    await checkView(request(owner), async () => (await a.api.snapshot()).records.length);

    // No visitor identity and a service-access-only call cannot claim a closet.
    assert.equal((await dispatch(undefined, "/api/closet")).status, 401);
    const other = await open("fixture-other-browser", stranger, a.db);
    await other.run();
    assert.notEqual(other.db.name, a.db.name);
    assert.equal(await other.db.items.count(), 0);
    await other.db.edit(() => other.db.items.add({ ...top, name: "Other account’s top" }));
    await other.run();
    const digest = baseline.records.find(r => r.id === bag.id).files.sourcePhoto;
    assert.equal((await dispatch(stranger, "/api/closet/files/" + digest, { headers: { "X-Wearly-Account": a.api.account } })).status, 403);
    assert.equal((await dispatch(stranger, "/api/closet/files/" + digest, { headers: { "X-Wearly-Account": other.api.account } })).status, 404);
    assert.equal((await dispatch(stranger, "/api/closet", { method: "POST", headers: { "X-Wearly-Account": a.api.account } })).status, 403);

    // An offline rename and a concurrent recategorization/photo replacement both survive.
    connection = "offline";
    await a.db.edit(() => a.db.items.update(top.id, { name: "Offline rename" }));
    await assert.rejects(a.run(), /offline/);
    assert.ok(await a.db.changes.count());
    a.db.close();
    connection = "online";
    a = await open(originalName, owner);
    const replacement = await picture("sample_top_02.jpg");
    await b.db.edit(() => b.db.items.update(top.id, { category: "layers", image: replacement, photoRevision: 3 }));
    await b.run();
    await a.run();
    await b.run();
    const renamed = await b.db.items.get(top.id);
    assert.equal(renamed.name, "Offline rename");
    assert.equal(renamed.category, "layers");
    assert.deepEqual(await bytes(renamed.image), await bytes(replacement));

    const added = await sample("sample_top_03");
    await a.db.edit(() => a.db.items.add(added));
    connection = "lose-reply";
    await assert.rejects(a.run(), /lost an accepted response/);
    const committed = (await a.api.snapshot()).revision;
    await a.run();
    assert.equal((await a.api.snapshot()).revision, committed, "a retried add does not advance the revision");
    await b.run();
    assert.equal((await b.db.items.get(added.id)).name, added.name);

    // Race two writes after both read the same base revision; the loser must rebase its changed fields.
    const stale = await a.api.snapshot();
    await a.db.edit(() => a.db.items.update(top.id, { name: "Concurrent rename" }));
    await b.db.edit(() => b.db.items.update(top.id, { subcategory: "fixture knit" }));
    await Promise.all([a.run(stale), b.run(stale)]);
    await Promise.all([a.run(), b.run()]);
    assert.equal((await b.db.items.get(top.id)).name, "Concurrent rename");
    assert.equal((await a.db.items.get(top.id)).subcategory, "fixture knit");

    const savedAgain = { ...look, id: "look_second" };
    const revisedPage = await picture("sample_top_05.jpg");
    await a.db.edit(async () => {
      await a.db.looks.put(savedAgain);
      await a.db.magazinePages.put({ key: "second editorial", image: editorial, revision: 1 });
    });
    await a.run();
    await b.run();
    await b.db.edit(async () => {
      await b.db.looks.update(savedAgain.id, { title: "Weekend away" });
      await b.db.magazinePages.put({ key: "second editorial", image: revisedPage, revision: 2 });
    });
    await b.run();
    await a.run();
    assert.equal((await a.db.looks.get(savedAgain.id)).title, "Weekend away");
    assert.deepEqual(await bytes((await a.db.magazinePages.get("second editorial")).image), await bytes(revisedPage));
    await a.db.edit(async () => {
      await a.db.looks.delete(savedAgain.id);
      await a.db.magazinePages.delete("second editorial");
    });
    await a.run();
    await b.run();
    assert.equal(await b.db.looks.get(savedAgain.id), undefined);
    assert.equal(await b.db.magazinePages.get("second editorial"), undefined);

    // A deletion wins over an unacknowledged edit; stale migrations cannot resurrect it.
    await a.db.edit(() => a.db.items.update(bag.id, { name: "Late rename" }));
    await b.db.edit(() => b.db.items.delete(bag.id));
    await b.run();
    await a.run();
    assert.equal(await a.db.items.get(bag.id), undefined);
    assert.equal((await dispatch(owner, "/api/closet/files/" + digest, { headers: { "X-Wearly-Account": a.api.account } })).status, 404);
    await legacy("fixture-legacy-second", [top, bag], editorial);
    const older = await open("fixture-legacy-second", owner);
    await older.run();
    assert.equal(await older.db.items.get(bag.id), undefined);
    assert.equal((await older.db.items.get(top.id)).name, "Concurrent rename");

    // D1 metadata and R2 media must outlive both the Worker and a browser connection.
    await system.runtime.dispose();
    system = await localCloset(data);
    b.db.close();
    b = await open(freshName, owner);
    const afterRestart = await b.api.snapshot();
    assert.ok(afterRestart.records.some(row => row.id === pageKey));
    assert.deepEqual(await bytes(await (await b.api.call("/files/" + afterRestart.records.find(row => row.kind === "page").files.image)).blob()), await bytes(editorial));
    await b.run();

    // Reset while another client holds an unsubmitted edit. New work explicitly done after
    // the resetting client's confirmation must survive acknowledgement of its own reset.
    await b.db.edit(() => b.db.items.update(top.id, { name: "Pre-reset rename" }));
    await a.db.reset();
    await a.db.edit(() => a.db.items.add({ ...added, id: "post-reset" }));
    await a.run();
    await b.run();
    assert.deepEqual(await b.db.items.toCollection().primaryKeys(), ["post-reset"]);
    assert.equal(await b.db.looks.count(), 0);
    assert.equal(await b.db.magazinePages.count(), 0);
    assert.ok((await a.api.snapshot()).resetRevision > 0);
    await legacy("fixture-legacy-after-reset", [top, bag], editorial);
    const last = await open("fixture-legacy-after-reset", owner);
    await last.run();
    assert.deepEqual(await last.db.items.toCollection().primaryKeys(), ["post-reset"]);
    await checkView(request(owner), async () => (await a.api.snapshot()).records.length, true);
    await b.run();
    assert.equal(await b.db.items.count(), 0);
    assert.equal((await other.api.snapshot()).records[0].data.name, "Other account’s top");
  } finally {
    for (const db of instances) db.close();
    await system.runtime.dispose();
    await rm(data, { recursive: true, force: true });
  }
});
