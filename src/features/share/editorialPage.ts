import { SLOTS, type Look } from "../../../shared/contracts.ts";
import { db, dataUrlToBlob, type ClosetItem } from "../../db/db";
import { editorialCard } from "../../lib/api";
import { outfitReferences } from "./outfitReferences";

/** A failure the person can act on; its message is written for them. Anything else gets one plain line. */
export class PageNotice extends Error {}

const demoPages = new Map<string, Blob>();
const pending = new Map<string, Promise<Blob>>();

function magazineKey(look: Look, items: ClosetItem[]) {
  const byId = new Map(items.map(item => [item.id, item]));
  const photos = SLOTS.map(slot => {
    const id = look.slots[slot];
    const item = id ? byId.get(id) : undefined;
    return item ? [item.id, item.name, item.photoRevision ?? 0, item.image.size] : id ?? null;
  });
  return JSON.stringify([look.title, look.mood, look.rationale, photos]);
}

async function draw(look: Look, items: ClosetItem[], signal?: AbortSignal) {
  const refs = await outfitReferences(look, items);
  return dataUrlToBlob(await editorialCard(refs, signal));
}

/** The Editorial already made for this look, if there is one. Never starts a generation. */
export async function savedEditorial(look: Look): Promise<Blob | null> {
  const ids = SLOTS.map(slot => look.slots[slot]).filter((id): id is string => !!id);
  const rows = await db.items.bulkGet(ids);
  const items = rows.filter((row): row is ClosetItem => !!row);
  if (items.length !== ids.length) return null;
  if (import.meta.env.MODE !== "sites") {
    return demoPages.get(SLOTS.map(slot => look.slots[slot] ?? "").join("|") + look.title) ?? null;
  }
  return (await db.magazinePages.get(magazineKey(look, items)))?.image ?? null;
}

export async function editorialPage(look: Look, redraw: boolean, signal: AbortSignal, onDrawing: () => void) {
  const ids = SLOTS.map(slot => look.slots[slot]).filter((id): id is string => !!id);
  const rows = await db.items.bulkGet(ids);
  const items = rows.filter((row): row is ClosetItem => !!row);
  signal.throwIfAborted();
  if (items.length !== ids.length) throw new PageNotice("One piece was removed. Swap it, then try again.");

  if (import.meta.env.MODE !== "sites") {
    const key = SLOTS.map(slot => look.slots[slot] ?? "").join("|") + look.title;
    const saved = demoPages.get(key);
    if (saved && !redraw) return saved;
    onDrawing();
    const image = await draw(look, items, signal);
    demoPages.set(key, image);
    return image;
  }

  const key = magazineKey(look, items);
  const saved = await db.magazinePages.get(key);
  signal.throwIfAborted();
  const inFlight = pending.get(key);
  if (!inFlight && saved && !redraw) return saved.image;
  onDrawing();
  if (inFlight) return inFlight;

  async function generate() {
    // Another tab may have finished this same request while we waited for the lock.
    const latest = await db.magazinePages.get(key);
    if (latest && (!redraw || !saved || latest.revision !== saved.revision)) return latest.image;
    const generation = (await db.state.get("closet"))?.generation;
    const image = await draw(look, items);
    await db.edit(async () => {
      if ((await db.state.get("closet"))?.generation === generation)
        await db.magazinePages.put({ key, image, revision: (latest?.revision ?? 0) + 1 });
    });
    return image;
  }

  // An accepted image request can finish and be reopened even if the user goes Back.
  const job = navigator.locks ? navigator.locks.request("wearly-magazine:" + key, generate) : generate();
  const result = job.finally(() => pending.delete(key));
  pending.set(key, result);
  return result;
}
