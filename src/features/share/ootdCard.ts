import { type Look, type Slot } from "../../../shared/contracts.ts";
import { db, type ClosetItem } from "../../db/db";
import { getCutout, type Cutout } from "../../lib/cutout";
import { HANGER_OUTLINE } from "../../components/hangerPath";

const W = 1080;
const H = 1350;
const INK = "#302B26";
const SECONDARY = "#7A736B";
const PAGE = "#F7F4EE";
const PRINT = "#FCFBF8";
const TAPES = ["#E9B9C5", "#D2DEA9", "#D6DFF1"];

/** One photo print on the page: its box, its tilt, and how its strip of tape sits. */
type Place = { x: number; y: number; w: number; h: number; tilt: number; tape: number; tall?: boolean };

/**
 * Five pieces have one composed page: four prints around a taller one in the middle. The slot marked tall
 * takes the trousers or the dress; the rest are filled in order: layer, top, then shoes and bag.
 */
const FIVE: Place[] = [
  { x: 70, y: 262, w: 420, h: 470, tilt: -3, tape: -6 },
  { x: 560, y: 238, w: 380, h: 420, tilt: 2.5, tape: 5 },
  { x: 400, y: 560, w: 330, h: 520, tilt: 1.5, tape: -3, tall: true },
  { x: 92, y: 780, w: 320, h: 330, tilt: 3, tape: 7 },
  { x: 730, y: 700, w: 280, h: 400, tilt: -2.5, tape: -5 },
];

const ORDER: Slot[] = ["layer", "top", "bottom", "onePiece", "shoes", "bag"];
const TALL: Slot[] = ["onePiece", "bottom"];
const rad = (deg: number) => (deg * Math.PI) / 180;

type Piece = { slot: Slot; cut: Cutout };

function five(pieces: Piece[]): Place[] {
  const tall = pieces.find((p) => TALL.includes(p.slot));
  const tallPlace = FIVE.find((p) => p.tall)!;
  const free = FIVE.filter((p) => p !== tallPlace);
  let n = 0;
  return pieces.map((piece) => {
    const place = piece === tall ? tallPlace : free[n++];
    // A short, wide piece gets a shorter print, so shorts or shoes do not float in a tall frame.
    const needed = ((place.w - 32) * piece.cut.height) / piece.cut.width + 36;
    return { ...place, h: Math.max(place.h * 0.62, Math.min(place.h, needed)) };
  });
}

/**
 * One to four pieces are packed into two columns. Each print is as tall as its own piece needs, the pieces
 * are shared between the columns so the two are as even as they can be, and the shorter column is centred
 * against the longer one. So a skirt or a pair of shorts never leaves a hole where trousers would have been.
 */
