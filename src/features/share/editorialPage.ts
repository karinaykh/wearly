import { SLOTS, type Look } from "../../../shared/contracts.ts";
import { db, dataUrlToBlob, type ClosetItem } from "../../db/db";
import { ApiFailure, editorialCard } from "../../lib/api";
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

async function draw(look: Look, items: ClosetItem[], signal?: AbortSignal, requestId?: string) {
  const refs = await outfitReferences(look, items);
  return dataUrlToBlob(await editorialCard(refs, signal, requestId));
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
    // Check the cache and claim one request ID atomically, including on browsers without Web Locks.
    const claim = await db.transaction("rw", db.magazinePages, db.editorialRequests, async () => {
      const latest = await db.magazinePages.get(key);
      if (latest && (!redraw || !saved || latest.revision !== saved.revision)) return { image: latest.image };
      const revision = (latest?.revision ?? 0) + 1;
      const request = await db.editorialRequests.get(key);
      if (request?.revision === revision) return request;
      const id = crypto.randomUUID();
      await db.editorialRequests.put({ key, id, revision });
      return { key, id, revision };
    });
    if ("image" in claim) return claim.image;
    const { id, revision } = claim;
    let image: Blob;
    try {
      image = await draw(look, items, undefined, id);
    } catch (error) {
      if (error instanceof ApiFailure && error.code === "image_already_made") {
        const cached = await db.magazinePages.get(key);
        if (cached && (cached.revision ?? 0) >= revision) return cached.image;
        await db.editorialRequests.where("key").equals(key).filter(row => row.id === id).delete();
        throw new PageNotice("The previous image finished but did not reach this browser. Tap Editorial to make another.");
      }
      if (error instanceof ApiFailure && (error.limitMessage || error.code === "image_in_progress")) {
        throw new PageNotice(error.message);
      }
      throw error;
    }
    await db.transaction("rw", db.magazinePages, db.editorialRequests, async () => {
      await db.magazinePages.put({ key, image, revision });
      await db.editorialRequests.delete(key);
    });
    return image;
  }

  // An accepted image request can finish and be reopened even if the user goes Back.
  const job = navigator.locks ? navigator.locks.request("wearly-magazine:" + key, generate) : generate();
  const result = job.finally(() => pending.delete(key));
  pending.set(key, result);
  return result;
}
