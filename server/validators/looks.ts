import { SLOTS, SLOT_CATEGORY, type Category, type Look, type Slot } from "../../shared/contracts.ts";

export interface LookConstraints {
  /** id -> category for every item in the request wardrobe */
  wardrobe: Map<string, Category>;
  lockedItemIds: string[];
  excludedItemIds: string[];
  excludedCategories: Category[];
}

export interface LookRejection {
  index: number;
  reason:
    | "malformed"
    | "unknown_id"
    | "wrong_category"
    | "bad_grammar"
    | "duplicate_id"
    | "missing_locked"
    | "excluded_item"
    | "excluded_category"
    | "duplicate_look";
}

export interface LooksValidation {
  looks: Look[];
  rejected: LookRejection[];
}

const text = (v: unknown, max: number, fallback = ""): string =>
  typeof v === "string" ? v.trim().slice(0, max) : fallback;
const textOrNull = (v: unknown, max: number): string | null =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;

/**
 * Validates model-proposed looks against the request. Pure: never invents or repairs IDs.
 * A look that fails any structural rule is dropped; only heroItemId is nulled rather than rejected.
 */
export function validateLooks(rawLooks: unknown, c: LookConstraints): LooksValidation {
  const looks: Look[] = [];
  const rejected: LookRejection[] = [];
  const seen = new Set<string>();
  const list = Array.isArray(rawLooks) ? rawLooks : [];

  list.forEach((raw, index) => {
    const reject = (reason: LookRejection["reason"]) => rejected.push({ index, reason });
    if (!raw || typeof raw !== "object") return reject("malformed");
    const r = raw as Record<string, unknown>;
    const rs = r.slots;
    if (!rs || typeof rs !== "object") return reject("malformed");

    const slots = {} as Record<Slot, string | null>;
    for (const slot of SLOTS) {
      const v = (rs as Record<string, unknown>)[slot];
      if (v === null || v === undefined || v === "") slots[slot] = null;
      else if (typeof v === "string") slots[slot] = v;
      else return reject("malformed");
    }

    const ids: string[] = [];
    for (const slot of SLOTS) {
      const id = slots[slot];
      if (id === null) continue;
      const category = c.wardrobe.get(id);
      if (category === undefined) return reject("unknown_id");
      if (category !== SLOT_CATEGORY[slot]) return reject("wrong_category");
      if (ids.includes(id)) return reject("duplicate_id");
      ids.push(id);
    }

    const separates = slots.top !== null && slots.bottom !== null && slots.onePiece === null;
    const onePiece = slots.onePiece !== null && slots.top === null && slots.bottom === null;
    if (!separates && !onePiece) return reject("bad_grammar");

    if (c.lockedItemIds.some((id) => !ids.includes(id))) return reject("missing_locked");
    if (ids.some((id) => c.excludedItemIds.includes(id))) return reject("excluded_item");
    if (ids.some((id) => c.excludedCategories.includes(c.wardrobe.get(id)!))) return reject("excluded_category");

    const key = [...ids].sort().join("|");
    if (seen.has(key)) return reject("duplicate_look");
    seen.add(key);

    const cc = (r.contextConsiderations && typeof r.contextConsiderations === "object"
      ? r.contextConsiderations
      : {}) as Record<string, unknown>;
    looks.push({
      outfitType: onePiece ? "one_piece" : "separates",
      title: text(r.title, 80, "Untitled look"),
      slots,
      heroItemId: typeof r.heroItemId === "string" && ids.includes(r.heroItemId) ? r.heroItemId : null,
      mood: text(r.mood, 120),
      styleTags: Array.isArray(r.styleTags)
        ? r.styleTags.filter((t): t is string => typeof t === "string").map((t) => t.slice(0, 40)).slice(0, 6)
        : [],
      rationale: text(r.rationale, 600),
      contextConsiderations: {
        weather: textOrNull(cc.weather, 300),
        occasion: textOrNull(cc.occasion, 300),
        preferences: textOrNull(cc.preferences, 300),
      },
    });
  });

  return { looks, rejected };
}

// ---------- Revision (restyle) rules ----------

export type RevisionScope = "targeted" | "minimal_change" | "explore";
export type SlotActionKind = "replace" | "add" | "remove";
export interface SlotAction {
  slot: Slot;
  action: SlotActionKind;
}
export interface RevisionPolicy {
  scope: RevisionScope;
  /** Slots that may change. For minimal_change and explore this is all six. */
  editableSlots: Slot[];
  slotActions: SlotAction[];
}

export type RevisionRejection = "unchanged" | "changed_preserved_slot" | "action_not_done";

const CORE_SLOTS: Slot[] = ["top", "bottom", "onePiece"];
export const isCoreSlot = (slot: Slot): boolean => CORE_SLOTS.includes(slot);

/**
 * Checks one already-valid proposed look against the outfit it revises.
 * Returns null when the revision obeys the policy, otherwise the reason it must be dropped.
 */
export function checkRevision(
  proposed: Record<Slot, string | null>,
  current: Record<Slot, string | null>,
  policy: RevisionPolicy,
): RevisionRejection | null {
  if (SLOTS.every((s) => proposed[s] === current[s])) return "unchanged";
  for (const s of SLOTS) {
    if (!policy.editableSlots.includes(s) && proposed[s] !== current[s]) return "changed_preserved_slot";
  }
  for (const { slot, action } of policy.slotActions) {
    const before = current[slot];
    const after = proposed[slot];
    if (action === "replace" && (after === null || after === before)) return "action_not_done";
    if (action === "add" && after === null) return "action_not_done";
    if (action === "remove" && after !== null) return "action_not_done";
  }
  return null;
}
