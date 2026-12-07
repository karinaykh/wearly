import { z } from "zod";
import { CROPPED_BAG_STRAP, type AnalyseResponse, type DetectedItem } from "../shared/contracts.ts";
import { envelopeSchema, itemSchema, validBox } from "../server/workflows/intake.ts";
import { cleanupPrompt, enhanceSchema } from "../server/workflows/enhance.ts";
import { cardParts, cardRequestSchema, JUDGE, selected, type EditorialBrief } from "../server/workflows/editorial.ts";
import type { Part } from "../server/workflows/runtime.ts";
import p01 from "../server/prompts/p01.md";
import p04 from "../server/prompts/p04.md";
import p10 from "../server/prompts/p10.md";
import { bytes64, cardPreview, cleanedItem, cropItem, decodeRaster, finishedCard, jpegUrl, normalize } from "./images.ts";
import { edgePixels } from "../server/lib/cardLayout.ts";
import { imagePart, type openAI } from "./openai.ts";
import { ApiProblem } from "./problem.ts";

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
    system:
      p01 +
      `
For this Site, ${CROPPED_BAG_STRAP} is an additional allowed review reason for bags.
Trace the full visible handle or crossbody strap when setting box2d. If a visible strap is visibly severed
by the photo edge (including the edge of an internally cropped product photo), mark visibility partial
and include both cropped_by_frame and ${CROPPED_BAG_STRAP}. Use the strap reason only when there is
evidence that the strap itself is cut off. A cropped bag body, an occlusion, an intact strap touching
the edge, a strapless bag or an uncertain strap outline does not qualify.`,
    label: "intake",
    parts: [imagePart(await jpegUrl(source, 88)), { text: question }],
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
    meta: { model: result.model, elapsedMs: Date.now() - started, promptVersion: "P01-openai-bags-v3" } };
}

const catalogueEdit = enhanceSchema.extend({
  mode: z.enum(["tidy", "repair_strap"]).default("tidy"),
  sourceImage: z.string().max(3_000_000).optional(),
});

export async function enhance(input: unknown, ai: AI) {
  const start = Date.now();
  const parsed = catalogueEdit.safeParse(input);
  if (!parsed.success) throw new ApiProblem(400, "invalid_request", "Send the item's image, name and category.");
  const data = parsed.data;
  const repair = data.mode === "repair_strap";
  if ((repair || data.sourceImage) && data.category !== "bags") {
    throw new ApiProblem(400, "invalid_request", "Strap repair requires a bag.");
  }
  const guidance = repair
    ? "Tidy this exact bag for the wardrobe catalogue. Photo A identifies the bag. Preserve its body, character face, decorations, colour, texture, hardware and strap attachments. Restore the clipped handle or strap from the wider upload (Photo B) wherever it is visible. If the source also cuts off the loop, continue only the missing span between clearly matching strap ends, using the same material, width and construction. If the ends cannot be matched, retain the visible strap. Keep the whole bag and its strap inside the 3:4 frame with room above on an even #F2F0ED background. Exclude extra handles, clasps and objects."
    : cleanupPrompt(p04, data) +
      (data.category === "bags"
        ? " Frame the full visible strap with room above it. Recover the actual visible shape from the wider source if supplied. Preserve the source's visible ends when the shape is unknowable."
        : "");
  const parts: Part[] = [{ text: guidance }];
  for (const [label, url] of [
    ["Photo A: target crop", data.image],
    ["Photo B: wider reference for this bag", data.sourceImage],
  ] as const) {
    if (!url) continue;
    const ref = imagePart(url);
    const source = await normalize(
      bytes64(ref.inlineData!.data!),
      label.startsWith("Photo A") ? 1024 : 1280,
    ).catch(() => {
      throw new ApiProblem(415, "unreadable_image", "That photo could not be read.");
    });
    parts.push({ text: label }, imagePart(await jpegUrl(source, 90)));
  }
  const out = await ai.edit(parts, "cleanup");
  return {
    ...(await cleanedItem(out.bytes)),
    meta: {
      model: out.model,
      elapsedMs: Date.now() - start,
      promptVersion: repair ? "bag-strap-v2" : "P04-openai-v2",
    },
  };
}

