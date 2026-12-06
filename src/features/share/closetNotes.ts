import type { CardItem, CardRequest } from "../../lib/api";

export interface CardNote {
  itemId: string;
  text: string;
  texture?: { fallbackText: string };
}

// These phrases describe things recorded on a closet item. A plain or unnamed
// piece can share the page without a caption.
const textures: [RegExp, string][] = [
  [/\bpleat(?:s|ed|ing)?\b/i, "pleats"],
  [/\brib(?:s|bed|bing)?\b/i, "ribbing"],
  [/\bcable knit\b/i, "cable knit"],
  [/\bcrinkl(?:e|es|ed)\b/i, "crinkle"],
  [/\bquilt(?:ed|ing)?\b/i, "quilting"],
  [/\bcorduroy\b/i, "corduroy"],
  [/\btweed\b/i, "tweed"],
  [/\b(?:striped?|stripes|pinstripes?|pinstriped)\b/i, "stripes"],
  [/\b(?:check(?:s|ed)?|plaid|gingham)\b/i, "checks"],
  [/\b(?:florals?|floral print)\b/i, "florals"],
  [/\bpebbled\b/i, "pebbled grain"],
];

const kindByCategory: Record<string, string> = {
  tops: "top",
  bottoms: "bottoms",
  layers: "layer",
  dresses: "dress",
  bags: "bag",
  shoes: "shoes",
};

const shapes: [RegExp, string][] = [
  [/\bslouch(?:y)?\b/i, "slouch"],
  [/\bstrapp?y\b|\b(?:multi|cross) strap\b/i, "straps"],
  [/\blace up\b/i, "laces"],
  [/\btailor(?:ed|ing)\b/i, "tailoring"],
  [/\bwide leg\b/i, "wide leg"],
  [/\bdrape(?:d)?\b/i, "drape"],
  [/\bgather(?:ed|ing)\b/i, "gathers"],
];

// Keep the distinctive colour in names such as “dark chocolate brown”.
// An ordinary “dark brown” or “pale blue” retains its shade.
function inkColour(item: CardItem) {
  const clean = (value?: string | null) => value?.trim().toLowerCase().replace(/_/g, " ") ?? "";
  const colours = [clean(item.visual?.colorName), clean(item.visual?.primaryColor)];
  const name = colours.find((value) => value && value !== "unknown") ?? "";
  const namedShade =
    /^(?:(?:dark|light|pale|deep) )?(mustard|charcoal|chocolate|olive|sage|navy|rust|oatmeal|cobalt|burgundy|forest|lavender|blush) (?:yellow|brown|gr[ae]y|green|blue|beige|pink|red|purple)$/;
  return name.match(namedShade)?.[1] ?? name;
}

export function closetNotes({ look, items }: CardRequest): CardNote[] {
  const slots = look.slots;
  const priority = new Set([
    look.heroItemId,
    slots.onePiece,
    slots.top,
    slots.layer,
    slots.bag,
    slots.shoes,
    slots.bottom,
  ]);
  const selected = new Set(Object.values(slots));
  const described = new Set<string>();
  const notes: CardNote[] = [];
  for (const id of priority) {
    if (!id || !selected.has(id)) continue;
    const item = items.find((row) => row.id === id && !!row.image);
    if (!item) continue;
    const details = item.visual?.details;
    const description = [
      item.name,
      item.subcategory,
      item.visual?.pattern,
      item.visual?.silhouette,
      details?.texture,
      details?.cut,
      details?.strapType,
      details?.closure,
    ]
      .join(" ")
      .replace(/[-_]/g, " ");
    const texture = textures.find(([pattern]) => pattern.test(description))?.[1];
    const shape = shapes.find(([pattern]) => pattern.test(description))?.[1];
    const feature = [texture, shape].find((value) => value && !described.has(value));
    const hero = notes.length === 0;
    if (!feature && !hero) continue;
    const kind = [item.subcategory, kindByCategory[item.category], item.category]
      .find((value) => value?.trim() && value !== "unknown")
      ?.replace(/_/g, " ");
    const colour = inkColour(item);
    const label = (detail?: string) => [colour, detail || kind].filter(Boolean).join(" ") || item.name;
    const note: CardNote = { itemId: id, text: label(feature) };
    if (!note.text.trim()) continue;
    if (hero && texture && feature === texture) note.texture = { fallbackText: label(shape) };
    if (feature) described.add(feature);
    notes.push(note);
    if (notes.length === 4) break;
  }
  return notes;
}
