import sharp, { type OverlayOptions } from "sharp";
// The hanger glyph is the app's own logo geometry; importing it keeps the card and the UI identical.
import { HANGER_OUTLINE, HANGER_VIEWBOX } from "../../src/components/hangerPath.ts";
// Lettering as outlines (Cormorant Garamond Medium), so no font is needed at run time.
import { RLY_ADVANCE, RLY_PATH, WE_ADVANCE, WE_PATH, WORDMARK_UNITS_PER_EM } from "./wordmarkPaths.ts";

export const CARD_W = 1080;
export const ART_H = 1350;
const FOOTER_H = 150;
export const CARD_H = ART_H + FOOTER_H;
const MARGIN = 72;
const INK = "#302b26";
const EM = 58; // wordmark size in px

/** The wearly. logo as one SVG: "we" + hanger + "rly." on a shared baseline, like the UI's Wordmark. */
function logoSvg(): { svg: Buffer; width: number; height: number } {
  const k = EM / WORDMARK_UNITS_PER_EM;
  const [, , vbW] = HANGER_VIEWBOX.split(" ").map(Number);
  const hangerW = (vbW / 100) * EM;
  const padL = 0.008 * EM;
  const padR = 0.012 * EM;
  const weW = WE_ADVANCE * k;
  const width = Math.ceil(weW + padL + hangerW + padR + RLY_ADVANCE * k);
  const height = Math.ceil(EM * 1.2);
  const baseline = Math.round(EM * 0.86);
  const hangerX = weW + padL;
  const rlyX = hangerX + hangerW + padR;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" fill="${INK}">` +
    `<path transform="translate(0 ${baseline}) scale(${k})" d="${WE_PATH}"/>` +
    // hanger units are 1/100 em with the baseline at y=0; the UI nudges it down 0.02em
    `<path transform="translate(${hangerX} ${baseline + 0.02 * EM}) scale(${EM / 100})" d="${HANGER_OUTLINE}"/>` +
    `<path transform="translate(${rlyX} ${baseline}) scale(${k})" d="${RLY_PATH}"/>` +
    `</svg>`;
  return { svg: Buffer.from(svg), width, height };
}
const LOGO = logoSvg();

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
  const midY = ART_H + Math.round(FOOTER_H / 2) - 8;
  const layers: OverlayOptions[] = [{ input: art, left: 0, top: 0 }];

  // Swatches: plain circles in the supplied order, with a hairline so pale colours still read.
  const D = 46;
  const GAP = 14;
  const colours = palette.filter((c) => /^#[0-9a-fA-F]{6}$/.test(c)).slice(0, 6);
  if (colours.length > 0) {
    const w = colours.length * D + (colours.length - 1) * GAP + 2;
    const circles = colours
      .map((c, i) => `<circle cx="${1 + D / 2 + i * (D + GAP)}" cy="${1 + D / 2}" r="${D / 2}" fill="${c}" stroke="rgba(48,43,38,0.14)" stroke-width="1"/>`)
      .join("");
    layers.push({
      input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${D + 2}">${circles}</svg>`),
      left: MARGIN,
      top: midY - Math.round(D / 2),
    });
  }

  layers.push({
    input: LOGO.svg,
    left: CARD_W - MARGIN - LOGO.width,
    top: midY - Math.round(EM * 0.86) + Math.round(EM * 0.22),
  });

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
  const px = (x: number, y: number) => {
    const i = (y * W + x) * 3;
    return [data[i], data[i + 1], data[i + 2]];
  };
  // Page colour: median of the four corners' neighbourhoods would fail if a garment sits in a corner,
  // so take the median over the whole border ring instead.
  const INSET = 3;
  const ring: number[][] = [];
  for (let x = INSET; x < W - INSET; x++) ring.push(px(x, INSET), px(x, H - 1 - INSET));
  for (let y = INSET; y < H - INSET; y++) ring.push(px(INSET, y), px(W - 1 - INSET, y));
  const med = (c: number) => ring.map((p) => p[c]).sort((a, b) => a - b)[ring.length >> 1];
  const page = [med(0), med(1), med(2)];
  const off = (p: number[]) => Math.abs(p[0] - page[0]) + Math.abs(p[1] - page[1]) + Math.abs(p[2] - page[2]) > 90;
  // Longest run of non-page pixels along each side, as a share of that side.
  const longest = (n: number, at: (i: number) => number[]) => {
    let best = 0;
    let run = 0;
    for (let i = 0; i < n; i++) {
      run = off(at(i)) ? run + 1 : 0;
      if (run > best) best = run;
    }
    return best / n;
  };
  const LIMIT = 0.04;
  return (
    longest(W, (x) => px(x, INSET)) > LIMIT ||
    longest(W, (x) => px(x, H - 1 - INSET)) > LIMIT ||
    longest(H, (y) => px(INSET, y)) > LIMIT ||
    longest(H, (y) => px(W - 1 - INSET, y)) > LIMIT
  );
}
