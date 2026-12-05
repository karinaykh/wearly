import { Router, type Request, type Response } from "express";
import type { Part } from "@google/genai";
import { z } from "zod";
import {
  SLOTS,
  SLOT_CATEGORY,
  type Category,
  type Slot,
  type StyleRequest,
  type StyleResponse,
} from "../../shared/contracts.ts";
import { GeminiError, generateJson, reasoningModel } from "../providers/gemini.ts";
import {
  checkRevision,
  isCoreSlot,
  validateLooks,
  type RevisionPolicy,
  type RevisionScope,
  type SlotAction,
} from "../validators/looks.ts";
import { MAX_IMAGES, P07, PROMPT_VERSION, clip, fail, issuePaths, modelStatus, requestSchema, thumbPart } from "./style.ts";

/**
 * Request for POST /api/style/revise. Mirror in shared/contracts.ts. The response is StyleResponse.
 * - "targeted": change only the slots named in slotActions (e.g. swap the shoes, add a layer, remove the bag).
 * - "minimal_change": improve the look for `instruction` (e.g. "make it dressier"), changing as little as needed.
 * - "explore": a genuinely different look that keeps the locked pieces.
 */
export interface RestyleRequest extends Omit<StyleRequest, "requestedLooks"> {
  current: { title?: string; slots: Record<Slot, string | null> };
  scope: RevisionScope;
  slotActions?: SlotAction[];
  /** Free-text styling direction. Guidance only; it cannot override locks or exclusions. */
  instruction?: string;
  requestedLooks?: 1 | 2 | 3;
}

const slotId = z.string().trim().min(1).max(80).nullable();
const reviseSchema = requestSchema.extend({
  current: z.object({
    title: clip(80).optional(),
    slots: z.object({ top: slotId, bottom: slotId, onePiece: slotId, layer: slotId, shoes: slotId, bag: slotId }),
  }),
  scope: z.enum(["targeted", "minimal_change", "explore"]),
  slotActions: z
    .array(z.object({ slot: z.enum(SLOTS), action: z.enum(["replace", "add", "remove"]) }))
    .max(SLOTS.length)
    .default([]),
  instruction: clip(1000).optional(),
  requestedLooks: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(1),
});

export const restyleRouter = Router();

