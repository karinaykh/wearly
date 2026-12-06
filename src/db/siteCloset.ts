import { liveQuery } from "dexie";
import { accountDatabase, originalDatabase, useDatabase } from "./db.ts";
import { ClosetAPI, ClosetSync, SyncError } from "./closetSync.ts";

let prefix = "";
export function preference(key: string) { return prefix + key; }

export interface ClosetView { hasCloset: boolean; generation: number }
const keys = ["wearly.entered", "wearly.onboarded", "wearly.sampleVersion", "wearly.city"];

/** Authorize before reading any cached garment or photo, including after an account change. */
export async function openSiteCloset(show: (view: ClosetView) => void, status: (message: string) => void) {
  const request = window.fetch.bind(window);
  const first = await new ClosetAPI(request).snapshot();
  if (!first) throw new Error("Missing closet identity");
  const selected = await accountDatabase(first.account);
  useDatabase(selected);
  prefix = `wearly.account.${first.account}.`;
  if (selected === originalDatabase) {
    for (const key of keys) {
      const legacy = localStorage.getItem(key);
      if (legacy !== null) {
        if (localStorage.getItem(preference(key)) === null) localStorage.setItem(preference(key), legacy);
        localStorage.removeItem(key);
      }
    }
  }
  const sync = new ClosetSync(selected, new ClosetAPI(request, first.account));
  const hasLocal = async () => Boolean(await selected.items.count() || await selected.looks.count() || await selected.magazinePages.count());
  let displayed = false;
  let generation = (await selected.state.get("closet"))!.generation;
  let warned = false;
  let timer: ReturnType<typeof setTimeout>;
  let active = false;
  let wakeAgain = false;
  let backoff = 1000;
  let snapshot: typeof first | undefined = first;
  let disposed = false;

  // Original devices can keep using their closet while its photos upload. On an empty device,
  // wait for the first download so a returning owner opens directly into the populated Closet.
  const local = await hasLocal();
  if ((await selected.state.get("closet"))!.resetRevision >= first.resetRevision && (local || !first.records.length)) {
    show({ hasCloset: local, generation });
    displayed = true;
  }

  function schedule(delay = 0) {
    if (disposed) return;
    clearTimeout(timer);
    timer = setTimeout(() => { void tick(); }, delay);
  }
  async function tick() {
    if (active) { wakeAgain = true; return; }
    active = true;
    let delay = 15_000;
    try {
      const observed = snapshot;
      snapshot = undefined;
      const run = () => sync.run(observed);
      if (navigator.locks) await navigator.locks.request(`wearly-sync:${first!.account}`, run);
      else await run();
      backoff = 1000;
      warned = false;
      if (!disposed) {
        const state = (await selected.state.get("closet"))!;
        if (state.generation !== generation) clearOnboarding();
        generation = state.generation;
        show({ hasCloset: await hasLocal(), generation });
        displayed = true;
      }
    } catch (error) {
      if (error instanceof SyncError && (error.status === 401 || error.status === 403)) {
        disposed = true;
        location.reload();
        return;
      }
      if (!displayed) status("Your closet will open when it can connect.");
      else if (!warned && (await selected.changes.count() || (await selected.state.get("closet"))?.migration)) {
        window.dispatchEvent(new CustomEvent("wearly-sync-notice", { detail: "Saved on this device. Sync will retry." }));
        warned = true;
      }
      delay = backoff = Math.min(60_000, backoff * 2);
      wakeAgain = false;
    } finally {
      active = false;
      schedule(wakeAgain ? 0 : delay);
      wakeAgain = false;
    }
  }
  const wake = () => schedule();
  window.addEventListener("online", wake);
  window.addEventListener("focus", wake);
  window.addEventListener("pageshow", event => { if (event.persisted) location.reload(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) wake(); });
  // Each write, including writes in another tab, wakes the upload queue immediately.
  liveQuery(() => selected.changes.orderBy("seq").lastKey()).subscribe({ next: wake });
  // A confirmed reset closes stale sheets on every tab of this device, even before a network reply.
  liveQuery(() => selected.state.get("closet").then(state => state?.generation)).subscribe({ next: async value => {
    if (value === undefined || value === generation || disposed) return;
    clearOnboarding();
    generation = value;
    if (displayed) show({ hasCloset: await hasLocal(), generation });
  } });
  schedule();
}

export function clearOnboarding() {
  for (const key of keys.slice(0, 3)) localStorage.removeItem(preference(key));
}
