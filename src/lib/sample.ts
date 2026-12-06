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
  /** Raised when a published photo is replaced, so closets holding the old one can take the new one. */
  revision?: number;
}

type Manifest = { version?: number; items: SampleEntry[] };
const SEEN = "wearly.sampleVersion";

/** A sample piece this closet lacks, or holds with an older photo than the published one. */
function pending(all: SampleEntry[], have: Map<string, ClosetItem>) {
  const added = all.filter((s) => !have.has(s.id));
  const updated = all.filter((s) => have.has(s.id) && (s.revision ?? 0) > (have.get(s.id)!.photoRevision ?? 0));
  return { added, updated };
}

async function sampleRows() {
  const rows = await db.items.where("origin").equals("sample").toArray();
  return new Map(rows.map((r) => [r.id, r]));
}

/** How many sample pieces are new or changed since this browser last took the sample. */
export async function newSamplePieces(): Promise<number> {
  try {
    const res = await fetch("/sample-wardrobe/manifest.json");
    if (!res.ok) return 0;
    const { version = 1, items } = (await res.json()) as Manifest;
    if (Number(localStorage.getItem(SEEN) ?? 0) >= version) return 0;
    const { added, updated } = pending(items, await sampleRows());
    return added.length + updated.length;
  } catch {
    return 0;
  }
}

/**
 * Copy the labelled sample closet into this browser. Each visitor gets their own copy.
 * A closet that already holds an older sample gains the new pieces and the corrected photos; nothing else changes.
 * Returns how many pieces were added and how many photos were replaced, or throws if it can't be loaded.
 */
export async function loadSampleCloset(): Promise<{ added: number; updated: number }> {
  const res = await fetch("/sample-wardrobe/manifest.json");
  if (!res.ok) throw new Error("sample closet unavailable");
  const { version = 1, items: all } = (await res.json()) as Manifest;
  const { added, updated } = pending(all, await sampleRows());
  const photos = async (s: SampleEntry) => ({
    image: await (await fetch(s.image)).blob(),
    thumb: await (await fetch(s.thumb)).blob(),
    original: s.original ? await (await fetch(s.original)).blob() : undefined,
    photoRevision: s.revision,
  });
  const now = Date.now();
  const rows: ClosetItem[] = await Promise.all(
    added.map(async (s, i) => ({
      id: s.id,
      name: s.name,
      category: s.category,
      subcategory: s.subcategory,
      visual: s.visual,
      styling: s.styling,
      climate: s.climate,
      ...(await photos(s)),
      origin: "sample" as const,
      representation: "enhanced" as const,
      partial: false,
      createdAt: now - 1000 - i,
    })),
  );
  await db.items.bulkPut(rows);
  for (const s of updated) await db.items.update(s.id, await photos(s));
  localStorage.setItem(SEEN, String(version));
  return { added: rows.length, updated: updated.length };
}
