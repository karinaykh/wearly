import { useSyncExternalStore } from "react";

/** Closet pieces whose clean catalogue image is still being made, so every screen can say so. In memory only. */
let ids: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
const set = (next: Set<string>) => {
  ids = next;
  listeners.forEach((l) => l());
};

export const markTidying = (id: string) => set(new Set(ids).add(id));
export function doneTidying(id: string) {
  const next = new Set(ids);
  next.delete(id);
  set(next);
}
export function useTidying(): ReadonlySet<string> {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => ids,
  );
}
