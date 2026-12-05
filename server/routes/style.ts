import { Router, type Request, type Response } from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Part } from "@google/genai";
import { z } from "zod";
import {
  CATEGORIES,
  type ApiError,
  type Category,
  type StyleRequest,
  type StyleResponse,
} from "../../shared/contracts.ts";
import { GeminiError, generateJson } from "../providers/gemini.ts";
import { validateLooks } from "../validators/looks.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const P07 = fs.readFileSync(path.resolve(__dirname, "../prompts/p07.md"), "utf8");
export const PROMPT_VERSION = "P07-v0.4";
export const MAX_IMAGES = 24;

export function fail(res: Response, status: number, code: string, message: string, retryable = false) {
  const body: ApiError = { code, message, retryable };
  res.status(status).json(body);
}

// ---------- Request validation ----------

const s = (max: number) => z.string().trim().max(max);
/** Free text from the user (typed or dictated): too long is clipped, never rejected. */
export const clip = (max: number) => z.string().transform((v) => v.trim().slice(0, max));
const id = z.string().trim().min(1).max(80);
const tags = z.array(s(60)).max(16).default([]);

const wardrobeItem = z.object({
  id,
  name: s(120),
  category: z.enum(CATEGORIES),
  subcategory: s(60).default("unknown"),
  visual: z.object({
    primaryColor: s(60).default("unknown"),
    secondaryColors: tags,
    colorName: s(60).nullable().default(null),
    pattern: s(60).default("unknown"),
    silhouette: s(60).nullable().default(null),
    details: z.record(s(40), s(80)).default({}),
  }),
  styling: z.object({
    styles: tags,
    formality: s(60).default("unknown"),
    occasions: tags,
    description: s(300).nullable().default(null),
  }),
  climate: z.object({
    seasons: tags,
    estimatedWarmth: s(60).default("unknown"),
    coverage: s(60).default("unknown"),
    suitability: tags,
    layeringRole: s(60).default("unknown"),
  }),
  thumb: z.string().max(400_000).optional(),
});

export const requestSchema = z.object({
  brief: z
    .object({
      occasion: clip(120).optional(),
      mood: clip(120).optional(),
      text: clip(1000).optional(),
      date: s(40).optional(),
      city: clip(80).optional(),
      weather: z
        .object({ summary: clip(400), source: z.enum(["live", "user", "sample"]) })
        .nullable()
        .optional(),
    })
    .default({}),
  anchorItemId: id.nullable().optional(),
  lockedItemIds: z.array(id).max(6).default([]),
  excludedItemIds: z.array(id).max(60).default([]),
  excludedCategories: z.array(z.enum(CATEGORIES)).max(CATEGORIES.length).default([]),
  requestedLooks: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(3),
  wardrobe: z.array(wardrobeItem).min(1).max(150),
});

export const modelStatus = z.enum(["success", "partial_success", "insufficient_wardrobe", "constraint_conflict", "needs_clarification"]);

export function thumbPart(dataUrl: string): Part | null {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  return m ? { inlineData: { mimeType: m[1], data: m[2] } } : null;
}

/** Which fields failed validation, for the log. Field names and codes only, never values. */
export function issuePaths(err: z.ZodError): string {
  return err.issues.slice(0, 6).map((i) => `${i.path.join(".") || "(body)"}:${i.code}`).join(",");
}

// ---------- Route ----------

export const styleRouter = Router();

