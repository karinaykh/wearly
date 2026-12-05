import { Router, type Request, type Response, type NextFunction } from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import multer from "multer";
import sharp from "sharp";
import { z } from "zod";
import { CATEGORIES, type AnalyseResponse, type ApiError, type DetectedItem } from "../../shared/contracts.ts";
import { GeminiError, generateJson, imagePart } from "../providers/gemini.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const P01 = fs.readFileSync(path.resolve(__dirname, "../prompts/p01.md"), "utf8");
const PROMPT_VERSION = "P01-v0.3.1";

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_EDGE = 2048;
const MAX_ITEMS = 10;
const CANVAS_W = 768;
const CANVAS_H = 1024;
const INSET = 0.08;
const BG = "#F2F0ED";

function fail(res: Response, status: number, code: string, message: string, retryable = false) {
  const body: ApiError = { code, message, retryable };
  res.status(status).json(body);
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BYTES, files: 1, fields: 4, fieldSize: 500 },
}).single("image");

// ---------- Model output validation (lenient: drop bad items, coerce soft fields) ----------

const str = (fallback: string) => z.string().trim().min(1).max(120).catch(fallback);
const strOrNull = z.string().trim().max(300).nullable().catch(null);
const strList = z.array(z.string().trim().min(1).max(60)).max(12).catch([]);

const itemSchema = z.object({
  detectionIndex: z.number().int().min(0).catch(-1),
  name: str("Unnamed item"),
  category: z.enum(CATEGORIES),
  subcategory: str("unknown"),
  box2d: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  visibility: z.enum(["complete", "partial", "unknown"]).catch("unknown"),
  viewpoint: str("unknown"),
  displayRotationDegrees: z
    .union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)])
    .nullable()
    .catch(null),
  visual: z
    .object({
      primaryColor: str("unknown"),
      secondaryColors: strList,
      colorName: strOrNull,
      pattern: str("unknown"),
      silhouette: strOrNull,
      details: z.record(z.string(), z.string().max(80)).catch({}),
    })
    .catch({ primaryColor: "unknown", secondaryColors: [], colorName: null, pattern: "unknown", silhouette: null, details: {} }),
  styling: z
    .object({
      styles: strList,
      formality: str("unknown"),
      occasions: strList,
      description: strOrNull,
    })
    .catch({ styles: [], formality: "unknown", occasions: [], description: null }),
  climate: z
    .object({
      seasons: strList,
      estimatedWarmth: str("unknown"),
      coverage: str("unknown"),
      suitability: strList,
      layeringRole: str("unknown"),
    })
    .catch({ seasons: [], estimatedWarmth: "unknown", coverage: "unknown", suitability: [], layeringRole: "unknown" }),
  requiresReview: z.boolean().catch(true),
  reviewReasons: strList,
});

const envelopeSchema = z.object({
  status: z.enum(["accepted", "partial", "needs_review", "unsuitable"]).catch("needs_review"),
  imageType: str("unknown"),
  reasonCode: z.string().max(80).nullable().catch(null),
  items: z.array(z.unknown()).catch([]),
});

type ModelItem = z.infer<typeof itemSchema>;

function validBox(b: number[]): boolean {
  const [y0, x0, y1, x1] = b;
  return b.every((n) => Number.isFinite(n) && n >= 0 && n <= 1000) && y1 - y0 >= 10 && x1 - x0 >= 10;
}

// ---------- Image work ----------

async function renderItem(source: Buffer, sw: number, sh: number, item: ModelItem) {
  const [y0, x0, y1, x1] = item.box2d;
  const left = Math.max(0, Math.floor((x0 / 1000) * sw));
  const top = Math.max(0, Math.floor((y0 / 1000) * sh));
  const width = Math.max(1, Math.min(sw - left, Math.ceil(((x1 - x0) / 1000) * sw)));
  const height = Math.max(1, Math.min(sh - top, Math.ceil(((y1 - y0) / 1000) * sh)));

  let crop = await sharp(source).extract({ left, top, width, height }).toBuffer();
  let cw = width;
  let ch = height;
  const rot = item.displayRotationDegrees;
  if (rot) {
    crop = await sharp(crop).rotate(rot).toBuffer(); // sharp rotates clockwise
    if (rot === 90 || rot === 270) [cw, ch] = [ch, cw];
  }

  const innerW = Math.round(CANVAS_W * (1 - 2 * INSET));
  const innerH = Math.round(CANVAS_H * (1 - 2 * INSET));
  const scale = Math.min(innerW / cw, innerH / ch, 2);
  const fw = Math.max(1, Math.round(cw * scale));
  const fh = Math.max(1, Math.round(ch * scale));
  const fitted = await sharp(crop).resize(fw, fh, { fit: "fill" }).toBuffer();

  const image = await sharp({ create: { width: CANVAS_W, height: CANVAS_H, channels: 3, background: BG } })
    .composite([{ input: fitted, left: Math.round((CANVAS_W - fw) / 2), top: Math.round((CANVAS_H - fh) / 2) }])
    .jpeg({ quality: 82 })
    .toBuffer();
  const thumb = await sharp(image).resize(CANVAS_W / 2, CANVAS_H / 2).jpeg({ quality: 82 }).toBuffer();
  const url = (b: Buffer) => `data:image/jpeg;base64,${b.toString("base64")}`;
  return { image: url(image), thumb: url(thumb) };
}

