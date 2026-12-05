// Exercise the deployable Worker using the bundled sample closet. Default mode is offline.
// --live checks a real outfit and a shoe swap, with a key available only in the server environment.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import worker from "../dist/server/index.js";

const live = process.argv.includes("--live");
if (live) assert(process.env.OPENAI_API_KEY, "Live mode requires the Wearly test key");
const env = { OPENAI_API_KEY: live ? process.env.OPENAI_API_KEY : "test-only",
  ASSETS: { fetch: () => new Response("sample asset") } };
const nativeFetch = globalThis.fetch;
const fixtures = new URL("../public/sample-wardrobe/", import.meta.url);
const { items } = JSON.parse(await readFile(new URL("manifest.json", fixtures)));
const wardrobe = await Promise.all(items.map(async ({ image: _image, thumb: _thumb, ...item }) => ({
  ...item, thumb: "data:image/jpeg;base64," + (await readFile(new URL(item.id + "_t.jpg", fixtures))).toString("base64"),
})));
const top = wardrobe.find(i => i.id === "sample_top_01");
const bag = wardrobe.find(i => i.id === "sample_bag_01");
const slots = { top: top.id, bottom: "sample_bottom_02", shoes: "sample_shoes_02", bag: bag.id, layer: null, onePiece: null };
const brief = { creativeDirection: "Soft page with a mustard centre.", annotations: [{ itemId: top.id, text: "Fine pleats" }], publicOccasionLabel: null };
const flatArt = await sharp({ create: { width: 240, height: 300, channels: 3, background: "#faf9f6" } }).jpeg().toBuffer();
const garment = await readFile(new URL(top.id + ".jpg", fixtures));
let imageCalls = 0;
let rejectArtwork = false;
if (!live) globalThis.fetch = async (endpoint, options) => {
  const path = new URL(endpoint).pathname;
  assert.equal(new URL(endpoint).origin, "https://api.openai.com");
  assert.equal(options.redirect, "manual");
  if (path === "/v1/images/edits") {
    imageCalls++;
    const form = options.body;
    assert.equal(form.get("n"), "1");
    assert.ok(form.getAll("image[]").every(b => b instanceof Blob && b.size));
    if (rejectArtwork) {
      assert.equal(form.getAll("image[]").length, 5, "Four garment photos and one layout guide");
      assert.match(form.get("prompt"), /Final attachment: layout guide/);
    }
    const image = form.get("model").endsWith("flare") ? garment : flatArt;
    return Response.json({ data: [{ b64_json: image.toString("base64") }] });
  }
  if (path === "/v1/audio/transcriptions") {
    assert.equal(options.body.get("model"), "gpt-transcribe");
    return Response.json({ text: "Please change my shoes." });
  }
  assert.equal(path, "/v1/responses");
  const req = JSON.parse(options.body);
  assert.equal(req.store, false);
  const user = req.input[0].content;
  assert(user.at(-1).text.includes("JSON"));
  let result;
  if (user[0].text?.startsWith("Styling request:")) {
    const styling = JSON.parse(user[0].text.split("\n").slice(1).join("\n"));
    assert.equal(user.filter(c => c.type === "input_image").length, 11);
    const next = styling.mode === "revise" ? { ...slots, shoes: "sample_shoes_01" } : slots;
    result = { status: "success", looks: [{ title: "Mustard After Dark", slots: next }] };
  } else if (user[0].text?.startsWith("Final outfit snapshot:")) result = brief;
  else if (user[0].text?.startsWith("Allowed title")) result = { cards: [{ incomplete: rejectArtwork ? [top.name] : [], textOk: true, flatPage: true }] };
  else result = { status: "accepted", imageType: "catalogue", reasonCode: null, items: [
    { ...top, box2d: [40, 120, 920, 900], displayRotationDegrees: 90 }, { ...bag, box2d: [0, 100, 900, -20] },
  ] };
  return Response.json({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(result) }] }] });
};
async function call(path, body, settings = env) {
  const params = body === undefined ? {} : body instanceof FormData ? { method: "POST", body }
    : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  return worker.fetch(new Request("https://wearly.example" + path, params), settings);
}
async function ok(path, body) {
  const res = await call(path, body);
  const data = await res.json();
  assert.equal(res.status, 200, path + " " + (data.code || "") + " " + (data.message || ""));
  assert.equal(res.headers.get("Cache-Control"), "no-store");
  return data;
}
const style = { brief: { occasion: "Dinner", text: "Build around the locked top and include shoes." },
  anchorItemId: top.id, lockedItemIds: [top.id], excludedItemIds: [], excludedCategories: [], requestedLooks: 1, wardrobe };