styleRouter.post("/", async (req: Request, res: Response) => {
  const started = Date.now();
  const parsed = requestSchema.safeParse(req.body);
  if (!parsed.success) {
    console.log(`[style] invalid_request ${issuePaths(parsed.error)}`);
    return fail(res, 400, "invalid_request", "The styling request was not valid.");
  }
  const body = parsed.data satisfies StyleRequest;
  const model0 = process.env.GEMINI_REASONING_MODEL || "gemini-4-hydrogen";

  const wardrobe = new Map<string, Category>();
  for (const w of body.wardrobe) wardrobe.set(w.id, w.category);
  if (wardrobe.size !== body.wardrobe.length) {
    return fail(res, 400, "invalid_request", "Wardrobe item IDs must be unique.");
  }

  const anchor = body.anchorItemId ?? null;
  const locked = [...new Set([...body.lockedItemIds, ...(anchor ? [anchor] : [])])];
  const early = (status: StyleResponse["status"], clarification: string) => {
    console.log(`[style] model=none elapsedMs=${Date.now() - started} status=${status} precheck`);
    const out: StyleResponse = {
      status,
      looks: [],
      clarification,
      meta: { model: model0, elapsedMs: Date.now() - started, promptVersion: PROMPT_VERSION, rejectedLooks: 0 },
    };
    res.json(out);
  };
  // Conflicts code can prove are answered without a model call.
  if (locked.some((l) => !wardrobe.has(l))) {
    return early("constraint_conflict", "A piece you chose to build around is no longer in your closet. Pick another piece and try again.");
  }
  if (locked.some((l) => body.excludedItemIds.includes(l) || body.excludedCategories.includes(wardrobe.get(l)!))) {
    return early("constraint_conflict", "A piece you locked is also excluded. Unlock it or remove the exclusion.");
  }

  const eligible = body.wardrobe.filter(
    (w) => !body.excludedItemIds.includes(w.id) && !body.excludedCategories.includes(w.category),
  );

  const request = {
    mode: "create",
    brief: body.brief,
    constraints: {
      lockedItemIds: locked,
      excludedItemIds: body.excludedItemIds,
      excludedCategories: body.excludedCategories,
      requiredOutfitType: null,
    },
    anchorItemId: anchor,
    requestedLooks: body.requestedLooks,
    wardrobe: eligible.map(({ thumb: _thumb, ...rest }) => ({ ...rest, availability: "available" })),
  };

  const parts: Part[] = [{ text: `Styling request:\n${JSON.stringify(request)}` }];
  // Locked pieces first so the anchor's image always makes the cap.
  const withThumbs = [...eligible].sort((a, b) => Number(locked.includes(b.id)) - Number(locked.includes(a.id)));
  let images = 0;
  for (const w of withThumbs) {
    if (images >= MAX_IMAGES) break;
    const p = w.thumb ? thumbPart(w.thumb) : null;
    if (!p) continue;
    parts.push({ text: `Wardrobe item ID: ${w.id}` }, p);
    images++;
  }

  let result;
  try {
    result = await generateJson({ system: P07, parts, label: "style" });
  } catch (err) {
    const kind = err instanceof GeminiError ? err.kind : "provider";
    if (kind === "not_configured") return fail(res, 503, "ai_not_configured", "The stylist is not configured.");
    if (kind === "rate_limited") return fail(res, 502, "ai_busy", "The stylist is busy right now. Give it a moment and try again.", true);
      return fail(res, 502, "ai_unavailable", "The stylist couldn't finish that just now. Please try again.", true);
  }

  const raw = (result.json && typeof result.json === "object" ? result.json : {}) as Record<string, unknown>;
  const st = modelStatus.safeParse(raw.status);
  if (!st.success) {
    console.log(`[style] validation=bad_envelope`);
    return fail(res, 502, "ai_bad_response", "The stylist couldn't finish that just now. Please try again.", true);
  }

  const { looks: valid, rejected } = validateLooks(raw.looks, {
    wardrobe,
    lockedItemIds: locked,
    excludedItemIds: body.excludedItemIds,
    excludedCategories: body.excludedCategories,
  });
  const looks = valid.slice(0, body.requestedLooks);
  let status: StyleResponse["status"] = st.data;
  let clarification = typeof raw.clarification === "string" ? raw.clarification.trim().slice(0, 500) || null : null;

  const modelHadLooks = status === "success" || status === "partial_success";
  if (modelHadLooks && looks.length === 0) {
    status = "needs_clarification";
    clarification = "I couldn't put together a look from these pieces that keeps to your choices. Try unlocking a piece or adding more to your closet.";
  } else if (status === "success" && (rejected.length > 0 || looks.length < body.requestedLooks)) {
    status = "partial_success";
    clarification ??= `I found ${looks.length} look${looks.length === 1 ? "" : "s"} that work with your closet.`;
  } else if (!modelHadLooks) {
    clarification ??= "I couldn't build a look from this closet yet.";
  }

  const elapsedMs = Date.now() - started;
  console.log(
    `[style] model=${result.model} elapsedMs=${elapsedMs} status=${status} looks=${looks.length} rejected=${rejected.length}` +
      (rejected.length ? ` reasons=${rejected.map((r) => r.reason).join(",")}` : "") +
      ` images=${images}`,
  );
  const out: StyleResponse = {
    status,
    looks: modelHadLooks ? looks : [],
    clarification,
    meta: { model: result.model, elapsedMs, promptVersion: PROMPT_VERSION, rejectedLooks: rejected.length },
  };
  res.json(out);
});
