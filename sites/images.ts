import { Image } from "imagescript";
import { ART_H, CARD_H, CARD_W, footerLayers } from "../server/lib/cardLayout.ts";
import type { ModelItem } from "../server/workflows/intake.ts";
import { ApiProblem } from "./problem.ts";

const BG = 0xf2f0edff;

export function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 16_384) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 16_384));
  }
  return btoa(binary);
}

export function bytes64(encoded: string) {
  return Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
}

export function decodeRaster(bytes: Uint8Array) {
  const header = String.fromCharCode(...bytes.subarray(0, 12));
  const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  const png = header.startsWith("\x89PNG\r\n\x1a\n");
  const webp = header.startsWith("RIFF") && header.endsWith("WEBP");
  if (!jpeg && !png && !webp) throw new Error("Unsupported image");
  return Image.decode(bytes, { maxPixels: 4_194_304 });
}

function fit(image: Image, width: number, height: number, maxScale = Infinity) {
  const scale = Math.min(width / image.width, height / image.height, maxScale);
  return image.resize(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)));
}

export async function jpegUrl(image: Image, quality: number) {
  return "data:image/jpeg;base64," + base64(await image.encodeJPEG({ quality }));
}

export async function normalize(source: Uint8Array, maxEdge: number) {
  const image = fit(await decodeRaster(source), maxEdge, maxEdge, 1);
  return new Image(image.width, image.height).fill(0xffffffff).composite(image);
}

export async function boundedEditReference(bytes: Uint8Array<ArrayBuffer>, type: string) {
  const image = await decodeRaster(bytes).catch(() => {
    throw new ApiProblem(415, "unreadable_image", "That photo could not be read.");
  });
  if (type === "image/jpeg" && bytes[0] === 255 && bytes[1] === 216 && Math.max(image.width, image.height) <= 1280)
    return new Blob([bytes], { type });
  const bounded = fit(image, 1280, 1280, 1);
  return new Blob([new Uint8Array(await bounded.encodeJPEG({ quality: 90 }))], { type: "image/jpeg" });
}

async function catalogue(item: Image, inset: number, maxScale = Infinity) {
  const width = 768, height = 1024;
  fit(item, Math.round(width * (1 - 2 * inset)), Math.round(height * (1 - 2 * inset)), maxScale);
  const master = new Image(width, height).fill(BG).composite(item, {
    x: Math.round((width - item.width) / 2), y: Math.round((height - item.height) / 2),
  });
  const image = await jpegUrl(master, 84);
  return { image, thumb: await jpegUrl(master.resize(384, 512), 82) };
}

export async function cropItem(source: Image, item: ModelItem) {
  let [y0, x0, y1, x1] = item.box2d;
  // Thin handles sometimes extend past the detector's box. Keep surrounding source
  // pixels before fitting the crop into the catalogue frame.
  if (item.category === "bags") {
    const marginX = (x1 - x0) * 0.08;
    const marginY = (y1 - y0) * 0.14;
    x0 = Math.max(0, x0 - marginX);
    y0 = Math.max(0, y0 - marginY);
    x1 = Math.min(1000, x1 + marginX);
    y1 = Math.min(1000, y1 + marginY);
  }
  const x = Math.floor(x0 * source.width / 1000), y = Math.floor(y0 * source.height / 1000);
  const width = Math.min(source.width - x, Math.max(1, Math.ceil((x1 - x0) * source.width / 1000)));
  const height = Math.min(source.height - y, Math.max(1, Math.ceil((y1 - y0) * source.height / 1000)));
  const crop = source.clone().crop(x, y, width, height);
  if (item.displayRotationDegrees) crop.rotate(item.displayRotationDegrees);
  return catalogue(crop, 0.08, 2);
}

export async function cleanedItem(bytes: Uint8Array) {
  return catalogue(await decodeRaster(bytes), 0);
}

export function cardPreview(art: Image) {
  return jpegUrl(fit(art.clone(), 720, 900, 1), 80);
}

export async function finishedCard(art: Image, palette: string[]) {
  art.resize(CARD_W, ART_H);
  // Use medians from the last eight rows to continue the paper colour into the footer.
  const channels = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  const pixels = art.bitmap;
  for (let i = (ART_H - 8) * CARD_W * 4; i < pixels.length; i += 4) {
    for (let c = 0; c < 3; c++) channels[c][pixels[i + c]]++;
  }
  const colour = channels.map(histogram => {
    let total = 0;
    return histogram.findIndex(n => (total += n) > CARD_W * 4);
  });
  const fill = ((colour[0] << 24) | (colour[1] << 16) | (colour[2] << 8) | 255) >>> 0;
  const page = new Image(CARD_W, CARD_H).fill(fill).composite(art);
  for (const layer of footerLayers(palette)) {
    page.composite(await Image.renderSVG(layer.svg), { x: layer.left, y: layer.top });
  }
  return jpegUrl(page, 88);
}
