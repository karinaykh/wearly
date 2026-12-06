import { z } from "zod";
import type { AnalyseResponse, DetectedItem } from "../shared/contracts.ts";
import { envelopeSchema, itemSchema, validBox } from "../server/workflows/intake.ts";
import { cleanupPrompt, enhanceSchema } from "../server/workflows/enhance.ts";
import { cardParts, cardRequestSchema, JUDGE, selected } from "../server/workflows/editorial.ts";
import type { Part } from "../server/workflows/runtime.ts";
import p01 from "../server/prompts/p01.md";
import p04 from "../server/prompts/p04.md";
import p10 from "../server/prompts/p10-openai.md";
import { bytes64, cardArtwork, cleanedItem, cropItem, decodeRaster, finishedCard, jpegUrl, normalize } from "./images.ts";
import { ApiProblem, imagePart, type openAI } from "./openai.ts";

type AI = ReturnType<typeof openAI>;

export async function analyse(form: FormData, ai: AI): Promise<AnalyseResponse> {
  const started = Date.now();
  const file = form.get("image");
  if (!(file instanceof Blob) || !file.size) throw new ApiProblem(400, "missing_image", "No image was uploaded.");
  if (file.size > 10 * 1024 * 1024) throw new ApiProblem(413, "image_too_large", "That photo is over 10 MB. Try a smaller one.");
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) throw new ApiProblem(415, "unsupported_type", "Use a JPEG, PNG or WebP photo.");
  const source = await normalize(new Uint8Array(await file.arrayBuffer()), 2048)
    .catch(() => { throw new ApiProblem(415, "unreadable_image", "That file could not be read as an image."); });
  const hint = form.get("hint");
  const question = typeof hint === "string" && hint.trim()
    ? "Analyse this photo. Optional category hint: " + hint.trim().slice(0, 60) : "Analyse this photo.";
  const result = await ai.generateJson({
    system: p01, label: "intake", parts: [imagePart(await jpegUrl(source, 88)), { text: question }],
  });
  const envelope = envelopeSchema.safeParse(result.json);
  if (!envelope.success) throw new ApiProblem(502, "ai_bad_response", "Couldn't analyse that photo just now. Please try again.", true);
  let { status, imageType, reasonCode } = envelope.data;
  const items: DetectedItem[] = [];
  if (status !== "unsuitable") {
    for (const candidate of envelope.data.items.slice(0, 10)) {
      const parsed = itemSchema.safeParse(candidate);
      if (!parsed.success || !validBox(parsed.data.box2d)) continue;
      const it = parsed.data;
      const images = await cropItem(source, it);
      items.push({ ...it, detectionIndex: items.length, edgeContact: it.box2d.some(n => n <= 5 || n >= 995), ...images });
    }
    if (!items.length) { status = "needs_review"; reasonCode ??= "no_valid_items"; }
  }
  return { status, imageType, reasonCode, source: { width: source.width, height: source.height }, items,
    meta: { model: result.model, elapsedMs: Date.now() - started, promptVersion: "P01-v0.3.1" } };
}

export async function enhance(input: unknown, ai: AI) {
  const start = Date.now();
  const parsed = enhanceSchema.safeParse(input);
  if (!parsed.success) throw new ApiProblem(400, "invalid_request", "Send the item's image, name and category.");
  const ref = imagePart(parsed.data.image);
  const source = await normalize(bytes64(ref.inlineData!.data!), 1024)
    .catch(() => { throw new ApiProblem(415, "unreadable_image", "That image could not be read."); });
  const out = await ai.edit([{ text: cleanupPrompt(p04, parsed.data) }, imagePart(await jpegUrl(source, 90))], "cleanup");
  return { ...await cleanedItem(out.bytes), meta: { model: out.model, elapsedMs: Date.now() - start, promptVersion: "P04-v0.3" } };
}

const grade = z.object({ cards: z.array(z.object({ incomplete: z.array(z.string()), textOk: z.boolean(), flatPage: z.boolean() })).min(1) });
const siteCardSchema = cardRequestSchema.extend({ layoutGuide: z.string().max(2_000_000).optional() });

export async function card(input: unknown, ai: AI) {
  const start = Date.now();
  const parsed = siteCardSchema.safeParse(input);
  const pieces = parsed.success ? selected(parsed.data) : null;
  const parts = parsed.success ? cardParts(parsed.data, p10) : null;
  if (!parsed.success || !parts || !pieces) throw new ApiProblem(400, "invalid_request", "Send the final look, its pieces with images, and the brief.");
  const { look, brief, count, palette, layoutGuide } = parsed.data;
  let photoPage;
  if (layoutGuide) {
    const reference = imagePart(layoutGuide);
    photoPage = await decodeRaster(bytes64(reference.inlineData!.data!)).catch(() => null);
    if (!photoPage || photoPage.width !== 1080 || photoPage.height !== 1350)
      throw new ApiProblem(400, "invalid_layout", "Send a 1080 × 1350 photo layout.");
    parts.push({ text: "Final attachment: layout guide. Match the placement, scale, visible silhouettes, lettering and small pen and coloured-pencil accents in the open paper. The earlier photographs contain the full garment details." }, reference);
  }
  const judge: Part[] = [{ text: "Allowed title and notes: " + JSON.stringify([look.title, ...brief.annotations.map(a => a.text)]) }];
  for (const { item } of pieces) judge.push({ text: "Reference: " + item.name }, imagePart(item.image!));
  const images: string[] = [];
  let passedChecks = 0;
  let photoLayouts = 0;
  // Each requested illustration starts exactly one render. A new version requires a new request.
  for (let i = 0; i < count; i++) {
    const out = await ai.edit(parts, "editorial");
    const { art, inside, preview } = await cardArtwork(out.bytes);
    let passed = false;
    if (inside) {
      try {
        const answer = await ai.generateJson({ system: JUDGE, label: "editorial_judge", timeoutMs: 25_000,
          parts: [...judge, { text: "Card 0:" }, imagePart(preview)] });
        const { cards: [check] } = grade.parse(answer.json);
        passed = !check.incomplete.length && check.textOk && check.flatPage;
      } catch {
        // A missing grade uses the photo composition when the client supplied one.
      }
    }
    if (passed) passedChecks++;
    if (!passed && photoPage) {
      images.push(await finishedCard(photoPage.clone(), palette));
      photoLayouts++;
    } else {
      images.push(await finishedCard(art, palette));
    }
  }
  return { image: images[0], images, meta: { model: ai.editorial, elapsedMs: Date.now() - start, promptVersion: "P10-openai-v3", passedChecks, photoLayouts } };
}

const audioTypes: Record<string, string> = {
  "audio/webm": "webm", "video/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/m4a": "m4a",
  "audio/x-m4a": "m4a", "audio/aac": "aac", "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/wav": "wav", "audio/x-wav": "wav",
};
export async function voice(form: FormData, ai: AI) {
  const audio = form.get("audio");
  if (!(audio instanceof Blob) || !audio.size) throw new ApiProblem(400, "missing_audio", "No recording was uploaded.");
  if (audio.size > 2 * 1024 * 1024) throw new ApiProblem(413, "audio_too_large", "That recording is too long. Keep it under about 30 seconds.");
  const ext = audioTypes[audio.type.split(";")[0].trim().toLowerCase()];
  if (!ext) throw new ApiProblem(415, "unsupported_type", "That recording format isn't supported.");
  return ai.transcribe(audio, "speech." + ext);
}
