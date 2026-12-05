import { test } from "node:test";
import assert from "node:assert/strict";
import type { Category } from "../../shared/contracts.ts";
import { validateLooks, type LookConstraints } from "./looks.ts";

const wardrobe = new Map<string, Category>([
  ["top1", "tops"],
  ["top2", "tops"],
  ["bot1", "bottoms"],
  ["bot2", "bottoms"],
  ["dress1", "dresses"],
  ["layer1", "layers"],
  ["shoes1", "shoes"],
  ["bag1", "bags"],
]);

const base = (over: Partial<LookConstraints> = {}): LookConstraints => ({
  wardrobe,
  lockedItemIds: [],
  excludedItemIds: [],
  excludedCategories: [],
  ...over,
});

const look = (slots: Record<string, string | null>, extra: Record<string, unknown> = {}) => ({
  outfitType: "separates",
  title: "Test look",
  slots: { top: null, bottom: null, onePiece: null, layer: null, shoes: null, bag: null, ...slots },
  heroItemId: null,
  mood: "Calm",
  styleTags: ["minimalist"],
  rationale: "Because.",
  contextConsiderations: { weather: null, occasion: null, preferences: null },
  ...extra,
});

test("valid separates look accepted", () => {
  const r = validateLooks([look({ top: "top1", bottom: "bot1", shoes: "shoes1" }, { heroItemId: "top1" })], base());
  assert.equal(r.looks.length, 1);
  assert.equal(r.rejected.length, 0);
  assert.equal(r.looks[0].outfitType, "separates");
  assert.equal(r.looks[0].heroItemId, "top1");
});

test("valid one-piece look accepted and outfitType derived from slots", () => {
  const r = validateLooks([look({ onePiece: "dress1", layer: "layer1", bag: "bag1" })], base());
  assert.equal(r.looks.length, 1);
  assert.equal(r.looks[0].outfitType, "one_piece");
});

test("invalid ID rejected", () => {
  const r = validateLooks([look({ top: "top_999", bottom: "bot1" })], base());
  assert.equal(r.looks.length, 0);
  assert.equal(r.rejected[0].reason, "unknown_id");
});

test("wrong-category slot rejected", () => {
  const r = validateLooks([look({ top: "bot2", bottom: "bot1" })], base());
  assert.equal(r.looks.length, 0);
  assert.equal(r.rejected[0].reason, "wrong_category");
});

test("dress + top hybrid rejected", () => {
  const r = validateLooks([look({ onePiece: "dress1", top: "top1" })], base());
  assert.equal(r.looks.length, 0);
  assert.equal(r.rejected[0].reason, "bad_grammar");
});

test("top without bottom rejected", () => {
  const r = validateLooks([look({ top: "top1", shoes: "shoes1" })], base());
  assert.equal(r.rejected[0].reason, "bad_grammar");
});

test("missing locked item rejected", () => {
  const r = validateLooks(
    [look({ top: "top1", bottom: "bot2" }), look({ top: "top2", bottom: "bot1" })],
    base({ lockedItemIds: ["bot1"] }),
  );
  assert.equal(r.looks.length, 1);
  assert.equal(r.looks[0].slots.bottom, "bot1");
  assert.deepEqual(r.rejected, [{ index: 0, reason: "missing_locked" }]);
});

test("excluded category rejected", () => {
  const r = validateLooks(
    [look({ top: "top1", bottom: "bot1", bag: "bag1" }), look({ top: "top1", bottom: "bot1" })],
    base({ excludedCategories: ["bags"] }),
  );
  assert.equal(r.looks.length, 1);
  assert.equal(r.rejected[0].reason, "excluded_category");
});

test("excluded item rejected", () => {
  const r = validateLooks([look({ top: "top1", bottom: "bot1" })], base({ excludedItemIds: ["top1"] }));
  assert.equal(r.rejected[0].reason, "excluded_item");
});

test("duplicate looks collapsed", () => {
  const r = validateLooks(
    [
      look({ top: "top1", bottom: "bot1", shoes: "shoes1" }),
      look({ top: "top1", bottom: "bot1", shoes: "shoes1" }, { title: "Same again" }),
      look({ top: "top2", bottom: "bot1", shoes: "shoes1" }),
    ],
    base(),
  );
  assert.equal(r.looks.length, 2);
  assert.deepEqual(r.rejected, [{ index: 1, reason: "duplicate_look" }]);
});

test("hero not in look is nulled, look kept", () => {
  const r = validateLooks([look({ top: "top1", bottom: "bot1" }, { heroItemId: "bag1" })], base());
  assert.equal(r.looks.length, 1);
  assert.equal(r.looks[0].heroItemId, null);
});

test("malformed input does not throw", () => {
  const r = validateLooks([null, "x", { slots: "no" }, { slots: { top: 3 } }], base());
  assert.equal(r.looks.length, 0);
  assert.equal(r.rejected.length, 4);
  assert.deepEqual(validateLooks(undefined, base()), { looks: [], rejected: [] });
});

// ---------- Revision rules ----------

import { checkRevision, type RevisionPolicy } from "./looks.ts";
import type { Slot } from "../../shared/contracts.ts";

const ALL: Slot[] = ["top", "bottom", "onePiece", "layer", "shoes", "bag"];
const cur: Record<Slot, string | null> = { top: "top1", bottom: "bot1", onePiece: null, layer: null, shoes: "shoes1", bag: "bag1" };
const targeted = (slot: Slot, action: "replace" | "add" | "remove"): RevisionPolicy => ({
  scope: "targeted",
  editableSlots: [slot],
  slotActions: [{ slot, action }],
});

test("revise: targeted replace accepted when only that slot changes", () => {
  assert.equal(checkRevision({ ...cur, top: "top2" }, cur, targeted("top", "replace")), null);
});

test("revise: targeted replace rejected when the slot is unchanged or emptied", () => {
  assert.equal(checkRevision({ ...cur }, cur, targeted("top", "replace")), "unchanged");
  assert.equal(checkRevision({ ...cur, shoes: null }, cur, targeted("shoes", "replace")), "action_not_done");
});

test("revise: targeted edit rejected when another slot also changes", () => {
  assert.equal(checkRevision({ ...cur, top: "top2", bag: null }, cur, targeted("top", "replace")), "changed_preserved_slot");
  assert.equal(checkRevision({ ...cur, top: "top2", layer: "layer1" }, cur, targeted("top", "replace")), "changed_preserved_slot");
});

test("revise: add and remove actions", () => {
  assert.equal(checkRevision({ ...cur, layer: "layer1" }, cur, targeted("layer", "add")), null);
  assert.equal(checkRevision({ ...cur, bag: null }, cur, targeted("bag", "remove")), null);
  assert.equal(checkRevision({ ...cur, bag: "bag1", layer: null }, cur, targeted("bag", "remove")), "unchanged");
});

test("revise: explore must differ from the current outfit", () => {
  const explore: RevisionPolicy = { scope: "explore", editableSlots: ALL, slotActions: [] };
  assert.equal(checkRevision({ ...cur }, cur, explore), "unchanged");
  assert.equal(checkRevision({ ...cur, top: "top2", bottom: "bot2" }, cur, explore), null);
});

test("revise: broad scope still honours an explicit slot action", () => {
  const p: RevisionPolicy = { scope: "minimal_change", editableSlots: ALL, slotActions: [{ slot: "shoes", action: "replace" }] };
  assert.equal(checkRevision({ ...cur, top: "top2" }, cur, p), "action_not_done");
});
