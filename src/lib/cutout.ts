import { measureGarment } from "../../shared/garmentPixels.ts";
import type { ClosetItem } from "../db/db";

/** A garment image trimmed to its actual content, plus one representative colour. */
export interface Cutout {
  url: string;
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  colour: string;
  /** The image's own backdrop colour, so the tile behind it can match and no second rectangle shows. */
  bg: string;
}

const cache = new Map<string, Promise<Cutout>>();

function keyOf(item: ClosetItem) {
  return `${item.id}:${item.photoRevision ?? 0}:${item.image.size}`;
}

/**
 * Catalogue images sit on a padded 3:4 canvas. For outfit boards we want the piece itself, so find the
 * area that differs from the background and trim to it. Nothing is redrawn; it is a crop of the same pixels.
 */
export function getCutout(item: ClosetItem): Promise<Cutout> {
  const key = keyOf(item);
  let hit = cache.get(key);
  if (!hit) {
    hit = build(item.image);
    cache.set(key, hit);
  }
  return hit;
}

async function build(blob: Blob): Promise<Cutout> {
  const bmp = await createImageBitmap(blob);
  const W = bmp.width;
  const H = bmp.height;
  const full = document.createElement("canvas");
  full.width = W;
  full.height = H;
  const ctx = full.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  const { data } = ctx.getImageData(0, 0, W, H);

  const { x, y, width, height, colour, bg } = measureGarment(data, W, H);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d")!.drawImage(full, x, y, width, height, 0, 0, width, height);
  const out: Blob = await new Promise((res, rej) =>
    canvas.toBlob((bl) => (bl ? res(bl) : rej(new Error("crop failed"))), "image/jpeg", 0.9),
  );
  return { url: URL.createObjectURL(out), canvas, width, height, colour, bg };
}
