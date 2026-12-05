import sharp, { type OverlayOptions } from "sharp";
import { ART_H, CARD_H, CARD_W, edgePixels, footerLayers } from "./cardLayout.ts";
export { CARD_W, CARD_H, ART_H } from "./cardLayout.ts";

/** Median colour of the art's bottom rows, so the footer continues the page without a seam. */
async function pageColour(art: Buffer): Promise<{ r: number; g: number; b: number }> {
  const { data } = await sharp(art)
    .extract({ left: 0, top: ART_H - 8, width: CARD_W, height: 8 })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const ch: number[][] = [[], [], []];
  for (let i = 0; i < data.length; i += 3) for (let c = 0; c < 3; c++) ch[c].push(data[i + c]);
  const med = (a: number[]) => a.sort((x, y) => x - y)[a.length >> 1];
  return { r: med(ch[0]), g: med(ch[1]), b: med(ch[2]) };
}

/**
 * Turns the model's artwork into the finished, shareable card: the art on top and a footer band
 * holding the outfit's colour swatches (left) and the wearly. logo with its hanger (right).
 * Everything in the footer is drawn by code, so colours and logo are exact and nothing covers the art.
 */
export async function finishCard(artwork: Buffer, palette: string[]): Promise<Buffer> {
  const art = await sharp(artwork)
    .resize(CARD_W, ART_H, { fit: "fill" })
    .flatten({ background: "#FAF9F6" })
    .toBuffer();
  const bg = await pageColour(art);
  const layers: OverlayOptions[] = [
    { input: art, left: 0, top: 0 },
    ...footerLayers(palette).map(({svg, left, top}) => ({input: Buffer.from(svg), left, top})),
  ];
  return sharp({ create: { width: CARD_W, height: CARD_H, channels: 3, background: bg } })
    .composite(layers)
    .jpeg({ quality: 88 })
    .toBuffer();
}

/**
 * True when something other than blank page touches an edge of the artwork, which is how a garment
 * that runs off the page shows up. Small marks (a pen stroke, a paint dab) are ignored.
 */
export async function touchesEdge(artwork: Buffer): Promise<boolean> {
  const W = 540;
  const H = 675;
  const { data } = await sharp(artwork).resize(W, H, { fit: "fill" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return edgePixels(data, W, H, 3);
}
