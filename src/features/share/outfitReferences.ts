import { SLOTS, type Look } from "../../../shared/contracts.ts";
import { swatchHex } from "../../../shared/garmentPixels.ts";
import type { ClosetItem } from "../../db/db";
import type { CardRequest } from "../../lib/api";
import { getCutout } from "../../lib/cutout";
import { blobToJpeg } from "../../lib/image";

/** The individual catalogue photos and measured swatches used by the hackathon card. */
export async function outfitReferences(look: Look, rows: ClosetItem[]): Promise<CardRequest> {
  const items: CardRequest["items"] = [];
  const palette: string[] = [];
  for (const item of rows) {
    const { colour } = await getCutout(item);
    const hex = swatchHex(colour);
    if (/^#[0-9A-F]{6}$/.test(hex)) palette.push(hex);
    items.push({
      id: item.id,
      name: item.name.slice(0, 120),
      category: item.category,
      visual: {
        primaryColor: item.visual.primaryColor,
        colorName: item.visual.colorName ?? null,
        pattern: item.visual.pattern,
        silhouette: item.visual.silhouette ?? null,
      },
      image: await blobToJpeg(item.image),
    });
  }
  return {
    look: {
      title: look.title.slice(0, 80),
      mood: look.mood?.slice(0, 120),
      rationale: look.rationale?.slice(0, 600),
      slots: Object.fromEntries(SLOTS.map(slot => [slot, look.slots[slot] ?? null])),
    },
    items, palette,
  };
}
