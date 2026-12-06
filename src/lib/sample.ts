import { preference } from "../db/siteCloset";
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

/** `retired` lists sample pieces that were withdrawn, each with the piece that stands in for it in saved looks. */
type Manifest = { version?: number; retired?: Record<string, string>; items: SampleEntry[] };
const SEEN = "wearly.sampleVersion";

/** A sample piece this closet lacks, or holds with an older photo than the published one. */
function pending(all: SampleEntry[], have: Map<string, ClosetItem>, retired: Record<string, string> = {}) {
  const added = all.filter((s) => !have.has(s.id));
  const updated = all.filter((s) => have.has(s.id) && (s.revision ?? 0) > (have.get(s.id)!.photoRevision ?? 0));
  const withdrawn = Object.keys(retired).filter((id) => have.has(id));
  return { added, updated, withdrawn };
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
    const { version = 1, retired, items } = (await res.json()) as Manifest;
    if (Number(localStorage.getItem(preference(SEEN)) ?? 0) >= version) return 0;
    const { added, updated, withdrawn } = pending(items, await sampleRows(), retired);
    return added.length + updated.length + withdrawn.length;
  } catch {
    return 0;
  }
}

/**
 * Copy the labelled sample closet into this browser. Each visitor gets their own copy.
 * A closet that already holds an older sample gains the new pieces and the corrected photos, and loses any
 * withdrawn sample piece, with saved looks moved to its stand-in. The person's own pieces are never touched.
 * Returns how many pieces were added and how many photos were replaced, or throws if it can't be loaded.
 */
export async function loadSampleCloset(): Promise<{ added: number; updated: number }> {
  const res = await fetch("/sample-wardrobe/manifest.json");
  if (!res.ok) throw new Error("sample closet unavailable");
  const { version = 1, retired = {}, items: all } = (await res.json()) as Manifest;
  const { added, updated, withdrawn } = pending(all, await sampleRows(), retired);
  // A piece's three pictures are fetched together, and so are the pieces: one at a time was ten times slower.
  const blob = async (url: string) => (await fetch(url)).blob();
  const photos = async (s: SampleEntry) => {
    const [image, thumb, original] = await Promise.all([blob(s.image), blob(s.thumb), s.original ? blob(s.original) : undefined]);
    return { image, thumb, original, photoRevision: s.revision };
  };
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
  await db.edit(() => db.items.bulkPut(rows));
  const fresh = await Promise.all(updated.map(async (s) => [s.id, await photos(s)] as const));
  await db.edit(async () => {
    for (const [id, change] of fresh) await db.items.update(id, change);
  });
  if (withdrawn.length) {
    await db.edit(async () => {
      await db.items.bulkDelete(withdrawn);
      await db.looks.toCollection().modify((look) => {
        for (const slot of Object.keys(look.slots) as (keyof typeof look.slots)[]) {
          const id = look.slots[slot];
          if (id && withdrawn.includes(id)) look.slots[slot] = retired[id];
        }
        if (look.heroItemId && withdrawn.includes(look.heroItemId)) look.heroItemId = retired[look.heroItemId];
      });
    });
  }
  localStorage.setItem(preference(SEEN), String(version));
  return { added: rows.length, updated: updated.length + withdrawn.length };
}
