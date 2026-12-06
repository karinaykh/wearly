import Dexie, { type Table, type Transaction } from "dexie";
import type { ClosetOperation, ClosetRecord, RecordKind } from "../../shared/closetSync.ts";
import type { Category, DetectedItem, Look } from "../../shared/contracts.ts";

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
  /** Wider uploaded frame retained for bag handle recovery when available. */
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

export interface MagazinePage { key: string; image: Blob; revision?: number }
export type RowKey = [RecordKind, string];
export type Values = Record<string, unknown>;
export type Change = { seq?: number } & (
  | { action: "create" | "edit"; kind: RecordKind; id: string; values: Values; previousPhotos?: Record<string, Blob> }
  | { action: "delete"; kind: RecordKind; id: string }
  | { action: "reset" }
);
export type Flight =
  | { id: string; mode: "import"; records: ClosetRecord[]; next: number }
  | { id: string; mode: "write"; base: number; operations: ClosetOperation[]; through: number };
export interface SyncState {
  key: "closet";
  account: string;
  revision: number;
  resetRevision: number;
  migration?: { id: string; keys: RowKey[]; next: number };
  flight?: Flight;
  /** Changes when a reset invalidates an open screen or an in-progress image generation. */
  generation: number;
}
const tableNames = { item: "items", look: "looks", page: "magazinePages" } as const;

export class WearlyDB extends Dexie {
  items!: Table<ClosetItem, string>;
  looks!: Table<SavedLook, string>;
  magazinePages!: Table<MagazinePage, string>;
  state!: Table<SyncState, string>;
  changes!: Table<Change, number>;
  mirrors!: Table<ClosetRecord, RowKey>;
  private edits = new WeakSet<Transaction>();

  constructor(name = "wearly") {
    super(name);
    this.version(1).stores({ items: "id, category, origin, createdAt", looks: "id, savedAt" });
    this.version(2).stores({ magazinePages: "key" });
    this.version(3).stores({ state: "key", changes: "++seq", mirrors: "[kind+id]" });
    for (const kind of Object.keys(tableNames) as RecordKind[]) {
      const table = this.rows(kind);
      table.hook("creating", (id, values, tx) => {
        this.journal({ action: "create", kind, id, values }, tx);
      });
      table.hook("updating", (mods, id, old, tx) => {
        if (!this.edits.has(tx)) return;
        const values: Values = {};
        const previousPhotos: Record<string, Blob> = {};
        for (const [path, next] of Object.entries(mods)) {
          const before = Dexie.getByKeyPath(old, path);
          // Dexie also reports cloned arrays and blobs as changed. Compare their contents
          // so a rename cannot overwrite a newer photo or styling list from another device.
          if (Array.isArray(next) && JSON.stringify(before) === JSON.stringify(next)) continue;
          if (next instanceof Blob && before instanceof Blob) previousPhotos[path] = before;
          values[path] = next;
        }
        if (Object.keys(values).length) this.journal({ action: "edit", kind, id, values, previousPhotos }, tx);
      });
      table.hook("deleting", (id, old, tx) => {
        if (old) this.journal({ action: "delete", kind, id }, tx);
      });
    }
  }

  rows(kind: RecordKind): Table<Values, string> { return this.table(tableNames[kind]); }

  private journal(change: Change, tx: Transaction) {
    if (!this.edits.has(tx)) return;
    void this.changes.add(change).catch(() => tx.abort());
    if (change.action !== "reset") void this.mirrors.delete([change.kind, change.id]).catch(() => tx.abort());
  }

  /** The visible write and its retryable sync intent either both commit or both roll back. */
  edit<T>(fn: () => Promise<T>): Promise<T> {
    return this.transaction("rw", this.tables, async tx => {
      if (await this.state.get("closet")) this.edits.add(tx);
      return fn();
    });
  }

  async reset() {
    await this.transaction("rw", this.tables, async () => {
      const state = await this.state.get("closet");
      await Promise.all([this.items.clear(), this.looks.clear(), this.magazinePages.clear(), this.mirrors.clear(), this.changes.clear()]);
      if (state) {
        await this.state.update("closet", { migration: undefined, flight: undefined, generation: state.generation + 1 });
        await this.changes.add({ action: "reset" });
      }
    });
  }
}

/** Existing call sites use the database selected for the verified Site account at startup. */
export const originalDatabase = new WearlyDB();
export let db = originalDatabase;
export const useDatabase = (database: WearlyDB) => { db = database; };

/** Claim this origin's v17 database once. Other sign-ins receive independent caches. */
export async function accountDatabase(account: string, original = originalDatabase) {
  async function claim(database: WearlyDB) {
    return database.transaction("rw", database.tables, async () => {
      const state = await database.state.get("closet");
      if (state) return state.account === account;
      const keys: RowKey[] = [];
      for (const kind of Object.keys(tableNames) as RecordKind[]) {
        for (const id of await database.rows(kind).toCollection().primaryKeys()) keys.push([kind, id]);
      }
      await database.state.add({ key: "closet", account, revision: -1, resetRevision: 0, generation: 0,
        ...(keys.length && { migration: { id: crypto.randomUUID(), keys, next: 0 } }) });
      return true;
    });
  }
  if (await claim(original)) return original;
  const isolated = new WearlyDB(`${original.name}-account-${account}`);
  await claim(isolated);
  return isolated;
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
