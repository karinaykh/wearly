import { db, magazineKey, SAMPLE_CLOSET, type ClosetItem, type SavedLook } from "../db/db";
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
interface SampleLook {
  look: Omit<SavedLook, "savedAt">;
  editorial: string;
}
type Manifest = { version?: number; retired?: Record<string, string>; items: SampleEntry[]; lookbookExample?: SampleLook };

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
    if (((await db.sampleImports.get(SAMPLE_CLOSET))?.version ?? 0) >= version) return 0;
    const { added, updated, withdrawn } = pending(items, await sampleRows(), retired);
    return added.length + updated.length + withdrawn.length;
  } catch {
    return 0;
  }
}

async function samplePhoto(path: string) {
  const res = await fetch(path);
  if (!res.ok) throw new Error("Sample photo unavailable");
  const photo = await res.blob();
  if (!photo.size || photo.type.startsWith("text/")) throw new Error("Invalid sample photo");
  return photo;
}

async function saveSampleLook({ look }: SampleLook, image: Blob, savedAt: number) {
  const ids = Object.values(look.slots).filter((id): id is string => id !== null);
  const pieces = (await db.items.bulkGet(ids)).filter((row): row is ClosetItem => row !== undefined);
  if (pieces.length !== ids.length) throw new Error("Missing sample outfit piece");
  await db.looks.add({ ...look, savedAt });
  await db.magazinePages.add({ key: magazineKey(look, pieces), image, revision: 1 });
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
  const { version = 1, retired = {}, items: all, lookbookExample } = (await res.json()) as Manifest;
  const previous = await db.sampleImports.get(SAMPLE_CLOSET);
  const example = !previous && import.meta.env.MODE === "sites" ? lookbookExample : undefined;
  const missing = pending(all, await sampleRows(), retired);
  const requested = [...missing.added, ...missing.updated];
  // Fetch first. A failed download leaves both the closet and the first-import receipt untouched.
  const [downloads, editorial] = await Promise.all([
    Promise.all(requested.map(async s => {
      const [image, thumb, original] = await Promise.all([
        samplePhoto(s.image), samplePhoto(s.thumb), s.original ? samplePhoto(s.original) : undefined,
      ]);
      return [s.id, { image, thumb, original, photoRevision: s.revision }] as const;
    })),
    example ? samplePhoto(example.editorial) : undefined,
  ]);
  const photos = new Map(downloads);
  return db.transaction("rw", [db.items, db.looks, db.magazinePages, db.sampleImports], async () => {
    // Another tab can finish the import or edit its look while these photos are downloading.
    const { added, updated, withdrawn } = pending(requested, await sampleRows(), retired);
    const now = Date.now();
    await db.items.bulkAdd(added.map((s, i) => ({
      id: s.id, name: s.name, category: s.category, subcategory: s.subcategory,
      visual: s.visual, styling: s.styling, climate: s.climate, ...photos.get(s.id)!,
      origin: "sample" as const, representation: "enhanced" as const, partial: false, createdAt: now - 1000 - i,
    })));
    for (const s of updated) await db.items.update(s.id, photos.get(s.id)!);
    if (withdrawn.length) {
      await db.items.bulkDelete(withdrawn);
      await db.looks.toCollection().modify((look) => {
        for (const slot of Object.keys(look.slots) as (keyof typeof look.slots)[]) {
          const id = look.slots[slot];
          if (id && withdrawn.includes(id)) look.slots[slot] = retired[id];
        }
        if (look.heroItemId && withdrawn.includes(look.heroItemId)) look.heroItemId = retired[look.heroItemId];
      });
    }
    const receipt = await db.sampleImports.get(SAMPLE_CLOSET);
    if (!receipt && example && editorial) await saveSampleLook(example, editorial, now);
    await db.sampleImports.put({ id: SAMPLE_CLOSET, version: Math.max(version, receipt?.version ?? 0) });
    return { added: added.length, updated: updated.length + withdrawn.length };
  });
}
