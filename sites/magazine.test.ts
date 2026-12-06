import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { SLOTS } from "../shared/contracts.ts";
import { cardParts, type CardRequest } from "../server/workflows/editorial.ts";

const sample = new URL("../public/sample-wardrobe/", import.meta.url);
const p10 = readFileSync(new URL("../server/prompts/p10.md", import.meta.url), "utf8");
const { items } = JSON.parse(readFileSync(new URL("manifest.json", sample), "utf8"));
const ids = { top: "sample_top_01", layer: "sample_layer_02", bottom: "sample_bottom_02", shoes: "sample_shoes_02", bag: "sample_bag_02", onePiece: null };
const selected = SLOTS.flatMap(slot => {
  const id = ids[slot];
  if (!id) return [];
  const item = items.find((row: { id: string }) => row.id === id);
  const data = readFileSync(new URL(id + ".jpg", sample)).toString("base64");
  return [{ id, name: item.name, category: item.category, image: "data:image/jpeg;base64," + data }];
});
const outfit: CardRequest = {
  look: { title: "Mustard Contrast", slots: ids },
  items: selected,
  brief: { creativeDirection: "Let the charcoal frame the mustard.", annotations: [{ itemId: ids.layer, text: "charcoal frame" }], publicOccasionLabel: null },
  palette: ["#C5A037"], count: 1,
};

test("uses the original Tokyo card directions and every individual photo in outfit order", () => {
  const parts = cardParts(outfit, p10, "Layer the pieces where their edges meet.")!;
  const prompt = parts[0].text!;
  assert.ok(prompt.startsWith(p10 + "\n\nFinal outfit brief:\n"));
  assert.match(prompt, /write the outfit title by hand/);
  const brief = JSON.parse(prompt.split("\n\nFinal outfit brief:\n")[1].split("\n\nOverrides")[0]);
  assert.equal(brief.compositionPreference, "Layer the pieces where their edges meet.");
  assert.equal(brief.annotations[0].garment, "Charcoal grey tailored blazer");
  assert.deepEqual(brief.palette, []); // The application prints the measured swatches in its footer.
  assert.equal(parts.length, 1 + 2 * selected.length);
  for (const [i, item] of selected.entries()) {
    assert.ok(parts[2 * i + 1].text!.endsWith(item.name));
    assert.equal(parts[2 * i + 2].inlineData!.data, item.image.split(",")[1]);
  }
});

test("the demo uses its original brief and missing closet photos cannot become invented items", () => {
  assert.doesNotMatch(cardParts(outfit, p10)![0].text!, /compositionPreference/);
  assert.equal(cardParts({ ...outfit, items: selected.slice(1) }, p10), null);
  assert.equal(cardParts({ ...outfit, items: selected.map(i => ({ ...i, image: undefined })) }, p10), null);
});
