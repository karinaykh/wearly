import { db, type ClosetItem } from "../db/db";
import type { Category, DetectedItem } from "../../shared/contracts.ts";

interface SampleEntry {
  id: string;
  name: string;
  category: Category;
  subcategory: string;
  visual: DetectedItem["visual"];
  styling: DetectedItem["styling"];
  climate: DetectedItem["climate"];
  image: string;
  thumb: string;
  /** The crop from the photo the piece came from, when it is published with the sample. */
  original?: string;
}

const SEEN = "wearly.sampleSeen";

/** How many sample pieces exist that this browser has not been offered yet. */
export async function newSamplePieces(): Promise<number> {
  try {
    const res = await fetch("/sample-wardrobe/manifest.json");
    if (!res.ok) return 0;
    const { items } = (await res.json()) as { items: SampleEntry[] };
    const seen = Number(localStorage.getItem(SEEN) ?? 0);
    if (seen >= items.length) return 0;
    const have = new Set(await db.items.where("origin").equals("sample").primaryKeys());
    return items.filter((s) => !have.has(s.id)).length;
  } catch {
    return 0;
  }
}

/**
 * Copy the labelled sample closet into this browser. Each visitor gets their own copy.
 * Pieces already in the closet are left alone, so a closet with an older sample only gains the new ones.
 * Returns how many pieces were added, or throws if it can't be loaded.
 */
export async function loadSampleCloset(): Promise<number> {
  const res = await fetch("/sample-wardrobe/manifest.json");
  if (!res.ok) throw new Error("sample closet unavailable");
  const { items: all } = (await res.json()) as { items: SampleEntry[] };
  const have = new Set(await db.items.where("origin").equals("sample").primaryKeys());
  const items = all.filter((s) => !have.has(s.id));
  const now = Date.now();
  const rows: ClosetItem[] = await Promise.all(
    items.map(async (s, i) => ({
      id: s.id,
      name: s.name,
      category: s.category,
      subcategory: s.subcategory,
      visual: s.visual,
      styling: s.styling,
      climate: s.climate,
      image: await (await fetch(s.image)).blob(),
      thumb: await (await fetch(s.thumb)).blob(),
      original: s.original ? await (await fetch(s.original)).blob() : undefined,
      origin: "sample" as const,
      representation: "enhanced" as const,
      partial: false,
      createdAt: now - 1000 - i,
    })),
  );
  await db.items.bulkPut(rows);
  localStorage.setItem(SEEN, String(all.length));
  return rows.length;
}