try {
  assert.equal((await ok("/api/health")).aiConfigured, true);
  assert.equal((await (await call("/api/health", undefined, { ...env, OPENAI_API_KEY: undefined })).json()).aiConfigured, false);
  const blocked = await worker.fetch(new Request("https://wearly.example/api/style", { method: "POST", headers: { Origin: "https://another.example" } }), env);
  assert.equal(blocked.status, 403);
  assert.equal((await call("/api/missing")).status, 404);
  assert.equal((await call("/api/style", {})).status, 400);
  const look = (await ok("/api/style", style)).looks[0];
  assert(look && look.slots.top === top.id && look.slots.shoes);
  const next = (await ok("/api/style/revise", { ...style, current: look, scope: "targeted",
    slotActions: [{ slot: "shoes", action: "replace" }], instruction: "Swap only my shoes." })).looks[0];
  assert(next && next.slots.shoes && next.slots.shoes !== look.slots.shoes);
  assert.deepEqual({ ...next.slots, shoes: null }, { ...look.slots, shoes: null });
  console.log((live ? "Live" : "Offline") + " Worker style and shoe-only revision passed for the 11-piece closet.");
  if (!live) {
    const form = new FormData();
    form.set("image", new Blob([garment], { type: "image/jpeg" }), "top.jpg");
    const analysed = await ok("/api/intake/analyse", form);
    assert.deepEqual(analysed.source, { width: 768, height: 1024 });
    assert.equal(analysed.items.length, 1);
    const [crop] = analysed.items;
    const tidy = await ok("/api/intake/enhance", crop);
    async function size(data) {
      const { width, height } = await sharp(Buffer.from(data.split(",")[1], "base64")).metadata();
      return [width, height];
    }
    for (const item of [crop, tidy]) {
      assert.deepEqual(await size(item.image), [768, 1024]);
      assert.deepEqual(await size(item.thumb), [384, 512]);
    }
    const pieces = wardrobe.filter(item => Object.values(look.slots).includes(item.id)).map(item => ({ ...item, image: item.thumb }));
    const cardRequest = { look, items: pieces, palette: ["#E7AB33"] };
    const notes = await ok("/api/editorial/brief", cardRequest);
    const drawing = await ok("/api/editorial/card", { ...cardRequest, brief: notes, count: 1 });
    assert.deepEqual(await size(drawing.image), [1080, 1500]);
    const swatch = await sharp(Buffer.from(drawing.image.split(",")[1], "base64")).extract({ left: 96, top: 1418, width: 1, height: 1 }).raw().toBuffer();
    assert(Math.abs(swatch[0] - 231) + Math.abs(swatch[1] - 171) + Math.abs(swatch[2] - 51) < 12);
    assert.equal(drawing.meta.passedChecks, 1);
    assert.equal(imageCalls, 2, "Only one cleanup and one editorial render were requested");
    const guided = { ...cardRequest, brief: notes, count: 1 };
    const invalidGuide = "data:image/jpeg;base64," + flatArt.toString("base64");
    assert.equal((await call("/api/editorial/card", { ...guided, layoutGuide: invalidGuide })).status, 400);
    assert.equal(imageCalls, 2);
    const guide = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: "#96341e" } }).jpeg().toBuffer();
    rejectArtwork = true;
    const fallback = await ok("/api/editorial/card", { ...guided, layoutGuide: "data:image/jpeg;base64," + guide.toString("base64") });
    assert.equal(fallback.meta.passedChecks, 0);
    assert.equal(fallback.meta.photoLayouts, 1);
    assert.equal(imageCalls, 3, "An incomplete blazer must not trigger another paid render");
    const guidePixel = await sharp(Buffer.from(fallback.image.split(",")[1], "base64")).extract({ left: 100, top: 100, width: 1, height: 1 }).raw().toBuffer();
    assert(Math.abs(guidePixel[0]-150) + Math.abs(guidePixel[1]-52) + Math.abs(guidePixel[2]-30) < 12);
    const audio = new FormData();
    audio.set("audio", new Blob(["fixture"], { type: "audio/webm" }), "sample.webm");
    assert.equal((await ok("/api/voice", audio)).text, "Please change my shoes.");
    console.log("Offline Worker tests passed for image intake, rotation, cleanup, footer, swatch, editorial check and dictation.");
  }
} finally { globalThis.fetch = nativeFetch; }
