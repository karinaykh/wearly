import { Image } from "imagescript";
import { measureGarment } from "../shared/garmentPixels.ts";
import { decodeRaster } from "./images.ts";

// Each saturated editing colour identifies one real photo on the image model's paste-up.
// The model decides where every window goes. Only the finished composite is returned.
const windowInks = [
  { name: "magenta #FF00FF", bits: 5 },
  { name: "green #00FF00", bits: 2 },
  { name: "cyan #00FFFF", bits: 3 },
  { name: "red #FF0000", bits: 4 },
  { name: "blue #0000FF", bits: 1 },
  { name: "yellow #FFFF00", bits: 6 },
];

export async function prepareMagazinePhoto(bytes: Uint8Array, index: number) {
  const image = await decodeRaster(bytes);
  if (image.width >= 8 && image.height >= 8) {
    const { x, y, width, height, bg, colour } = measureGarment(image.bitmap, image.width, image.height);
    const backdrop = bg.match(/\d+/g)!.map(Number);
    const garment = colour.match(/\d+/g)!.map(Number);
    const contrast = garment.reduce((sum, value, i) => sum + Math.abs(value - backdrop[i]), 0);
    // Pale fabric can be indistinguishable from the source backdrop. Retain its entire photo.
    // For distinct garments trim only the outer margins; nothing is cut out of the photograph.
    if (contrast > 110) image.crop(x, y, width, height);
  }
  return { image, ink: windowInks[index] };
}

type Photo = Awaited<ReturnType<typeof prepareMagazinePhoto>>;
type Window = { x: number; y: number; width: number; height: number };

function span(counts: Uint32Array): [number, number] {
  const threshold = Math.max(3, counts.reduce((peak, n) => Math.max(peak, n), 0) * 0.4);
  const start = counts.findIndex((n) => n >= threshold);
  let end = counts.length - 1;
  while (end >= 0 && counts[end] < threshold) end--;
  return [start, end];
}

function locateWindows(art: Image, photos: Photo[]): Window[] {
  const profiles = photos.map(() => ({
    cols: new Uint32Array(art.width),
    rows: new Uint32Array(art.height),
    area: 0,
  }));
  const match = new Int8Array(8).fill(-1);
  photos.forEach(({ ink }, i) => {
    match[ink.bits] = i;
  });
  const data = art.bitmap;
  for (let y = 0; y < art.height; y++) {
    for (let x = 0; x < art.width; x++) {
      const i = (y * art.width + x) * 4;
      const r = data[i],
        g = data[i + 1],
        b = data[i + 2];
      const high = Math.max(r, g, b),
        low = Math.min(r, g, b);
      if (high - low < 120 || high < 165) continue;
      const mid = (high + low) / 2;
      const index = match[(r > mid ? 4 : 0) | (g > mid ? 2 : 0) | (b > mid ? 1 : 0)];
      if (index < 0) continue;
      const profile = profiles[index];
      profile.cols[x]++;
      profile.rows[y]++;
      profile.area++;
    }
  }
  return profiles.map(({ cols, rows, area }) => {
    const [x, right] = span(cols);
    const [y, bottom] = span(rows);
    if (x < 0 || y < 0) throw new Error("A photo window is missing");
    const width = right - x + 1,
      height = bottom - y + 1;
    const coverage = area / (width * height);
    if (
      width < art.width * 0.055 ||
      height < art.height * 0.045 ||
      area < art.width * art.height * 0.008 ||
      coverage < 0.82 ||
      coverage > 1.06
    ) {
      throw new Error("Photo window missing or unclear");
    }
    // A second block or a printed colour key must never survive outside the pasted photo.
    const bleed = Math.max(2, Math.ceil(art.width * 0.002));
    const outside = (counts: Uint32Array, lo: number, hi: number) =>
      counts.reduce((sum, n, i) => sum + (i < lo - bleed || i > hi + bleed ? n : 0), 0);
    if (outside(cols, x, right) + outside(rows, y, bottom) > Math.max(12, area * 0.003)) {
      throw new Error("Repeated photo window");
    }
    return { x, y, width, height };
  });
}

function paperAround(art: Image, box: Window) {
  const samples: number[][] = [[], [], []];
  function sample(x: number, y: number) {
    if (x < 0 || x >= art.width || y < 0 || y >= art.height) return;
    const i = (y * art.width + x) * 4;
    const r = art.bitmap[i],
      g = art.bitmap[i + 1],
      b = art.bitmap[i + 2];
    if (Math.min(r, g, b) < 174 || Math.max(r, g, b) - Math.min(r, g, b) > 45) return;
    samples[0].push(r);
    samples[1].push(g);
    samples[2].push(b);
  }
  const margin = Math.max(3, Math.round(art.width * 0.004));
  for (let x = box.x; x < box.x + box.width; x += 4) {
    sample(x, box.y - margin);
    sample(x, box.y + box.height + margin);
  }
  for (let y = box.y; y < box.y + box.height; y += 4) {
    sample(box.x - margin, y);
    sample(box.x + box.width + margin, y);
  }
  const [r, g, b] = samples.map((values, i) => {
    values.sort((a, b) => a - b);
    return values[Math.floor(values.length / 2)] ?? [242, 240, 237][i];
  });
  return ((r << 24) | (g << 16) | (b << 8) | 255) >>> 0;
}

export function placeMagazinePhotos(art: Image, photos: Photo[]) {
  const boxes = locateWindows(art, photos);
  const bleed = Math.max(2, Math.ceil(art.width * 0.002));
  const papers = boxes.map((box) => paperAround(art, box));
  for (const [i, box] of boxes.entries()) {
    if (
      boxes.slice(0, i).some((other) => {
        const w = Math.min(box.x + box.width, other.x + other.width) - Math.max(box.x, other.x);
        const h = Math.min(box.y + box.height, other.y + other.height) - Math.max(box.y, other.y);
        return w > bleed && h > bleed;
      })
    )
      throw new Error("Overlapping photo windows");
    const x = Math.max(0, box.x - bleed),
      y = Math.max(0, box.y - bleed);
    const width = Math.min(art.width, box.x + box.width + bleed) - x;
    const height = Math.min(art.height, box.y + box.height + bleed) - y;
    art.composite(new Image(width, height).fill(papers[i]), { x, y });
  }
  for (const [i, { image }] of photos.entries()) {
    const box = boxes[i];
    const scale = Math.min(box.width / image.width, box.height / image.height);
    const photo = image
      .clone()
      .resize(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)));
    art.composite(photo, {
      x: box.x + Math.round((box.width - photo.width) / 2),
      y: box.y + Math.round((box.height - photo.height) / 2),
    });
  }
  return art;
}