// Only the selected photographs, outfit and palette travel from the editor to the image model.
const magazineSchema = cardRequestSchema.omit({ brief: true });
export function magazineSnapshot(input: unknown) {
  const parsed = magazineSchema.safeParse(input);
  const pieces = parsed.success ? selected(parsed.data) : null;
  if (!parsed.success || !pieces || pieces.length !== parsed.data.items.length ||
      new Set(pieces.map(({ item }) => item.id)).size !== pieces.length ||
      pieces.some(({ item }) => !item.image)) {
    throw new ApiProblem(400, "invalid_request", "Send one photograph for each selected piece.");
  }
  for (const { item } of pieces) imagePart(item.image!);
  return parsed.data;
}

// A preference in the outfit brief. P09, P10 and the handwritten-title direction are the original hackathon text.
const layering = "Use the small intentional overlaps permitted in the Tokyo brief. Compose these real product photographs as one layered outfit. Choose a natural meeting point from the actual pieces: let an open jacket sit behind one shoulder, or let the top just cover the edge of the waistband. With a dress, an accessory can meet its silhouette. Show the garment details, handles and shoe pair clearly. Leave breathing room around the group for a few fine handwritten notes.";
const magazineJudge = JUDGE + `
For this magazine, the following rule takes precedence when checking completeness. An intentional
overlap inside the page is allowed when a garment's visible portions plausibly continue behind a
neighbour. For example, a top can hide one sleeve or front panel of a recognisable blazer, or the
waistband of trousers. Mark a piece incomplete if it is missing, unrecognisable, cut by the outer
page edge, or has an unexplained missing part. Both shoes of a referenced pair must be present.
Also include a boolean photographicOutfit for each card. It is true for faithful photographs of
the selected pieces. It is false for drawn garments, an extra garment, a person, mannequin or
setting. Handwritten notes and abstract pencil marks belong on this page.`;
const reviewSchema = z.object({ cards: z.array(z.object({
  incomplete: z.array(z.string()), textOk: z.boolean(), flatPage: z.boolean(), photographicOutfit: z.boolean(),
})).length(1) });

export async function card(snapshot: z.infer<typeof magazineSchema>, brief: EditorialBrief, ai: AI) {
  const start = Date.now();
  const parts = cardParts({ ...snapshot, brief }, p10, layering);
  if (!parts) throw new ApiProblem(400, "invalid_request", "Send one photograph for each selected piece.");
  const images: string[] = [];
  for (let i = 0; i < snapshot.count; i++) {
    const out = await ai.edit(parts, "editorial");
    const art = await decodeRaster(out.bytes);
    const edge = art.clone().resize(540, 675);
    if (edgePixels(edge.bitmap, edge.width, edge.height, 4)) {
      throw new ApiProblem(502, "editorial_layout", "A piece ran off the page. Please try again.", true);
    }
    const allowed = [snapshot.look.title, ...brief.annotations.map(a => a.text)];
    const answer = await ai.generateJson({
      system: magazineJudge,
      label: "editorial_judge",
      timeoutMs: 25_000,
      parts: [
        { text: "Selected pieces and allowed lettering: " + JSON.stringify({ garments: snapshot.items.map(i => i.name), allowed }) },
        ...parts.slice(1), { text: "Card 0:" }, imagePart(await cardPreview(art)),
      ],
    });
    const review = reviewSchema.safeParse(answer.json);
    const check = review.success && review.data.cards[0];
    if (!check || check.incomplete.length || !check.textOk || !check.flatPage || !check.photographicOutfit) {
      throw new ApiProblem(502, "editorial_style", "The page didn’t match this outfit. Please try again.", true);
    }
    images.push(await finishedCard(art, snapshot.palette));
  }
  return { image: images[0], images, meta: {
    source: "ai", garmentSource: "closet_photos", model: ai.editorial,
    promptVersion: "P10-v0.2", elapsedMs: Date.now() - start, passedChecks: images.length,
  } };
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
  return ai.transcribe(audio);
}