// ---------- Route ----------

export const intakeRouter = Router();

intakeRouter.post(
  "/analyse",
  (req: Request, res: Response, next: NextFunction) => {
    upload(req, res, (err: unknown) => {
      if (!err) return next();
      if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
        return fail(res, 413, "image_too_large", "That photo is over 10 MB. Try a smaller one.");
      }
      return fail(res, 400, "bad_upload", "Could not read the upload. Send one image in the `image` field.");
    });
  },
  async (req: Request, res: Response) => {
    const started = Date.now();
    const file = req.file;
    if (!file) return fail(res, 400, "missing_image", "No image was uploaded.");
    if (!ALLOWED.has(file.mimetype)) {
      return fail(res, 415, "unsupported_type", "Use a JPEG, PNG or WebP photo.");
    }

    let source: Buffer;
    let sw: number;
    let sh: number;
    try {
      const out = await sharp(file.buffer, { failOn: "error" })
        .rotate()
        .resize(MAX_EDGE, MAX_EDGE, { fit: "inside", withoutEnlargement: true })
        .flatten({ background: "#ffffff" })
        .jpeg({ quality: 88 })
        .toBuffer({ resolveWithObject: true });
      source = out.data;
      sw = out.info.width;
      sh = out.info.height;
    } catch {
      return fail(res, 415, "unreadable_image", "That file could not be read as an image.");
    }

    const hint = typeof req.body?.hint === "string" ? req.body.hint.trim().slice(0, 60) : "";
    const parts = [
      imagePart(source),
      { text: hint ? `Analyse this photo. Optional category hint: ${hint}` : "Analyse this photo." },
    ];

    let result;
    try {
      result = await generateJson({ system: P01, parts, label: "intake" });
    } catch (err) {
      const kind = err instanceof GeminiError ? err.kind : "provider";
      if (kind === "not_configured") return fail(res, 503, "ai_not_configured", "The stylist is not configured.", false);
      if (kind === "rate_limited") return fail(res, 502, "ai_busy", "The stylist is busy right now. Give it a moment and try again.", true);
      return fail(res, 502, "ai_unavailable", "Couldn't analyse that photo just now. Please try again.", true);
    }

    const env = envelopeSchema.safeParse(result.json);
    if (!env.success) {
      console.log(`[intake] validation=bad_envelope`);
      return fail(res, 502, "ai_bad_response", "Couldn't analyse that photo just now. Please try again.", true);
    }

    const items: DetectedItem[] = [];
    let dropped = 0;
    if (env.data.status !== "unsuitable") {
      for (const raw of env.data.items.slice(0, MAX_ITEMS)) {
        const parsed = itemSchema.safeParse(raw);
        if (!parsed.success || !validBox(parsed.data.box2d)) {
          dropped++;
          continue;
        }
        const it = parsed.data;
        try {
          const { image, thumb } = await renderItem(source, sw, sh, it);
          const edgeContact = it.box2d.some((n) => n <= 5 || n >= 995);
          items.push({ ...it, detectionIndex: items.length, edgeContact, image, thumb });
        } catch {
          dropped++;
        }
      }
    }

    let status = env.data.status;
    let reasonCode = env.data.reasonCode;
    if (status !== "unsuitable" && items.length === 0) {
      status = "needs_review";
      reasonCode = reasonCode ?? "no_valid_items";
    }

    const elapsedMs = Date.now() - started;
    console.log(
      `[intake] model=${result.model} elapsedMs=${elapsedMs} status=${status} items=${items.length} dropped=${dropped}`,
    );
    const body: AnalyseResponse = {
      status,
      imageType: env.data.imageType,
      reasonCode,
      source: { width: sw, height: sh },
      items,
      meta: { model: result.model, elapsedMs, promptVersion: PROMPT_VERSION },
    };
    res.json(body);
  },
);
