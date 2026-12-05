import { Router, type Request, type Response } from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { enhanceSchema, cleanupPrompt } from "../workflows/enhance.ts";
import { CATEGORIES, type ApiError } from "../../shared/contracts.ts";
import { GeminiError, generateImage, imagePart } from "../providers/gemini.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const P04 = fs.readFileSync(path.resolve(__dirname, "../prompts/p04.md"), "utf8");
const PROMPT_VERSION = "P04-v0.3";
const BG = "#F2F0ED";

/** Request/response for POST /api/intake/enhance. Mirror these in shared/contracts.ts. */
export interface EnhanceRequest {
  /** The item's 768x1024 `image` data URL from AnalyseResponse. */
  image: string;
  name: string;
  category: (typeof CATEGORIES)[number];
  subcategory?: string;
}
export interface EnhanceResponse {
  image: string; // 768x1024 JPEG data URL, clean catalogue view on #F2F0ED
  thumb: string; // 384x512
  meta: { model: string; elapsedMs: number; promptVersion: string };
}

function fail(res: Response, status: number, code: string, message: string, retryable = false) {
  const body: ApiError = { code, message, retryable };
  res.status(status).json(body);
}

export const enhanceRouter = Router();

enhanceRouter.post("/", async (req: Request, res: Response) => {
  const started = Date.now();
  const parsed = enhanceSchema.safeParse(req.body);
  const m = parsed.success ? /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(parsed.data.image) : null;
  if (!parsed.success || !m) return fail(res, 400, "invalid_request", "Send the item's image, name and category.");

  let source: Buffer;
  try {
    source = await sharp(Buffer.from(m[1], "base64"), { failOn: "error" })
      .rotate()
      .resize(1024, 1024, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 90 })
      .toBuffer();
  } catch {
    return fail(res, 415, "unreadable_image", "That image could not be read.");
  }

  const prompt = cleanupPrompt(P04, parsed.data);

  let out;
  try {
    out = await generateImage({ parts: [{ text: prompt }, imagePart(source)], label: "enhance" });
  } catch (err) {
    const kind = err instanceof GeminiError ? err.kind : "provider";
    if (kind === "not_configured") return fail(res, 503, "ai_not_configured", "The stylist is not configured.");
    if (kind === "rate_limited") return fail(res, 502, "ai_busy", "The stylist is busy right now. Give it a moment and try again.", true);
    return fail(res, 502, "ai_unavailable", "Couldn't tidy that photo just now. Your original is kept.", true);
  }

  try {
    const image = await sharp(out.image)
      .resize(768, 1024, { fit: "contain", background: BG })
      .flatten({ background: BG })
      .jpeg({ quality: 84 })
      .toBuffer();
    const thumb = await sharp(image).resize(384, 512).jpeg({ quality: 82 }).toBuffer();
    const url = (b: Buffer) => `data:image/jpeg;base64,${b.toString("base64")}`;
    const elapsedMs = Date.now() - started;
    console.log(`[enhance] model=${out.model} elapsedMs=${elapsedMs} outcome=ok`);
    const body: EnhanceResponse = {
      image: url(image),
      thumb: url(thumb),
      meta: { model: out.model, elapsedMs, promptVersion: PROMPT_VERSION },
    };
    res.json(body);
  } catch {
    console.log(`[enhance] model=${out.model} outcome=bad_image`);
    fail(res, 502, "ai_bad_response", "Couldn't tidy that photo just now. Your original is kept.", true);
  }
});
