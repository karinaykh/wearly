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
}

/**
 * Copy the labelled sample closet into this browser. Each visitor gets their own copy.
 * Returns how many pieces were added (0 if the sample is already there), or throws if it can't be loaded.
 */
export async function loadSampleCloset(): Promise<number> {
  if ((await db.items.where("origin").equals("sample").count()) > 0) return 0;
  const res = await fetch("/sample-wardrobe/manifest.json");
  if (!res.ok) throw new Error("sample closet unavailable");
  const { items } = (await res.json()) as { items: SampleEntry[] };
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
      origin: "sample" as const,
      representation: "enhanced" as const,
      partial: false,
      createdAt: now - 1000 - i,
    })),
  );
  await db.items.bulkPut(rows);
  return rows.length;
}
