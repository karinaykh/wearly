import { useEffect, useState, type ReactNode } from "react";
import { SLOTS, type Slot } from "../../shared/contracts.ts";
import type { ClosetItem } from "../db/db";
import { getCutout, type Cutout } from "../lib/cutout";

export type Slots = Record<Slot, string | null>;
type Region = [x: number, y: number, w: number, h: number];

/** Category-aware layouts (DESIGN §8.2). Regions are fractions of the board. */
export function layoutFor(slots: Slots): Partial<Record<Slot, Region>> {
  const has = (s: Slot) => Boolean(slots[s]);
  if (has("onePiece")) {
    if (!has("layer") && !has("bag") && !has("shoes")) return { onePiece: [0.18, 0.03, 0.64, 0.94] };
    return {
      onePiece: [0.03, 0.03, 0.58, 0.94],
      layer: [0.64, 0.03, 0.33, 0.33],
      bag: [0.64, 0.39, 0.33, 0.27],
      shoes: [0.64, 0.69, 0.33, 0.24],
    };
  }
  if (has("layer")) {
    return {
      layer: [0.03, 0.03, 0.5, 0.49],
      top: [0.56, 0.03, 0.41, 0.35],
      bottom: [0.03, 0.55, 0.5, 0.42],
      bag: [0.56, 0.41, 0.41, 0.28],
      shoes: [0.56, 0.72, 0.41, 0.25],
    };
  }
  if (!has("bag") && !has("shoes")) {
    return { top: [0.2, 0.03, 0.6, 0.45], bottom: [0.2, 0.51, 0.6, 0.46] };
  }
  return {
    top: [0.03, 0.03, 0.55, 0.45],
    bottom: [0.03, 0.51, 0.55, 0.46],
    bag: [0.61, 0.1, 0.36, 0.34],
    shoes: [0.61, 0.55, 0.36, 0.3],
  };
}

export function useCutouts(items: (ClosetItem | undefined)[]): Map<string, Cutout> {
  const [map, setMap] = useState<Map<string, Cutout>>(new Map());
  const sig = items.map((i) => (i ? `${i.id}:${i.photoRevision ?? 0}:${i.image.size}` : "")).join("|");
  useEffect(() => {
    let live = true;
    Promise.all(items.filter(Boolean).map(async (i) => [i!.id, await getCutout(i!)] as const)).then((pairs) => {
      if (live) setMap(new Map(pairs));
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  return map;
}

/**
 * The shared outfit renderer: real garment images placed by role. Used for look options, the editor,
 * Lookbook previews and (via the same layout) the Style Card. Never draws a piece that isn't in the closet.
 */
export function Board({
  slots,
  byId,
  controls,
  animate = true,
  hang,
}: {
  slots: Slots;
  byId: Map<string, ClosetItem>;
  controls?: (slot: Slot, item: ClosetItem) => ReactNode;
  animate?: boolean;
  /** Pieces that are up for change sway as if on a hanger while the stylist works. */
  hang?: (id: string) => boolean;
}) {
  const layout = layoutFor(slots);
  const present = SLOTS.filter((s) => slots[s] && layout[s] && byId.get(slots[s]!));
  const cutouts = useCutouts(present.map((s) => byId.get(slots[s]!)));

  return (
    <div className="board">
      {present.map((s, i) => {
        const item = byId.get(slots[s]!)!;
        const [x, y, w, h] = layout[s]!;
        const cut = cutouts.get(item.id);
        return (
          <div
            key={`${s}:${item.id}`}
            className={`piece${animate ? " placed" : ""}${hang?.(item.id) ? " hang" : ""}`}
            style={{
              left: `${x * 100}%`,
              top: `${y * 100}%`,
              width: `${w * 100}%`,
              height: `${h * 100}%`,
              background: cut?.bg,
              ["--i" as string]: i,
            }}
          >
            {cut && <img src={cut.url} alt={item.name} />}
            {controls && <div className="piece-ctl">{controls(s, item)}</div>}
          </div>
        );
      })}
    </div>
  );
}

/** 3–5 dots in the outfit's own colours (never the brand pastels). */
export function Swatches({ slots, byId }: { slots: Slots; byId: Map<string, ClosetItem> }) {
  const items = SLOTS.map((s) => (slots[s] ? byId.get(slots[s]!) : undefined)).filter(Boolean) as ClosetItem[];
  const cutouts = useCutouts(items);
  return (
    <div className="swatches" aria-hidden="true">
      {items.map((i) => {
        const c = cutouts.get(i.id);
        return c ? <i key={i.id} style={{ background: c.colour }} /> : null;
      })}
    </div>
  );
}
