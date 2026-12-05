// Run from the repo with: npx tsx server/scripts/sample-openai.ts [--fixtures-only | --media | --voice-only]
// --media adds one cleanup, one editorial render and a short synthetic dictation (requires ffmpeg with flite).
// For a Cloud HTTP secret, use a Node runtime with NODE_USE_ENV_PROXY=1.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { z } from "zod";
import { SLOTS, type Look, type WardrobeSnapshotItem } from "../../shared/contracts.ts";
import { finishCard, touchesEdge } from "../lib/cardFinish.ts";
import { cardParts } from "../workflows/editorial.ts";
import { measureGarment, swatchHex } from "../../shared/garmentPixels.ts";
import { checkRevision, validateLooks, type RevisionPolicy } from "../validators/looks.ts";

type Sample = WardrobeSnapshotItem & { image: string; thumb: string };
type Input = { type: "input_text"; text: string } | { type: "input_image"; image_url: string; detail: "high" };
const directory = new URL("../../public/sample-wardrobe/", import.meta.url);
const vision = process.env.OPENAI_VISION_MODEL || "gpt-6.1-terra";
const stylist = process.env.OPENAI_STYLING_MODEL || "gpt-6.2-sol";

function text(value: string): Input {
  return { type: "input_text", text: value };
}

function photo(jpeg: Buffer): Input {
  return { type: "input_image", image_url: "data:image/jpeg;base64," + jpeg.toString("base64"), detail: "high" };
}

type Endpoint = "responses" | "images/edits" | "audio/transcriptions";

async function post(label: string, model: string, endpoint: Endpoint, body: string | FormData): Promise<unknown> {
  const key = process.env.OPENAI_API_KEY;
  assert(key, "OPENAI_API_KEY is unavailable to this process");
  const start = Date.now();
  const headers = new Headers({ Authorization: "Bearer " + key });
  if (typeof body === "string") headers.set("Content-Type", "application/json");
  const result = await fetch("https://api.openai.com/v1/" + endpoint, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(endpoint === "images/edits" ? 240_000 : 120_000),
    headers,
    body,
  });
  console.log(label, model, "HTTP", result.status, Math.round((Date.now() - start) / 100) / 10, "seconds");
  if (!result.ok) {
    const failure = await result.json().catch(() => null) as { error?: { code?: string; param?: string; message?: string } } | null;
    const error = failure?.error;
    const parameter = String(error?.param ?? "").replace(/[^a-z0-9_.\[\]-]/gi, "").slice(0,100);
    const code = String(error?.code ?? "").replace(/[^a-z0-9_-]/gi, "").slice(0,80);
    // These requests only contain bundled sample data. Avoid echoing rejected values or headers.
    const detail = result.status === 400 ? String(error?.message ?? "").replaceAll(key, "[redacted]")
      .replace(/sk-[\w*.-]+/gi, "[redacted]").replace(/[a-zA-Z0-9+/=]{40,}/g, "[omitted]").slice(0,300) : "";
    throw new Error([`${label}: OpenAI returned HTTP ${result.status}`, code, parameter, detail].filter(Boolean).join(" "));
  }
  return result.json();
}

async function response(label: string, model: string, instructions: string, content: Input[]): Promise<unknown> {
  const body = JSON.stringify({
    model, instructions, input: [{ role: "user", content: [...content, text("Return the specified JSON object.")] }], store: false,
    reasoning: { effort: "low" }, text: { format: { type: "json_object" } },
  });
  const payload = z.object({
    status: z.literal("completed"),
    output: z.array(z.object({
      type: z.string(), content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional(),
    })),
  }).parse(await post(label, model, "responses", body));
  const value = payload.output.filter(o => o.type === "message")
    .flatMap(o => o.content ?? []).filter(p => p.type === "output_text").map(p => p.text).join("");
  assert(value, label + ": missing completed text");
  return JSON.parse(value);
}

const { items } = JSON.parse(await readFile(new URL("manifest.json", directory), "utf8")) as { items: Sample[] };
assert.equal(items.length, 11, "Expected the labelled 11-piece sample closet");
const categories = new Map(items.map(item => [item.id, item.category]));
assert.equal(categories.size, items.length, "Sample IDs must be unique");
const thumbs = new Map<string, Buffer>();
for (const item of items) {
  const file = new URL(item.id + "_t.jpg", directory);
  const jpg = await readFile(file);
  const { width, height, format } = await sharp(jpg).metadata();
  assert(width && height && format === "jpeg", item.id + ": unreadable thumbnail");
  thumbs.set(item.id, jpg);
}
const top = items.find(item => item.id === "sample_top_01");
const bag = items.find(item => item.id === "sample_bag_01");
assert(top && bag, "Missing reference top or bag");
const panels = await Promise.all([top, bag].map(async (item, index) => ({
  input: await sharp(thumbs.get(item.id)!).resize(384, 512, { fit: "contain", background: "#f2f0ed" }).jpeg().toBuffer(),
  left: index * 384, top: 0,
})));
const board = await sharp({ create: { width: 768, height: 512, channels: 3, background: "#f2f0ed" } })
  .composite(panels).jpeg().toBuffer();