function pack(pieces: Piece[]): Place[] {
  const TOP = 250;
  const ROOM = 880;
  const OVERLAP = 26;
  const TILTS = [-3, 2.5, 3, -2.5];
  const TAPE = [-6, 5, 7, -5];
  if (pieces.length === 1) {
    const { cut } = pieces[0];
    const aspect = Math.min(1.45, Math.max(0.72, cut.height / cut.width));
    const w = Math.min(640, (ROOM - 36) / aspect + 32);
    const h = (w - 32) * aspect + 36;
    return [{ x: (W - w) / 2, y: TOP + (ROOM - h) / 2, w, h, tilt: -2, tape: -5 }];
  }
  const width = pieces.length === 2 ? 470 : 440;
  const heights = pieces.map(({ cut }) => (width - 32) * Math.min(1.45, Math.max(0.72, cut.height / cut.width)) + 36);
  const column = (side: number[]) => side.reduce((sum, i) => sum + heights[i], 0) - OVERLAP * Math.max(0, side.length - 1);
  // Try every way of sharing the pieces between the columns (the first piece stays on the left).
  let best: { left: number[]; right: number[]; tallest: number } | null = null;
  for (let mask = 0; mask < 1 << (pieces.length - 1); mask++) {
    const left = [0];
    const right: number[] = [];
    for (let i = 1; i < pieces.length; i++) (mask & (1 << (i - 1)) ? left : right).push(i);
    if (!right.length) continue;
    const tallest = Math.max(column(left), column(right));
    if (!best || tallest < best.tallest) best = { left, right, tallest };
  }
  const { left, right, tallest } = best!;
  const k = Math.min(1, ROOM / tallest);
  const w = width * k;
  const places: Place[] = new Array(pieces.length);
  const lay = (side: number[], centre: number, nudge: number) => {
    // two single prints sit a little apart in height, like photos set down one after the other
    const stagger = pieces.length === 2 ? nudge * 50 : 0;
    let y = TOP + (ROOM - column(side) * k) / 2 + stagger;
    side.forEach((i, row) => {
      const h = heights[i] * k;
      places[i] = { x: centre - w / 2 + (row % 2 ? 14 : -14) * nudge, y, w, h, tilt: TILTS[i % 4], tape: TAPE[i % 4] };
      y += h - OVERLAP * k;
    });
  };
  lay(left, 70 + 235, 1);
  lay(right, W - 70 - 235, -1);
  return places;
}

function drawPrint(c: CanvasRenderingContext2D, cut: Cutout, p: Place, tape: string) {
  c.save();
  c.translate(p.x + p.w / 2, p.y + p.h / 2);
  c.rotate(rad(p.tilt));
  c.shadowColor = "rgba(48,43,38,0.16)";
  c.shadowBlur = 26;
  c.shadowOffsetY = 10;
  c.fillStyle = PRINT;
  c.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
  c.shadowColor = "transparent";
  // the photo itself, on its own backdrop so no second rectangle shows
  const ix = -p.w / 2 + 16;
  const iy = -p.h / 2 + 16;
  const iw = p.w - 32;
  const ih = p.h - 36;
  c.fillStyle = cut.bg;
  c.fillRect(ix, iy, iw, ih);
  const scale = Math.min((iw * 0.9) / cut.width, (ih * 0.9) / cut.height);
  const dw = cut.width * scale;
  const dh = cut.height * scale;
  c.drawImage(cut.canvas, ix + (iw - dw) / 2, iy + (ih - dh) / 2, dw, dh);
  // a strip of tape over the top edge
  c.translate(0, -p.h / 2 + 2);
  c.rotate(rad(p.tape));
  c.globalAlpha = 0.82;
  c.fillStyle = tape;
  c.fillRect(-75, -22, 150, 44);
  c.restore();
}

/**
 * The OOTD: a diary page, 1080x1350, made from the look's own garment photos as taped-down prints.
 * Handwriting is set at the pen's lightest weight; anything heavier reads as a marker, not a pen.
 * No image model is involved, so every piece on the page is exactly the piece in the closet.
 */
