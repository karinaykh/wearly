// Exercise the deployable Worker using the bundled sample closet. Default mode is offline.
// --live checks recognition, cleanup, styling and an Editorial using only the bundled sample garments.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { localUsageDB } from "./local-usage.mjs";
import worker from "../dist/server/index.js";

const live = process.argv.includes("--live");
if (live) assert(process.env.OPENAI_API_KEY, "Live mode requires the Wearly test key");
const env = { OPENAI_API_KEY: live ? process.env.OPENAI_API_KEY : "test-only",
  DB: localUsageDB(live ? process.env.WEARLY_SAMPLE_LEDGER : undefined),
  ASSETS: { fetch: () => new Response("sample asset") } };
const nativeFetch = globalThis.fetch;
const fixtures = new URL("../public/sample-wardrobe/", import.meta.url);
const { items, lookbookExample } = JSON.parse(await readFile(new URL("manifest.json", fixtures)));
const wardrobe = await Promise.all(items.map(async ({ image: _image, thumb: _thumb, ...item }) => ({
  ...item, thumb: "data:image/jpeg;base64," + (await readFile(new URL(item.id + "_t.jpg", fixtures))).toString("base64"),
})));
const top = wardrobe.find(i => i.id === "sample_top_01");
const bag = wardrobe.find(i => i.id === "sample_bag_01");
const slots = { top: top.id, bottom: "sample_bottom_02", shoes: "sample_shoes_02", bag: bag.id, layer: null, onePiece: null };
const brief = { creativeDirection: "Soft page with a mustard centre.", annotations: [{ itemId: top.id, text: "Fine pleats" }], publicOccasionLabel: null };
const blankArt = await sharp({ create: { width: 240, height: 300, channels: 3, background: "#faf9f6" } }).png().toBuffer();
const p09 = await readFile(new URL("../server/prompts/p09.md", import.meta.url), "utf8");
const p10 = await readFile(new URL("../server/prompts/p10.md", import.meta.url), "utf8");
const darkStrip = await sharp({ create: { width: 22, height: 90, channels: 3, background: "#342d26" } }).png().toBuffer();
const clippedArt = await sharp(blankArt).composite([{ input: darkStrip, left: 0, top: 90 }]).png().toBuffer();
const garment = await readFile(new URL(top.id + ".jpg", fixtures));
const browsers = new Map();
let imageCalls = 0;
let rejectArtwork = false;
let imageOutage = false;
let clippedArtwork = false;
let sceneInPage = false;
let checkBagCrop = false;
let twoPieces = false;
if (!live) globalThis.fetch = async (endpoint, options) => {
  const path = new URL(endpoint).pathname;
  assert.equal(new URL(endpoint).origin, "https://api.openai.com");
  assert.equal(options.redirect, "manual");
  if (path === "/v1/responses/input_tokens") return Response.json({ input_tokens: 2500 });
  if (path === "/v1/images/edits") {
    imageCalls++;
    const form = options.body;
    assert.equal(form.get("n"), "1");
    assert.ok(form.getAll("image[]").every(b => b instanceof Blob && b.size));
    if (form.get("model").endsWith("sunburst")) {
      assert.ok(form.get("prompt").startsWith(p10 + "\n\nFinal outfit brief:\n"));
      assert.match(form.get("prompt"), /small intentional overlaps/i);
      assert.match(form.get("prompt"), /write the outfit title by hand/);
      assert.match(form.get("prompt"), /Soft page with a mustard centre/);
      assert.match(form.get("prompt"), /Garment reference \(top\)/);
      assert.doesNotMatch(form.get("prompt"), /Draw every selected piece|Choose.*drawing medium/i);
      assert.equal(form.getAll("image[]").length, 4, "Exactly the four selected garment photos");
      const actual = await Promise.all(
        form.getAll("image[]").map(async (f) => Buffer.from(await f.arrayBuffer()).toString("base64")),
      );
      const expected = Object.values(slots)
        .filter(Boolean)
        .map((id) => wardrobe.find((i) => i.id === id).thumb.split(",")[1])
        .sort();
      assert.deepEqual(actual.sort(), expected, "All attachments must be individual closet references");
      assert.doesNotMatch(form.get("prompt"), /Final attachment: layout guide|legacy layout direction/);
      if (imageOutage) return Response.json({ error: { code: "model_error" } }, { status: 502 });
    } else if (form.get("prompt").includes("Restore the clipped handle or strap")) {
      assert.equal(form.getAll("image[]").length, 2, "A target bag crop and its wider reference");
    }
    const image = form.get("model").endsWith("flare") ? garment : clippedArtwork ? clippedArt : blankArt;
    return Response.json({ data: [{ b64_json: image.toString("base64") }], usage: { input_tokens: 1500, output_tokens: 1100 } });
  }
  if (path === "/v1/audio/transcriptions") {
    assert.equal(options.body.get("model"), "gpt-transcribe");
    return Response.json({ text: "Please change my shoes.", usage: { type: "duration", seconds: 1 } });
  }
  assert.equal(path, "/v1/responses");
  const req = JSON.parse(options.body);
  assert.equal(req.store, false);
  assert.equal(req.service_tier, "default");
  assert.equal(req.max_output_tokens, 8192);
  const user = req.input[0].content;
  assert(user.at(-1).text.includes("JSON"));
  let result;
  if (user[0].text?.startsWith("Styling request:")) {
    const styling = JSON.parse(user[0].text.split("\n").slice(1).join("\n"));
    assert.equal(user.filter(c => c.type === "input_image").length, Math.min(items.length, 24));
    const next = styling.mode === "revise" ? { ...slots, shoes: "sample_shoes_01" } : slots;
    result = { status: "success", looks: [{ title: "Mustard After Dark", slots: next }] };
  } else if (user[0].text?.startsWith("Final outfit snapshot:")) {
    assert.equal(req.instructions, p09);
    result = brief;
  } else if (user[0].text?.startsWith("Selected pieces and allowed lettering:")) {
    result = { cards: [{ index: 0, incomplete: rejectArtwork ? [top.name] : [], textOk: true, flatPage: true, photographicOutfit: !sceneInPage }] };
  } else if (checkBagCrop) {
    result = { status: "accepted", imageType: "catalogue", items: [{ ...bag, box2d: [400, 150, 900, 850] }] };
  }
  else result = { status: "accepted", imageType: "catalogue", reasonCode: null, items: [
    { ...top, box2d: [40, 120, 920, 900], displayRotationDegrees: 90 },
    { ...bag, box2d: twoPieces ? [100, 100, 900, 850] : [0, 100, 900, -20] },
  ] };
  return Response.json({ status: "completed", usage: { input_tokens: 2500, output_tokens: 350 },
    output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(result) }] }] });
};
async function call(path, body, settings = env, account = "sample-tester", requestId = crypto.randomUUID()) {
  const params = body === undefined ? {} : body instanceof FormData ? { method: "POST", body }
    : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  const headers = new Headers(params.headers);
  if (account) {
    if (!browsers.has(account)) browsers.set(account, crypto.randomUUID());
    headers.set("X-Wearly-Browser", browsers.get(account));
  }
  headers.set("Idempotency-Key", requestId);
  return worker.fetch(new Request("https://wearly.example" + path, { ...params, headers }), settings);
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
  console.log((live ? "Live" : "Offline") + " Worker style and shoe-only revision passed for the sample closet.");
  if (live) {
    const photo = new FormData();
    photo.set("image", new Blob([garment], { type: "image/jpeg" }), "sample-top.jpg");
    const recognised = await ok("/api/intake/analyse", photo);
    assert(recognised.items.length > 0);
    const tidy = await ok("/api/intake/enhance", recognised.items[0]);
    assert(tidy.image.startsWith("data:image/"));
    console.log("The guest sample upload was recognised and tidied.");
    const references = await Promise.all(items.filter(i => Object.values(lookbookExample.look.slots).includes(i.id))
      .map(async i => ({ ...i, image: "data:image/jpeg;base64," + (await readFile(new URL(i.id + ".jpg", fixtures))).toString("base64") })));
    const page = await ok("/api/editorial/card", { look: lookbookExample.look, items: references, count: 1 });
    assert.equal(page.meta.source, "ai");
    assert.equal(page.meta.passedChecks, 1);
    const { width, height } = await sharp(Buffer.from(page.image.split(",")[1], "base64")).metadata();
    assert.deepEqual([width, height], [1080, 1500]);
    console.log("Generated a fresh 1080×1500 Mustard Contrast Editorial from the sample photos as a guest.");
  } else {
    assert.equal((await call("/api/style", { userId: "untrusted-account" }, env, "")).status, 400);
    assert.equal((await call("/api/style", style, { ...env, DB: undefined })).status, 503);
    const form = new FormData();
    form.set("image", new Blob([garment], { type: "image/jpeg" }), "top.jpg");
    const analysed = await ok("/api/intake/analyse", form);
    assert.deepEqual(analysed.source, { width: 768, height: 1024 });
    assert.equal(analysed.items.length, 1);
    const [crop] = analysed.items;
    const tidy = await ok("/api/intake/enhance", crop);
    // The top of this handle is visible in the source just outside the detector's box.
    const strap = await sharp({ create: { width: 44, height: 4, channels: 3, background: "#0000ff" } }).png().toBuffer();
    const source = await sharp({ create: { width: 100, height: 100, channels: 3, background: "#ffffff" } })
      .composite([{ input: strap, top: 35, left: 28 }]).png().toBuffer();
    const bagForm = new FormData();
    bagForm.set("image", new Blob([source], { type: "image/png" }), "bag.png");
    checkBagCrop = true;
    const bagCrop = (await ok("/api/intake/analyse", bagForm)).items[0];
    checkBagCrop = false;
    const cropPixels = await sharp(Buffer.from(bagCrop.image.split(",")[1], "base64")).removeAlpha().raw().toBuffer();
    assert(cropPixels.some((red, i) => i % 3 === 0 && red < 80 && cropPixels[i + 2] > 185), "Visible strap was cropped away");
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
    const drawing = await ok("/api/editorial/card", { ...cardRequest, count: 1 });
    assert.equal(drawing.meta.source, "ai");
    assert.equal(drawing.meta.garmentSource, "closet_photos");
    assert.deepEqual(await size(drawing.image), [1080, 1500]);
    const swatch = await sharp(Buffer.from(drawing.image.split(",")[1], "base64"))
      .extract({ left: 96, top: 1418, width: 1, height: 1 })
      .raw()
      .toBuffer();
    assert(Math.abs(swatch[0] - 231) + Math.abs(swatch[1] - 171) + Math.abs(swatch[2] - 51) < 12);
    assert.equal(drawing.meta.passedChecks, 1);
    assert.equal(imageCalls, 2, "Only one cleanup and one editorial render were requested");
    const guide = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: "#96341e" } })
      .jpeg()
      .toBuffer();
    const legacy = {
      ...cardRequest,
      brief: { ...notes, creativeDirection: "legacy layout direction" },
      layoutGuide: "data:image/jpeg;base64," + guide.toString("base64"),
    };
    const reviewed = await ok("/api/editorial/card", legacy);
    assert.equal(reviewed.meta.passedChecks, 1);
    assert.equal(reviewed.meta.source, "ai");
    assert.equal(imageCalls, 3, "The garment check must never start another paid render");
    const renderedPixel = await sharp(Buffer.from(reviewed.image.split(",")[1], "base64"))
      .extract({ left: 100, top: 100, width: 1, height: 1 })
      .raw()
      .toBuffer();
    assert(
      renderedPixel[1] > 240,
      "The response contains the model's artwork even when a legacy client sends a red guide",
    );
    assert.equal((await call("/api/editorial/card", { ...cardRequest, items: pieces.slice(1) })).status, 400);
    assert.equal(imageCalls, 3);
    rejectArtwork = true;
    const missing = await call("/api/editorial/card", cardRequest);
    assert.equal(missing.status, 502);
    assert.equal((await missing.json()).code, "editorial_style");
    rejectArtwork = false;
    clippedArtwork = true;
    const absent = await call("/api/editorial/card", cardRequest);
    assert.equal(absent.status, 502);
    assert.equal((await absent.json()).code, "editorial_layout");
    clippedArtwork = false;
    sceneInPage = true;
    const scene = await call("/api/editorial/card", cardRequest);
    assert.equal(scene.status, 502);
    assert.equal((await scene.json()).code, "editorial_style");
    sceneInPage = false;
    assert.equal(imageCalls, 6, "A rejected scene or layout never triggers a second paid render");
    imageOutage = true;
    assert.equal((await call("/api/editorial/card", legacy)).status, 502);
    imageOutage = false;
    assert.equal((await call("/api/intake/enhance", { ...crop, mode: "repair_strap" })).status, 400);
    const repair = await ok("/api/intake/enhance", {
      image: bag.thumb,
      sourceImage: bag.thumb,
      category: "bags",
      name: bag.name,
      mode: "repair_strap",
    });
    assert.deepEqual(await size(repair.image), [768, 1024]);
    assert.equal(repair.meta.promptVersion, "bag-strap-v2");
    const audio = new FormData();
    const wav = Buffer.alloc(44 + 16000);
    wav.write("RIFF"); wav.writeUInt32LE(wav.length - 8, 4); wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(16000, 40);
    audio.set("audio", new Blob([wav], { type: "audio/wav" }), "sample.wav");
    assert.equal((await ok("/api/voice", audio)).text, "Please change my shoes.");
    console.log("Offline Worker tests passed for intake, bag crop and repair, photographic magazine pages, error handling, palette and dictation.");

    twoPieces = true;
    const pair = await (await call("/api/intake/analyse", form, env, "budget-check")).json();
    assert.equal(pair.items.length, 2);
    const attempts = await Promise.all(Array.from({ length: 11 }, (_, i) =>
      call("/api/intake/enhance", pair.items[i % 2], env, "budget-check")
    ));
    assert.equal(attempts.filter(response => response.ok).length, 10);
    const capped = attempts.find(response => response.status === 429);
    assert.equal((await capped.json()).code, "tester_image_limit");
    assert.ok(Number(capped.headers.get("Retry-After")) > 0);
    const requestId = crypto.randomUUID();
    assert.equal((await call("/api/editorial/card", { ...cardRequest, count: 2 }, env, "budget-check", requestId)).status, 200);
    const renders = imageCalls;
    assert.equal((await (await call("/api/editorial/card", cardRequest, env, "budget-check", requestId)).json()).code, "image_already_made");
    assert.equal((await call("/api/editorial/card", { ...cardRequest, count: 2 }, env, "budget-check")).status, 429);
    assert.equal(imageCalls, renders);
    assert.equal((await call("/api/editorial/card", cardRequest, env, "budget-check")).status, 200);
    assert.equal((await call("/api/editorial/card", cardRequest, env, "budget-check")).status, 429);
    assert.equal(imageCalls, renders + 1);
    assert.equal((await call("/api/editorial/card", cardRequest, env, "second-tester")).status, 200);
    console.log("Guest Worker enforced ten per-garment tidies, three daily Editorials per browser and idempotent retries.");
    await env.DB.prepare("UPDATE beta_monthly_spend SET used_micros = 10000000 WHERE month = ?")
      .bind(new Date().toISOString().slice(0, 7)).run();
    globalThis.fetch = () => assert.fail("A full budget must block dispatch");
    for (const [path, body] of [
      ["/api/intake/analyse", form], ["/api/intake/enhance", crop], ["/api/style", style],
      ["/api/style/revise", {}], ["/api/editorial/brief", cardRequest],
      ["/api/editorial/card", cardRequest], ["/api/voice", audio],
    ]) {
      const denied = await call(path, body, env, "fresh-browser");
      assert.equal(denied.status, 429);
      assert.equal((await denied.json()).code, "beta_monthly_limit");
    }
    assert.equal((await call("/sample-wardrobe/manifest.json")).status, 200);
    console.log("The shared monthly cutoff stopped all seven AI routes before dispatch and kept the sample closet available.");
  }
} finally { globalThis.fetch = nativeFetch; env.DB.close(); }
