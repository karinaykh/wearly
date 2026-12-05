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
  return `${item.id}:${item.image.size}`;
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

  // background = average of the four corners
  const corner = (x: number, y: number) => {
    const i = (y * W + x) * 4;
    return [data[i], data[i + 1], data[i + 2]];
  };
  const cs = [corner(3, 3), corner(W - 4, 3), corner(3, H - 4), corner(W - 4, H - 4)];
  const bg = [0, 1, 2].map((k) => cs.reduce((a, c) => a + c[k], 0) / 4);

  let x0 = W,
    y0 = H,
    x1 = 0,
    y1 = 0;
  let r = 0,
    g = 0,
    b = 0,
    n = 0;
  const step = 2;
  for (let y = 0; y < H; y += step) {
    for (let x = 0; x < W; x += step) {
      const i = (y * W + x) * 4;
      const d = Math.abs(data[i] - bg[0]) + Math.abs(data[i + 1] - bg[1]) + Math.abs(data[i + 2] - bg[2]);
      if (d > 42) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        r += data[i];
        g += data[i + 1];
        b += data[i + 2];
        n++;
      }
    }
  }
  if (n < 50) {
    x0 = 0;
    y0 = 0;
    x1 = W - 1;
    y1 = H - 1;
  }
  const pad = Math.round(W * 0.02);
  x0 = Math.max(0, x0 - pad);
  y0 = Math.max(0, y0 - pad);
  x1 = Math.min(W - 1, x1 + pad);
  y1 = Math.min(H - 1, y1 + pad);
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d")!.drawImage(full, x0, y0, w, h, 0, 0, w, h);
  const out: Blob = await new Promise((res, rej) =>
    canvas.toBlob((bl) => (bl ? res(bl) : rej(new Error("crop failed"))), "image/jpeg", 0.9),
  );
  const colour = n ? `rgb(${Math.round(r / n)}, ${Math.round(g / n)}, ${Math.round(b / n)})` : "rgb(200,200,200)";
  return { url: URL.createObjectURL(out), canvas, width: w, height: h, colour, bg: `rgb(${bg.map(Math.round).join(", ")})` };
}
