import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import Dexie from "dexie";
import { build } from "esbuild";

// Exercise the same Sites-mode paths the sample loader and both Style Card tabs use.
const root = new URL("../", import.meta.url);
const { outputFiles } = await build({
  stdin: { resolveDir: fileURLToPath(root), contents: [
    'export { db, magazineKey } from "./src/db/db.ts";',
    'export { loadSampleCloset } from "./src/lib/sample.ts";',
    'export { savedEditorial, editorialPage } from "./src/features/share/editorialPage.ts";',
  ].join("\n") },
  bundle: true, write: false, format: "esm", target: "es2022", define: { "import.meta.env.MODE": '"sites"' },
});
const { db, magazineKey, loadSampleCloset, savedEditorial, editorialPage } =
  await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));

const manifest = JSON.parse(await readFile(new URL("public/sample-wardrobe/manifest.json", root)));
const { look, editorial } = manifest.lookbookExample;
const sampleFile = path => readFile(new URL("public" + path, root));
const sha = async blob => createHash("sha256").update(new Uint8Array(await blob.arrayBuffer())).digest("hex");
function serveFixtures(t, failFirstEditorial = false) {
  let editorialReads = 0;
  t.mock.method(globalThis, "fetch", async path => {
    assert.match(path, /^\/sample-wardrobe\//, "only bundled sample files may be requested");
    if (path === editorial && ++editorialReads === 1 && failFirstEditorial) return new Response(null, { status: 503 });
    return new Response(await sampleFile(path), { headers: { "Content-Type": path.endsWith(".jpg") ? "image/jpeg" : "application/json" } });
  });
  return () => editorialReads;
}

test("first sample import is atomic, concurrent-safe and opens the finished Editorial for free", async t => {
  await db.open();
  t.after(() => db.delete());
  const reads = serveFixtures(t, true);
  await assert.rejects(loadSampleCloset(), /Sample photo unavailable/);
  assert.deepEqual(await Promise.all([db.items.count(), db.looks.count(), db.sampleImports.count()]), [0, 0, 0]);

  const copies = await Promise.all([loadSampleCloset(), loadSampleCloset()]);
  assert.equal(copies.reduce((sum, n) => sum + n.added, 0), 24);
  const [saved] = await db.looks.toArray();
  assert.equal(await db.looks.count(), 1);
  assert.equal(saved.title, "Mustard Contrast");
  assert.deepEqual(saved.slots, {
    top: "sample_top_01", bottom: "sample_bottom_02", onePiece: null,
    layer: "sample_layer_02", shoes: "sample_shoes_02", bag: "sample_bag_02",
  });
  const pants = await db.items.get(saved.slots.bottom);
  assert.doesNotMatch(pants.name + pants.styling.description, /pleat/i);
  // The reviewed page uses the current sandal pair and labels the top's accordion pleats.
  const approved = "06e0bbb2eb943d1da8f3eac0deae1fd92e9e59b59032053dbb7f427d1e716467";
  assert.equal(await sha(await savedEditorial(saved)), approved);
  assert.equal(await sha(await editorialPage(saved, false, new AbortController().signal, () => assert.fail("started drawing"))), approved);
  assert.equal(await db.editorialRequests.count(), 0);

  const imports = reads();
  const changed = { ...saved, slots: { ...saved.slots, bag: "sample_bag_01" } };
  await db.looks.put(changed);
  assert.equal(await savedEditorial(changed), null);
  await loadSampleCloset();
  assert.deepEqual((await db.looks.get(look.id)).slots, changed.slots);
  await db.looks.delete(look.id);
  db.close();
  await db.open();
  await loadSampleCloset();
  assert.equal(await db.looks.count(), 0);
  assert.equal(reads(), imports);
});

test("an existing Beta closet keeps its Lookbook and cached artwork when the trouser label is corrected", async t => {
  const legacy = new Dexie("wearly");
  legacy.version(3).stores({
    items: "id, category, origin, createdAt", looks: "id, savedAt",
    magazinePages: "key", editorialRequests: "key",
  });
  const pants = manifest.items.find(item => item.id === look.slots.bottom);
  const photo = new Blob([await sampleFile(pants.image)], { type: "image/jpeg" });
  const old = {
    ...pants, name: "Dark brown pleated wide-leg trousers", origin: "sample", image: photo, thumb: photo,
    styling: { ...pants.styling, description: "Pleated wide-leg trousers in a dark brown tone with a smooth drape." },
  };
  const saved = { ...look, id: "existing-look", savedAt: 1, slots: { ...look.slots, top: null, layer: null, shoes: null, bag: null } };
  const oldKey = magazineKey(saved, [old]);
  await legacy.table("items").add(old);
  await legacy.table("looks").add(saved);
  await legacy.table("magazinePages").add({ key: oldKey, image: photo, revision: 2 });
  await legacy.table("editorialRequests").add({ key: oldKey, id: "existing-request", revision: 3 });
  legacy.close();
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => "4" } });
  t.after(async () => {
    await db.delete();
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else delete globalThis.localStorage;
  });
  const reads = serveFixtures(t);
  await db.open();
  const updated = await db.items.get(pants.id);
  assert.equal(updated.name, pants.name);
  assert.equal(updated.styling.description, pants.styling.description);
  assert.equal(await sha(await savedEditorial(saved)), await sha(photo));
  assert.equal((await db.editorialRequests.get(magazineKey(saved, [updated]))).id, "existing-request");
  await loadSampleCloset();
  assert.deepEqual(await db.looks.toArray(), [saved]);
  assert.equal(reads(), 0);
});
