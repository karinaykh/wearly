import assert from "node:assert/strict";
import test from "node:test";
import type { CardItem, CardRequest } from "../../lib/api.ts";
import { closetNotes } from "./closetNotes.ts";

function look(items: CardItem[], slots: CardRequest["look"]["slots"], heroItemId?: string): CardRequest {
  return { items, look: { title: "Test outfit", slots, heroItemId } };
}

test("confirmed closet details give a generic item name a texture note", () => {
  const knit = {
    id: "a",
    name: "My jumper",
    category: "tops",
    image: "photo",
    visual: { colorName: "pale blue", details: { texture: "ribbed" } },
  };
  assert.deepEqual(closetNotes(look([knit], { top: "a" })), [
    { itemId: "a", text: "pale blue ribbing", texture: { fallbackText: "pale blue top" } },
  ]);
});

test("a plain hero keeps its recorded colour, while other plain items need no margin marks", () => {
  const top = {
    id: "a",
    name: "Tee",
    category: "tops",
    subcategory: "tee",
    image: "photo",
    visual: { colorName: "black and white", pattern: "solid" },
  };
  const bag = { id: "b", name: "My bag", category: "bags", image: "photo" };
  assert.deepEqual(closetNotes(look([bag, top], { top: "a", bag: "b" }, "missing")), [
    { itemId: "a", text: "black and white tee" },
  ]);
});

test("each note describes a different feature and follows the selected photos after a swap", () => {
  const top = {
    id: "a",
    name: "Pleated top",
    category: "tops",
    image: "photo",
    visual: { colorName: "mustard yellow" },
  };
  const trousers = { id: "b", name: "Wide-leg pleated trousers", category: "bottoms", image: "photo" };
  const gone = { id: "c", name: "Floral tee", category: "tops" };
  assert.deepEqual(closetNotes(look([gone, trousers, top], { top: "a", bottom: "b" }, "c")), [
    { itemId: "a", text: "mustard pleats", texture: { fallbackText: "mustard top" } },
    { itemId: "b", text: "wide leg" },
  ]);
});
