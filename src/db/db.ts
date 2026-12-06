import Dexie, { type Table } from "dexie";
import type { Category, DetectedItem, Look } from "../../shared/contracts.ts";

/** A confirmed, owned wardrobe piece. IDs are assigned by the app, never by a model. */
export interface ClosetItem {
  id: string;
  name: string;
  category: Category;
  subcategory: string;
  visual: DetectedItem["visual"];
  styling: DetectedItem["styling"];
  climate: DetectedItem["climate"];
  image: Blob; // 768x1024 catalogue master
  thumb: Blob; // 384x512
  /** The reviewed photo crop, kept when the display image is an AI clean-up. */
  original?: Blob;
  /** Wider uploaded frame kept locally for bag handle recovery when available. */
  sourcePhoto?: Blob;
  /** Changes whenever the visible catalogue photograph changes. */
  photoRevision?: number;
  /** "sample" pieces are the labelled demo closet; "user" pieces were imported in this browser. */
  origin: "user" | "sample";
  /** How the display image was made. A crop keeps its original background. */
  representation: "crop" | "enhanced" | "repaired";
  partial: boolean;
  createdAt: number;
}

export interface SavedLook extends Look {
  id: string;
  occasion: string | null;
  savedAt: number;
}

class WearlyDB extends Dexie {
  items!: Table<ClosetItem, string>;
  looks!: Table<SavedLook, string>;
  magazinePages!: Table<{ key: string; image: Blob; revision?: number }, string>;
  editorialRequests!: Table<{ key: string; id: string; revision: number }, string>;

  constructor() {
    super("wearly");
    this.version(1).stores({
      items: "id, category, origin, createdAt",
      looks: "id, savedAt",
    });
    this.version(2).stores({ magazinePages: "key" });
    this.version(3).stores({ editorialRequests: "key" });
  }
}

export const db = new WearlyDB();

const PREFIX: Record<Category, string> = {
  tops: "top",
  bottoms: "bottom",
  dresses: "dress",
  layers: "layer",
  shoes: "shoes",
  bags: "bag",
  accessories: "acc",
  other: "item",
  unknown: "item",
};

export function newItemId(category: Category): string {
  return `${PREFIX[category]}_${crypto.randomUUID().slice(0, 8)}`;
}

export async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  return (await fetch(dataUrl)).blob();
}
