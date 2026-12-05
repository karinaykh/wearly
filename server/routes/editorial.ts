import { Router, type Request, type Response } from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Part } from "@google/genai";
import sharp from "sharp";
import { cardParts, cardRequestSchema, editorialBrief, editorialFailure, JUDGE, selected, type CardRequest, type EditorialCardResponse } from "../workflows/editorial.ts";
import { fail } from "../workflows/runtime.ts";
import { finishCard, touchesEdge } from "../lib/cardFinish.ts";
import { reasoningModel, editorialModel, generateImage, generateJson, imagePart } from "../providers/gemini.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const P09 = fs.readFileSync(path.resolve(__dirname, "../prompts/p09.md"), "utf8");
const P10 = fs.readFileSync(path.resolve(__dirname, "../prompts/p10.md"), "utf8");

export const editorialRouter = Router();
editorialRouter.post("/brief", (req, res) => editorialBrief(req.body, res, { model: reasoningModel(), generateJson }, P09));

const legacyLayout = 'Overrides (these take precedence over the typography and wordmark guidance above): 1. Title: write the outfit title by hand in the same neat, thin pen script as the notes, like a diary heading, in soft black, on one line, only about twice the size of the notes. No serif or printed headline. 2. Do not draw the wearly wordmark, any logo or any footer text. The application adds its own logo below the artwork. 3. The palette is empty, so draw no colour swatches. 4. Layout: first place all the garments, each one whole and fully inside the page with a clear margin on all four sides. No garment may touch or run off any edge, and none may be cut in half. Scale the garments down if that is what it takes to fit them all. 5. Text: print each annotation exactly once and no words other than the title and the annotations. Never print labels such as hero, items, palette or mood. 6. The page is one flat sheet that fills the whole image edge to edge: no notebook, paper edge, shadow, border lines, frame or coloured background around it.';

export const buildCardParts = (body: CardRequest) => cardParts(body, P10, legacyLayout);

/** Small copies of the garment photos for the checker: it needs shapes, not detail, and small inputs are faster. */
export async function judgeContext(body: CardRequest): Promise<Part[] | null> {
  const pieces = selected(body);
  if (!pieces) return null;
  const allowed = [body.look.title, ...body.brief.annotations.map((a) => a.text)];
  const parts: Part[] = [
    {
      text:
        `Garments in this outfit: ${pieces.map((p) => p.item.name).join("; ")}.\n` +
        `Allowed text: title "${allowed[0]}"; notes ${allowed.slice(1).map((n) => `"${n}"`).join(", ") || "(none)"}.\nReference photos:`,
    },
  ];
  for (const { item } of pieces) {
    const m = item.image ? /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(item.image) : null;
    if (!m) continue;
    try {
      const small = await sharp(Buffer.from(m[1], "base64")).resize(300, 400, { fit: "inside" }).jpeg({ quality: 78 }).toBuffer();
      parts.push({ text: `Reference: ${item.name}` }, imagePart(small));
    } catch {
      // a reference that cannot be read is simply left out
    }
  }
  return parts;
}

/** Asks the reasoning model whether one candidate shows every garment whole, with only the allowed text, on a flat page. */
export async function judgeCard(context: Part[] | null, card: Buffer): Promise<boolean> {
  if (!context) return true;
  try {
    const small = await sharp(card).resize(720, 900, { fit: "inside" }).jpeg({ quality: 80 }).toBuffer();
    const r = await generateJson({
      system: JUDGE,
      parts: [...context, { text: "Card 0:" }, imagePart(small)],
      timeoutMs: 25_000,
      label: "editorial_judge",
    });
    const entry = (r.json as { cards?: Array<{ incomplete?: unknown; textOk?: unknown; flatPage?: unknown }> })?.cards?.[0];
    if (!entry) return true;
    const whole = !(Array.isArray(entry.incomplete) && entry.incomplete.length > 0);
    return whole && entry.textOk !== false && entry.flatPage !== false;
  } catch {
    return true; // the check is a bonus: if it fails, keep the card
  }
}

editorialRouter.post("/card", async (req: Request, res: Response) => {
  const started = Date.now();
  const parsed = cardRequestSchema.safeParse(req.body);
  const parts = parsed.success ? buildCardParts(parsed.data) : null;
  if (!parsed.success || !parts) {
    console.log(`[editorial] card invalid_request ${parsed.success ? "items_or_images_missing" : parsed.error.issues.slice(0, 6).map((i) => `${i.path.join(".")}:${i.code}`).join(",")}`);
    return fail(res, 400, "invalid_request", "Send the final look, its pieces with images, and the brief.");
  }
  // Layouts vary from run to run, so three candidates are started together and each is checked the moment it
  // arrives: code rejects one where a piece runs off the page, the reasoning model rejects a half-drawn or
  // duplicated piece, stray text or a drawn border. The response goes out as soon as enough have passed.
  const model = editorialModel();
  const want = parsed.data.count;
  type Candidate = { art: Buffer; clean: boolean; inside: boolean };
  const context = await judgeContext(parsed.data);
  const done: Candidate[] = [];
  let lastError: unknown = null;
  const TOTAL = 3;
  const batch = () => new Promise<Candidate[]>((resolve) => {
    let finished = false;
    let settled = 0;
    const maybeFinish = () => {
      if (finished) return;
      const passed = done.filter((c) => c.clean);
      if (passed.length >= want || settled === TOTAL) {
        finished = true;
        // Cards that failed a check are only used when nothing passed; prefer one that at least stays on the page.
        const fallback = [...done].sort((x, y) => Number(y.inside) - Number(x.inside)).slice(0, 1);
        resolve((passed.length > 0 ? passed : fallback).slice(0, want));
      }
    };
    for (let i = 0; i < TOTAL; i++) {
      generateImage({ parts, model, aspectRatio: "4:5", timeoutMs: 120_000, label: "editorial_card" })
        .then(async (out) => {
          const inside = await touchesEdge(out.image).then((t) => !t, () => true);
          const clean = inside && !finished ? await judgeCard(context, out.image) : false;
          done.push({ art: out.image, clean, inside });
        })
        .catch((err) => {
          lastError = err;
        })
        .finally(() => {
          settled++;
          maybeFinish();
        });
    }
  });
  let chosen = await batch();
  let batches = 1;
  if (!chosen.some((c) => c.clean)) {
    // All three failed a check: one more batch, then return the best there is.
    chosen = await batch();
    batches = 2;
  }
  const madeAtReturn = done.length;

  const images: string[] = [];
  let clean = 0;
  for (const c of chosen) {
    try {
      // Adds the footer with exact swatches and the wearly. logo, so every saved or shared copy carries them.
      const jpeg = await finishCard(c.art, parsed.data.palette);
      images.push(`data:image/jpeg;base64,${jpeg.toString("base64")}`);
      if (c.clean) clean++;
    } catch {
      // an undecodable image counts as a failed attempt
    }
  }
  if (images.length === 0) {
    console.log(`[editorial] card outcome=failed`);
    return lastError
      ? editorialFailure(res, lastError)
      : fail(res, 502, "ai_bad_response", "Couldn't make the style card just now. Please try again.", true);
  }
  const elapsedMs = Date.now() - started;
  console.log(
    `[editorial] card model=${model} elapsedMs=${elapsedMs} checkedAtReturn=${madeAtReturn} passed=${clean} returned=${images.length} batches=${batches}`,
  );
  const body: EditorialCardResponse = {
    image: images[0],
    images,
    meta: { model, elapsedMs, promptVersion: "P10-v0.2", passedChecks: clean },
  };
  res.json(body);
});
