import type { WardrobeSnapshotItem } from "../../shared/contracts.ts";
import type { ClosetItem } from "../db/db";

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result as string);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(blob);
  });
}

/** What the stylist is allowed to choose from: the closet's records, with small images for the first few. */
export function snapshot(items: ClosetItem[], withImages = 24): Promise<WardrobeSnapshotItem[]> {
  return Promise.all(
    items.slice(0, 60).map(async (i, n) => ({
      id: i.id,
      name: i.name,
      category: i.category,
      subcategory: i.subcategory,
      visual: i.visual,
      styling: i.styling,
      climate: i.climate,
      thumb: n < withImages ? await blobToDataUrl(i.thumb) : undefined,
    })),
  );
}
