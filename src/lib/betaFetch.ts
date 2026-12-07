import Dexie, { type Table } from "dexie";

// Separate from the closet so “Start over” clears garments without renewing today's allowance.
const browserStore = new Dexie("wearly-beta-browser");
browserStore.version(1).stores({ identity: "key" });
const identity: Table<{ key: string; id: string }, string> = browserStore.table("identity");
let pending: Promise<string> | undefined;

function browserId() {
  pending ??= browserStore.transaction("rw", identity, async () => {
    const previous = await identity.get("browser");
    if (previous) return previous.id;
    const id = crypto.randomUUID();
    await identity.add({ key: "browser", id });
    return id;
  }).catch(error => {
    pending = undefined;
    throw error;
  });
  return pending;
}

export async function betaFetch(path: string, options: RequestInit) {
  if (import.meta.env.MODE !== "sites") return fetch(path, options);
  const headers = new Headers(options.headers);
  headers.set("X-Wearly-Browser", await browserId());
  return fetch(path, { ...options, headers });
}