const thumbnails = items.flatMap(item => [text("Wardrobe item ID: " + item.id), photo(thumbs.get(item.id)!)]);
const wardrobe = items.map(({ image: _image, thumb: _thumb, ...item }) => ({ ...item, availability: "available" }));
const p01 = await readFile(new URL("../prompts/p01.md", import.meta.url), "utf8");
const p07 = await readFile(new URL("../prompts/p07.md", import.meta.url), "utf8");
console.log("Fixtures ready:", items.length, "labelled items and a two-garment recognition image");

async function edit(label: string, model: string, prompt: string, sources: Buffer[], size: string): Promise<Buffer> {
  const form = new FormData();
  form.set("model", model);
  form.set("prompt", prompt);
  form.set("size", size);
  form.set("quality", "medium");
  form.set("n", "1");
  for (const [index, source] of sources.entries()) {
    form.append("image[]", new Blob([new Uint8Array(source)], { type: "image/jpeg" }), `reference-${index + 1}.jpg`);
  }
  const result = z.object({ data: z.array(z.object({ b64_json: z.string().min(1) })).length(1) })
    .parse(await post(label, model, "images/edits", form));
  return Buffer.from(result.data[0].b64_json, "base64");
}

async function checkMedia(finalLook: Look, referenceTop: Sample) {
  const output = await mkdtemp(join(tmpdir(), "wearly-sample-"));
  const p04 = await readFile(new URL("../prompts/p04.md", import.meta.url), "utf8");
  const reference = await readFile(new URL(referenceTop.id + ".jpg", directory));
  const tidied = await edit("Cleanup", process.env.OPENAI_CLEANUP_MODEL || "gpt-image-2.6-flare",
    p04 + "\nTarget: " + referenceTop.name + ". Processing mode: rearrange. Background: #F2F0ED.", [reference], "768x1024");
  const master = await sharp(tidied).resize(768, 1024, { fit: "contain", background: "#F2F0ED" }).jpeg().toBuffer();
  await writeFile(join(output, "tidied-top.jpg"), master);
  console.log("Sample image review directory:", output);
  const comparison = z.object({ sameColour: z.literal(true), sameShape: z.literal(true), samePleats: z.literal(true) });
  comparison.parse(await response("Cleanup check", vision,
    "Compare the first garment photo to its catalog edit in the second photo. Return a JSON object with boolean fields sameColour, sameShape and samePleats.",
    [photo(reference), photo(master)]));

  const pieces = SLOTS.flatMap(role => {
    const piece = items.find(item => item.id === finalLook.slots[role]);
    return piece ? [{ role, piece }] : [];
  });
  const references = await Promise.all(pieces.map(async ({ piece }) => {
    const bytes = await readFile(new URL(piece.id + ".jpg", directory));
    const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const colour = measureGarment(data, info.width, info.height).colour;
    return { item: { ...piece, image: "data:image/jpeg;base64," + bytes.toString("base64") }, swatch: swatchHex(colour) };
  }));
  const cardItems = references.map(ref => ref.item);
  const palette = references.map(ref => ref.swatch);
  const snapshot = {
    title: finalLook.title, mood: finalLook.mood, heroItemId: finalLook.heroItemId,
    stylingRationale: finalLook.rationale, palette, publicOccasion: "Dinner",
    items: pieces.map(({ role, piece }) => ({ itemId: piece.id, role, name: piece.name, category: piece.category, visual: piece.visual })),
  };
  const p09 = await readFile(new URL("../prompts/p09-openai.md", import.meta.url), "utf8");
  const refs = pieces.flatMap(({ piece }) => [text("Item ID: " + piece.id), photo(thumbs.get(piece.id)!)]);
  const brief = z.object({
    creativeDirection: z.string().min(1).max(700),
    annotations: z.array(z.object({ itemId: z.string(), text: z.string().min(1).max(60) })).max(4),
    publicOccasionLabel: z.string().nullable(),
  }).parse(await response("Editorial notes", stylist, p09, [text("Final outfit snapshot:\n" + JSON.stringify(snapshot)), ...refs]));
  assert(brief.annotations.every(a => pieces.some(p => p.piece.id === a.itemId)), "Annotation names a garment outside the outfit");
  const parts = cardParts({ look: finalLook, items: cardItems, brief, palette, count: 1 },
    await readFile(new URL("../prompts/p10-openai.md", import.meta.url), "utf8"));
  assert(parts, "Could not build the editorial card prompt");
  const prompt = parts.flatMap(p => p.text ? [p.text] : []).join("\n");
  const images = parts.flatMap(p => p.inlineData?.data ? [Buffer.from(p.inlineData.data, "base64")] : []);
  const art = await edit("Editorial artwork", process.env.OPENAI_EDITORIAL_MODEL || "gpt-image-2.6-sunburst", prompt, images, "1024x1280");
  const finished = await finishCard(art, palette);
  const { width, height } = await sharp(finished).metadata();
  assert(width === 1080 && height === 1500, "Incorrect finished card size");
  await writeFile(join(output, "editorial.jpg"), finished);
  assert.equal(await touchesEdge(art), false, "Garment touches a card edge");
  const artJpeg = await sharp(art).resize(720, 900, { fit: "inside" }).jpeg().toBuffer();
  const allowedText = [finalLook.title, ...brief.annotations.map(a => a.text)];
  z.object({ complete: z.literal(true), letteringOk: z.literal(true) }).parse(await response("Editorial check", vision,
    "Compare the reference photos with the last image. Set complete to true only if each garment appears once, whole. Set letteringOk to true only if the title and notes appear once with no stray text. Return those two booleans in a JSON object.",
    [...refs, text("Allowed title and notes: " + JSON.stringify(allowedText)), photo(artJpeg)]));

  await checkDictation(output);
  console.log("Media checks passed. Outputs:", output);
}