restyleRouter.post("/", async (req: Request, res: Response) => {
  const started = Date.now();
  const parsed = reviseSchema.safeParse(req.body);
  if (!parsed.success) {
    console.log(`[restyle] invalid_request ${issuePaths(parsed.error)}`);
    return fail(res, 400, "invalid_request", "The restyle request was not valid.");
  }
  const body = parsed.data;

  const wardrobe = new Map<string, Category>();
  for (const w of body.wardrobe) wardrobe.set(w.id, w.category);
  if (wardrobe.size !== body.wardrobe.length) return fail(res, 400, "invalid_request", "Wardrobe item IDs must be unique.");
  if (new Set(body.slotActions.map((a) => a.slot)).size !== body.slotActions.length) {
    return fail(res, 400, "invalid_request", "Each slot can have only one action.");
  }
  if (body.scope === "targeted" && body.slotActions.length === 0) {
    return fail(res, 400, "invalid_request", "A targeted restyle needs at least one slot action.");
  }

  const anchor = body.anchorItemId ?? null;
  const locked = [...new Set([...body.lockedItemIds, ...(anchor ? [anchor] : [])])];
  const early = (status: StyleResponse["status"], clarification: string) => {
    console.log(`[restyle] model=none elapsedMs=${Date.now() - started} status=${status} precheck`);
    const out: StyleResponse = {
      status,
      looks: [],
      clarification,
      meta: { model: reasoningModel(), elapsedMs: Date.now() - started, promptVersion: PROMPT_VERSION, rejectedLooks: 0 },
    };
    res.json(out);
  };

  // The outfit being revised must itself be a valid look from this wardrobe.
  const current = body.current.slots;
  const currentCheck = validateLooks([{ slots: current }], {
    wardrobe,
    lockedItemIds: [],
    excludedItemIds: [],
    excludedCategories: [],
  });
  if (currentCheck.looks.length !== 1) {
    // e.g. a piece was deleted from the closet, or the look has lost its top or bottom
    console.log(`[restyle] current_look_invalid reason=${currentCheck.rejected[0]?.reason ?? "unknown"}`);
    return early(
      "needs_clarification",
      "This look has a piece that is no longer in your closet, or is missing a main piece. Start a fresh look and I'll take it from there.",
    );
  }


  const isExcluded = (id: string) =>
    body.excludedItemIds.includes(id) || body.excludedCategories.includes(wardrobe.get(id)!);
  if (locked.some((l) => !wardrobe.has(l))) {
    return early("constraint_conflict", "A locked piece is no longer in your closet. Unlock it and try again.");
  }
  if (locked.some(isExcluded)) {
    return early("constraint_conflict", "A piece you locked is also excluded. Unlock it or remove the exclusion.");
  }

  // Conflicts code can prove are answered without a model call.
  for (const { slot, action } of body.slotActions) {
    const now = current[slot];
    if (action === "remove" && isCoreSlot(slot)) {
      return early("constraint_conflict", "A look needs its main pieces. Try replacing that piece instead of removing it.");
    }
    if ((action === "replace" || action === "remove") && now === null) {
      return early("constraint_conflict", `There is nothing in that slot to ${action}.`);
    }
    if (action === "add" && now !== null) {
      return early("constraint_conflict", "That slot is already filled. Try replacing the piece instead.");
    }
    if ((action === "replace" || action === "remove") && now !== null && locked.includes(now)) {
      return early("constraint_conflict", "That piece is locked. Unlock it first if you want to change it.");
    }
    if (action === "replace" || action === "add") {
      const candidates = body.wardrobe.filter(
        (w) => w.category === SLOT_CATEGORY[slot] && w.id !== now && !isExcluded(w.id),
      );
      if (candidates.length === 0) {
        return early("insufficient_wardrobe", "There is no other piece of that kind in your closet to use.");
      }
    }
  }

  const policy: RevisionPolicy = {
    scope: body.scope,
    editableSlots: body.scope === "targeted" ? body.slotActions.map((a) => a.slot) : [...SLOTS],
    slotActions: body.slotActions,
  };

  const eligible = body.wardrobe.filter((w) => !isExcluded(w.id));
  const outfitType = current.onePiece !== null ? "one_piece" : "separates";
  const request = {
    mode: "revise",
    brief: { ...body.brief, ...(body.instruction ? { text: body.instruction } : {}) },
    constraints: {
      lockedItemIds: locked,
      excludedItemIds: body.excludedItemIds,
      excludedCategories: body.excludedCategories,
      requiredOutfitType: body.scope === "targeted" ? outfitType : null,
    },
    anchorItemId: anchor,
    currentOutfit: { outfitType, title: body.current.title ?? null, slots: current },
    baseRevision: 1,
    revisionPolicy: policy,
    requestedLooks: body.requestedLooks,
    wardrobe: eligible.map(({ thumb: _thumb, ...rest }) => ({ ...rest, availability: "available" })),
  };

  const parts: Part[] = [{ text: `Styling request:\n${JSON.stringify(request)}` }];
  // Pieces in the current look first, so their images always make the cap.
  const inLook = new Set(Object.values(current).filter((v): v is string => v !== null));
  const ordered = [...eligible].sort((a, b) => Number(inLook.has(b.id)) - Number(inLook.has(a.id)));
  let images = 0;
  for (const w of ordered) {
    if (images >= MAX_IMAGES) break;
    const p = w.thumb ? thumbPart(w.thumb) : null;
    if (!p) continue;
    parts.push({ text: `Wardrobe item ID: ${w.id}` }, p);
    images++;
  }

  let result;
  try {
    result = await generateJson({ system: P07, parts, label: "restyle" });
  } catch (err) {
    const kind = err instanceof GeminiError ? err.kind : "provider";
    if (kind === "not_configured") return fail(res, 503, "ai_not_configured", "The stylist is not configured.");
    if (kind === "rate_limited") return fail(res, 502, "ai_busy", "The stylist is busy right now. Give it a moment and try again.", true);
    return fail(res, 502, "ai_unavailable", "The stylist couldn't finish that just now. Please try again.", true);
  }

  const raw = (result.json && typeof result.json === "object" ? result.json : {}) as Record<string, unknown>;
  const st = modelStatus.safeParse(raw.status);
  if (!st.success) {
    console.log(`[restyle] validation=bad_envelope`);
    return fail(res, 502, "ai_bad_response", "The stylist couldn't finish that just now. Please try again.", true);
  }

  const { looks: valid, rejected } = validateLooks(raw.looks, {
    wardrobe,
    lockedItemIds: locked,
    excludedItemIds: body.excludedItemIds,
    excludedCategories: body.excludedCategories,
  });
  const reasons: string[] = rejected.map((r) => r.reason);
  const looks = valid
    .filter((l) => {
      const why = checkRevision(l.slots, current, policy);
      if (why) reasons.push(why);
      return !why;
    })
    .slice(0, body.requestedLooks);

  let status: StyleResponse["status"] = st.data;
  let clarification = typeof raw.clarification === "string" ? raw.clarification.trim().slice(0, 500) || null : null;
  const modelHadLooks = status === "success" || status === "partial_success";
  if (modelHadLooks && looks.length === 0) {
    // Nothing usable came back; the caller keeps the current look as it is.
    status = "constraint_conflict";
    clarification =
      reasons.includes("unchanged") && clarification
        ? clarification
        : "I couldn't find a change that keeps to your choices, so your look is unchanged.";
  } else if (status === "success" && (reasons.length > 0 || looks.length < body.requestedLooks)) {
    status = "partial_success";
    clarification ??= `I found ${looks.length} option${looks.length === 1 ? "" : "s"} that work with your closet.`;
  } else if (!modelHadLooks) {
    clarification ??= "I couldn't restyle this look with the pieces available.";
  }

  const elapsedMs = Date.now() - started;
  console.log(
    `[restyle] model=${result.model} elapsedMs=${elapsedMs} scope=${body.scope} status=${status} looks=${looks.length} rejected=${reasons.length}` +
      (reasons.length ? ` reasons=${reasons.join(",")}` : "") +
      ` images=${images}`,
  );
  const out: StyleResponse = {
    status,
    looks: modelHadLooks ? looks : [],
    clarification,
    meta: { model: result.model, elapsedMs, promptVersion: PROMPT_VERSION, rejectedLooks: reasons.length },
  };
  res.json(out);
});
