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
 * Where the prints go for one to five pieces. The slot marked tall takes the trousers or the dress;
 * the rest are filled in order: layer, top, then shoes and bag. Later prints overlap earlier ones.
 */
const PAGES: Record<number, Place[]> = {
  1: [{ x: 240, y: 250, w: 600, h: 850, tilt: -2, tape: -5, tall: true }],
  2: [
    { x: 90, y: 260, w: 480, h: 540, tilt: -3, tape: -6 },
    { x: 500, y: 470, w: 480, h: 650, tilt: 2.5, tape: 5, tall: true },
  ],
  3: [
    { x: 70, y: 250, w: 460, h: 500, tilt: -3, tape: -6 },
    { x: 540, y: 300, w: 440, h: 640, tilt: 2.5, tape: 5, tall: true },
    { x: 110, y: 730, w: 400, h: 390, tilt: 3, tape: 7 },
  ],
  4: [
    { x: 80, y: 250, w: 440, h: 470, tilt: -3, tape: -6 },
    { x: 560, y: 236, w: 400, h: 600, tilt: 2.5, tape: 5, tall: true },
    { x: 110, y: 740, w: 400, h: 370, tilt: 3, tape: 7 },
    { x: 660, y: 800, w: 300, h: 330, tilt: -2.5, tape: -5 },
  ],
  5: [
    { x: 70, y: 262, w: 420, h: 470, tilt: -3, tape: -6 },
    { x: 560, y: 238, w: 380, h: 420, tilt: 2.5, tape: 5 },
    { x: 400, y: 560, w: 330, h: 520, tilt: 1.5, tape: -3, tall: true },
    { x: 92, y: 780, w: 320, h: 330, tilt: 3, tape: 7 },
    { x: 730, y: 700, w: 280, h: 400, tilt: -2.5, tape: -5 },
  ],
};

const ORDER: Slot[] = ["layer", "top", "bottom", "onePiece", "shoes", "bag"];
const TALL: Slot[] = ["onePiece", "bottom"];
const rad = (deg: number) => (deg * Math.PI) / 180;

function arrange(present: Slot[]): Map<Slot, Place> {
  const places = PAGES[Math.min(present.length, 5)] ?? [];
  const placed = new Map<Slot, Place>();
  const tallSlot = present.find((s) => TALL.includes(s));
  const tallPlace = places.find((p) => p.tall);
  if (tallSlot && tallPlace) placed.set(tallSlot, tallPlace);
  const free = places.filter((p) => !(tallSlot && p === tallPlace));
  present.filter((s) => s !== tallSlot).forEach((s, i) => free[i] && placed.set(s, free[i]));
  return placed;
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
 * No image model is involved, so every piece on the page is exactly the piece in the closet.
 */
export async function renderOotd(look: Look): Promise<Blob> {
  await Promise.all([
    document.fonts.load('500 124px "Caveat"'),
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
  c.font = '500 44px "Caveat"';
  c.fillStyle = SECONDARY;
  c.textAlign = "right";
  c.fillText(day, 0, 0);
  c.restore();

  // Title in handwriting over a blush marker stroke; long titles shrink to fit the page
  let size = 124;
  const room = W - 76 - 70 - 230;
  c.font = `500 ${size}px "Caveat"`;
  while (c.measureText(look.title).width > room && size > 68) {
    size -= 4;
    c.font = `500 ${size}px "Caveat"`;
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
  const placed = arrange(present.filter((s) => byId.has(look.slots[s]!)));
  const swatches: string[] = [];
  let n = 0;
  for (const s of ORDER) {
    const place = placed.get(s);
    const item = byId.get(look.slots[s] ?? "");
    if (!place || !item) continue;
    const cut = await getCutout(item);
    swatches.push(cut.colour);
    // A short, wide piece gets a shorter print, so shorts or shoes do not float in a tall frame.
    const needed = ((place.w - 32) * 0.9 * cut.height) / cut.width / 0.9 + 36;
    const h = Math.max(place.h * 0.62, Math.min(place.h, needed));
    drawPrint(c, cut, { ...place, h }, TAPES[n++ % TAPES.length]);
  }

  // Footer: the stylist's mood for the look, the outfit's colours, the signature
  if (look.mood) {
    const note = look.mood.length > 34 ? look.mood.slice(0, 33).trimEnd() + "…" : look.mood;
    c.save();
    c.translate(76, 1196);
    c.rotate(rad(-2));
    c.font = '500 54px "Caveat"';
    c.fillStyle = INK;
    c.fillText(note.toLowerCase(), 0, 0);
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
