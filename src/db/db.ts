import Dexie, { type Table, type Transaction } from "dexie";
import { SLOTS, type Category, type DetectedItem, type Look } from "../../shared/contracts.ts";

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

export const SAMPLE_CLOSET = "sample-wardrobe";

async function correctSampleTrousers(tx: Transaction) {
  const items = tx.table<ClosetItem, string>("items");
  const item = await items.get("sample_bottom_02");
  if (item?.origin !== "sample") return;
  if (item.styling.description === "Pleated wide-leg trousers in a dark brown tone with a smooth drape.") {
    await items.update(item.id, { "styling.description": "Full-length dark brown trousers with a wide leg and a soft drape." });
  }
  if (item.name !== "Dark brown pleated wide-leg trousers") return;
  const name = "Dark brown wide-leg trousers";
  await items.update(item.id, { name });

  // Names are part of Editorial cache keys. Carry saved artwork and any pending request across the rename.
  const previousPhoto = `[${JSON.stringify(item.id)},${JSON.stringify(item.name)},`;
  const renamedPhoto = `[${JSON.stringify(item.id)},${JSON.stringify(name)},`;
  for (const store of ["magazinePages", "editorialRequests"]) {
    const table = tx.table(store);
    for (const key of await table.toCollection().primaryKeys()) {
      if (typeof key !== "string" || !key.includes(previousPhoto)) continue;
      const nextKey = key.replaceAll(previousPhoto, renamedPhoto);
      if (!await table.where(":id").equals(nextKey).count()) {
        await table.add({ ...await table.get(key), key: nextKey });
      }
      await table.delete(key);
    }
  }
}

class WearlyDB extends Dexie {
  items!: Table<ClosetItem, string>;
  looks!: Table<SavedLook, string>;
  magazinePages!: Table<{ key: string; image: Blob; revision?: number }, string>;
  editorialRequests!: Table<{ key: string; id: string; revision: number }, string>;
  sampleImports!: Table<{ id: string; version: number }, string>;

  constructor() {
    super("wearly");
    this.version(1).stores({
      items: "id, category, origin, createdAt",
      looks: "id, savedAt",
    });
    this.version(2).stores({ magazinePages: "key" });
    this.version(3).stores({ editorialRequests: "key" });
    this.version(4).stores({ sampleImports: "id" }).upgrade(async tx => {
      // Recognize a completed import from an older Beta, even if its pieces were later removed.
      const version = Number(localStorage.getItem("wearly.sampleVersion")) || 0;
      if (version || await tx.table("items").where("origin").equals("sample").count()) {
        await tx.table("sampleImports").add({ id: SAMPLE_CLOSET, version });
      }
      await correctSampleTrousers(tx);
    });
  }
}

export const db = new WearlyDB();

/** A finished Editorial belongs to this styling and these exact garment photos. */
export function magazineKey(look: Look, items: ClosetItem[]) {
  const byId = new Map(items.map(item => [item.id, item]));
  const photos = SLOTS.map(slot => {
    const id = look.slots[slot];
    const item = id ? byId.get(id) : undefined;
    return item ? [item.id, item.name, item.photoRevision ?? 0, item.image.size] : id ?? null;
  });
  return JSON.stringify([look.title, look.mood, look.rationale, photos]);
}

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