async function checkDictation(output: string) {
  const spoken = "Please change my shoes and keep the rest of the outfit the same.";
  const recording = join(output, "dictation.webm");
  await promisify(execFile)("ffmpeg", [
    "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", `flite=voice=slt:text=${spoken}`,
    "-af", "adelay=150,apad=pad_dur=0.25", "-ar", "48000", "-ac", "1", "-c:a", "libopus", recording,
  ]);
  const speech = new FormData();
  const transcriber = process.env.OPENAI_TRANSCRIPTION_MODEL || "gpt-transcribe";
  speech.set("model", transcriber);
  speech.set("prompt", "A brief spoken instruction in a wardrobe styling app. Transcribe in the original language.");
  speech.set("languages[]", "en");
  speech.set("file", new Blob([new Uint8Array(await readFile(recording))], { type: "audio/webm" }), "dictation.webm");
  const transcript = z.object({ text: z.string() }).parse(await post("Dictation", transcriber, "audio/transcriptions", speech));
  const normalize = (s: string) => s.toLowerCase().replace(/[^a-z ]/g, "").trim();
  assert.equal(normalize(transcript.text), normalize(spoken), "Dictation mismatch");
  console.log("Browser-format dictation matched the spoken instruction");
}

if (process.argv.includes("--voice-only")) {
  await checkDictation(await mkdtemp(join(tmpdir(), "wearly-voice-")));
} else if (!process.argv.includes("--fixtures-only")) {
  const coord = z.number().int().min(0).max(1000);
  const detections = z.object({ items: z.array(z.object({
    category: z.string(), box2d: z.tuple([coord, coord, coord, coord]),
  })).length(2) }).parse(await response("Intake", vision, p01, [photo(board), text("Analyse this photo.")]));
  for (const [index, item] of [top, bag].entries()) {
    const detected = detections.items.find(d => d.category === item.category);
    assert(detected, "Missing category " + item.category);
    const [y0, x0, y1, x1] = detected.box2d;
    assert(y1 - y0 >= 10 && x1 - x0 >= 10, "Degenerate garment box");
    const centre = (x0 + x1) / 2;
    assert(index === 0 ? centre < 500 : centre > 500, "Garment box is on the wrong side of the photo");
  }
  console.log("Intake passed: both categories and positions matched");

  const constraints = { lockedItemIds: [top.id], excludedItemIds: [], excludedCategories: [] };
  const base = { anchorItemId: top.id, requestedLooks: 1, wardrobe };
  async function look(label: string, request: object) {
    const result = await response(label, stylist, p07, [text("Styling request:\n" + JSON.stringify(request)), ...thumbnails]);
    const parsed = z.object({ status: z.enum(["success", "partial_success"]), looks: z.array(z.unknown()).length(1) }).parse(result);
    const valid = validateLooks(parsed.looks, { wardrobe: categories, ...constraints });
    assert.equal(valid.rejected.length, 0, "Invalid outfit: " + valid.rejected.map(r => r.reason).join(", "));
    return valid.looks[0];
  }
  const original = await look("Style", { ...base, mode: "create", constraints: { ...constraints, requiredOutfitType: null },
    brief: { occasion: "Dinner", text: "Include shoes and build around the locked top." } });
  assert(original.slots.shoes, "Dinner outfit missing requested shoes");
  const policy: RevisionPolicy = { scope: "targeted", editableSlots: ["shoes"], slotActions: [{ slot: "shoes", action: "replace" }] };
  const revised = await look("Restyle", { ...base, mode: "revise", constraints: { ...constraints, requiredOutfitType: original.outfitType },
    brief: { occasion: "Dinner", text: "Swap only my shoes." }, revisionPolicy: policy, baseRevision: 1,
    currentOutfit: { outfitType: original.outfitType, slots: original.slots, title: original.title } });
  assert.equal(checkRevision(revised.slots, original.slots, policy), null, "Shoe swap violated the revision policy");
  console.log("Styling passed. Outfit:", original.slots, "replacement shoes:", revised.slots.shoes);
  if (process.argv.includes("--media")) await checkMedia(revised, top);
}