export async function renderOotd(look: Look): Promise<Blob> {
  await Promise.all([
    document.fonts.load('400 124px "Caveat"'),
    document.fonts.load('500 50px "Cormorant Garamond"'),
  ]);
  const present = ORDER.filter((s) => look.slots[s]);
  const rows = await db.items.bulkGet(present.map((s) => look.slots[s]!));
  const byId = new Map(rows.filter((r): r is ClosetItem => !!r).map((i) => [i.id, i]));

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext("2d")!;
  c.fillStyle = PAGE;
  c.fillRect(0, 0, W, H);
  c.textBaseline = "alphabetic";

  // The day, small, in the top corner
  const day = new Date()
    .toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })
    .replace(",", "")
    .toLowerCase()
    .replace(" ", " · ");
  c.save();
  c.translate(W - 76, 96);
  c.rotate(rad(3));
  c.font = '400 44px "Caveat"';
  c.fillStyle = SECONDARY;
  c.textAlign = "right";
  c.fillText(day, 0, 0);
  c.restore();

  // Title in handwriting over a blush marker stroke; long titles shrink to fit the page
  let size = 124;
  const room = W - 76 - 70 - 230;
  c.font = `400 ${size}px "Caveat"`;
  while (c.measureText(look.title).width > room && size > 68) {
    size -= 4;
    c.font = `400 ${size}px "Caveat"`;
  }
  const tw = Math.min(c.measureText(look.title).width, W - 140);
  c.save();
  c.translate(70, 170);
  c.rotate(rad(-2));
  c.strokeStyle = TAPES[0];
  c.lineWidth = size * 0.3;
  c.lineCap = "round";
  c.beginPath();
  c.moveTo(6, -size * 0.14);
  c.bezierCurveTo(tw * 0.3, -size * 0.25, tw * 0.7, -size * 0.04, tw + 4, -size * 0.18);
  c.stroke();
  c.fillStyle = INK;
  c.fillText(look.title, 0, 0, W - 140);
  c.restore();

  // The pieces, as prints taped to the page
  const pieces: Piece[] = [];
  for (const slot of ORDER) {
    const item = byId.get(look.slots[slot] ?? "");
    if (item) pieces.push({ slot, cut: await getCutout(item) });
  }
  const shown = pieces.slice(0, 5);
  const places = shown.length === 5 ? five(shown) : pack(shown);
  const swatches = shown.map((p) => p.cut.colour);
  shown.forEach((piece, n) => drawPrint(c, piece.cut, places[n], TAPES[n % TAPES.length]));

  // Footer: the stylist's mood for the look, the outfit's colours, the signature
  if (look.mood) {
    // The whole mood is shown: it shrinks to fit the page, then takes a second line; only past that is it shortened.
    const room = W - 76 - 76;
    const words = look.mood.toLowerCase().trim().split(/\s+/);
    const fits = (text: string) => c.measureText(text).width <= room;
    let size = 54;
    c.font = `400 ${size}px "Caveat"`;
    while (!fits(words.join(" ")) && size > 44) {
      size -= 2;
      c.font = `400 ${size}px "Caveat"`;
    }
    const lines: string[] = [];
    let line = "";
    for (const word of words) {
      if (line && !fits(line + " " + word)) {
        lines.push(line);
        line = word;
      } else line = line ? line + " " + word : word;
    }
    lines.push(line);
    if (lines.length > 2) {
      let last = lines[1];
      while (last && !fits(last + "…")) last = last.slice(0, last.lastIndexOf(" "));
      lines.splice(1, lines.length - 1, last + "…");
    }
    c.save();
    c.translate(76, lines.length > 1 ? 1166 : 1196);
    c.rotate(rad(-2));
    c.fillStyle = INK;
    lines.forEach((text, n) => c.fillText(text, 0, n * (size - 4)));
    c.restore();
  }
  const fy = 1272;
  swatches.slice(0, 5).forEach((col, i) => {
    c.beginPath();
    c.arc(98 + i * 60, fy, 22, 0, Math.PI * 2);
    c.fillStyle = col;
    c.fill();
    c.strokeStyle = "rgba(48,43,38,0.14)";
    c.lineWidth = 1.5;
    c.stroke();
  });

  // wearly. signature with the hanger "a"
  const fs = 50;
  c.font = `500 ${fs}px "Cormorant Garamond"`;
  c.fillStyle = INK;
  const rly = c.measureText("rly.").width;
  const we = c.measureText("we").width;
  const hw = 0.53 * fs;
  const sx = W - 72 - rly - hw - we - 2;
  const sy = fy + 16;
  c.fillText("we", sx, sy);
  c.save();
  c.translate(sx + we + 1, sy + fs * 0.02);
  c.scale(fs / 100, fs / 100);
  c.fill(new Path2D(HANGER_OUTLINE));
  c.restore();
  c.fillText("rly.", sx + we + hw + 2, sy);

  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("render failed"))), "image/png"));
}
