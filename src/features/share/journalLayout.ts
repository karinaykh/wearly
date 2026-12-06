import type { Slot } from "../../../shared/contracts.ts";
import { ART_H, CARD_W } from "../../../server/lib/cardLayout.ts";

type Context = CanvasRenderingContext2D;
type Point = { x: number; y: number };
type Box = Point & { w: number; h: number };
type Placement = [x: number, y: number, width: number, height: number, degrees: number];
type Anchor = [across: number, down: number];
export interface GarmentPhoto {
  id: string;
  slot: Slot;
  cut: HTMLCanvasElement;
  swatch?: string;
  pattern?: string;
}
export interface CardNote {
  itemId: string;
  text: string;
}

const pencil = "#413a34";
const step = 6;
const margin = 45;
const slots: Slot[] = ["bottom", "layer", "onePiece", "top", "bag", "shoes"];
const radians = (degrees: number) => (degrees * Math.PI) / 180;
const clamp = (value: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, value));
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const touches = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function surface(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function wrap(ctx: Context, text: string, width: number) {
  const lines: string[] = [];
  let line = "";
  for (const word of text.trim().split(/\s+/u)) {
    const next = line ? line + " " + word : word;
    if (line && ctx.measureText(next).width > width) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

function heading(ctx: Context, text: string) {
  ctx.save();
  let size = 96;
  let lines: string[];
  do {
    ctx.font = `500 ${size}px "Wearly Hand", cursive`;
    lines = wrap(ctx, text, 834);
    if (lines.length <= 2 && lines.every((line) => ctx.measureText(line).width <= 834)) break;
    size -= 3;
  } while (size >= 36);
  ctx.translate(CARD_W * 0.47, lines.length === 1 ? 155 : 183);
  ctx.rotate(radians(-2));
  ctx.textAlign = "center";
  ctx.fillStyle = pencil;
  lines.forEach((line, i) => ctx.fillText(line, 0, (i + 1 - lines.length) * size * 0.85, 834));

  // Two passes of a chisel marker leave a tapered end and a little dry paper between the strokes.
  const width = Math.min(834, ctx.measureText(lines.at(-1) ?? "").width);
  const right = width / 2 + 6,
    left = right - Math.min(276, width * 0.58);
  ctx.fillStyle = "rgba(220,150,137,.55)";
  ctx.beginPath();
  ctx.moveTo(left, 16);
  ctx.bezierCurveTo(left + 33, 5, right - 64, 3, right, 11);
  ctx.lineTo(right - 5, 18);
  ctx.bezierCurveTo(right - 57, 11, left + 62, 14, left - 3, 24);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "rgba(180,113,103,.46)";
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(left + 19, 27);
  ctx.quadraticCurveTo((left + right) / 2, 14, right - 24, 20);
  ctx.stroke();
  ctx.restore();
}

function arrangement(photos: GarmentPhoto[]): Record<Slot, Placement> {
  const has = (slot: Slot) => photos.some((p) => p.slot === slot);
  const dress = has("onePiece"),
    jacket = has("layer"),
    bag = has("bag"),
    shoes = has("shoes");
  const few = photos.length <= 2;
  return {
    bag: dress && !jacket ? [732, 260, 220, 322, 7] : [99, 212, 241, 325, -9],
    layer: dress ? [79, 544, 378, 560, -7] : [82, 520, 409, 583, -7],
    top: jacket
      ? [308, bag ? 332 : 268, 458, 530, 3]
      : [bag ? 243 : 153, bag ? 320 : 261, few ? 521 : 470, 577, -4],
    bottom: jacket ? [638, 635, 363, shoes ? 519 : 600, 6] : [571, 546, few ? 421 : 395, shoes ? 592 : 678, 6],
    onePiece: [jacket ? 331 : few ? 255 : 211, bag && jacket ? 312 : 253, few ? 563 : 481, shoes ? 800 : 872, 3],
    shoes: dress ? [545, 995, 345, 249, -8] : [437, 1014, 367, 250, -9],
  };
}

interface Positioned extends GarmentPhoto {
  box: Box;
  outline: Point[];
}

/** Paint the photos and a tiny ID map in the same order. Arrows can then find an exposed edge of their own piece. */
function arrangePhotos(ctx: Context, photos: GarmentPhoto[], hero: string | null | undefined) {
  const layout = arrangement(photos);
  const map = surface(CARD_W / step, ART_H / step);
  const pick = map.getContext("2d", { willReadFrequently: true })!;
  pick.scale(1 / step, 1 / step);
  const placed = new Map<Slot, Positioned>();
  const order = [...photos].sort(
    (a, b) => Number(a.id === hero) - Number(b.id === hero) || slots.indexOf(a.slot) - slots.indexOf(b.slot),
  );
  for (const photo of order) {
    const [x, y, rw, rh, angle] = layout[photo.slot];
    const theta = radians(angle);
    const k = Math.min(rw / photo.cut.width, rh / photo.cut.height) * (photo.id === hero ? 1.035 : 1);
    const w = photo.cut.width * k,
      h = photo.cut.height * k;
    // Keep the rotated footprint on the sheet, including a broad brim or a wide pair of shoes.
    const bw = Math.abs(w * Math.cos(theta)) + Math.abs(h * Math.sin(theta));
    const bh = Math.abs(h * Math.cos(theta)) + Math.abs(w * Math.sin(theta));
    const cx = clamp(x + rw / 2, margin + bw / 2, CARD_W - margin - bw / 2);
    const cy = clamp(y + rh / 2, 195 + bh / 2, ART_H - margin - bh / 2);
    const stencil = surface(Math.max(1, Math.ceil(w / step)), Math.max(1, Math.ceil(h / step)));
    const tint = stencil.getContext("2d")!;
    tint.drawImage(photo.cut, 0, 0, stencil.width, stencil.height);
    tint.globalCompositeOperation = "source-in";
    tint.fillStyle = `rgb(${32 * (slots.indexOf(photo.slot) + 1)},0,0)`;
    tint.fillRect(0, 0, stencil.width, stencil.height);
    for (const [target, source] of [
      [ctx, photo.cut],
      [pick, stencil],
    ] as const) {
      target.save();
      target.translate(cx, cy);
      target.rotate(theta);
      target.drawImage(source, -w / 2, -h / 2, w, h);
      target.restore();
    }
    placed.set(photo.slot, { ...photo, box: { x: cx - bw / 2, y: cy - bh / 2, w: bw, h: bh }, outline: [] });
  }
  const pixels = pick.getImageData(0, 0, map.width, map.height).data;
  for (let y = 1; y < map.height - 1; y++)
    for (let x = 1; x < map.width - 1; x++) {
      const i = 4 * (y * map.width + x);
      if (pixels[i + 3] < 150) continue;
      if (
        Math.min(
          pixels[i - 4 + 3],
          pixels[i + 4 + 3],
          pixels[i - 4 * map.width + 3],
          pixels[i + 4 * map.width + 3],
        ) > 60
      )
        continue;
      const piece = placed.get(slots[Math.round(pixels[i] / 32) - 1]);
      piece?.outline.push({ x: (x + 0.5) * step, y: (y + 0.5) * step });
    }
  return [...placed.values()];
}

/** Count occupied grid cells in a rectangle. Transparent paper is available even beside an irregular silhouette. */
function inkOn(page: HTMLCanvasElement) {
  const mini = surface(CARD_W / step, ART_H / step);
  const ctx = mini.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(page, 0, 0, mini.width, mini.height);
  const rgba = ctx.getImageData(0, 0, mini.width, mini.height).data;
  const stride = mini.width + 1,
    sum = new Uint32Array(stride * (mini.height + 1));
  for (let y = 0; y < mini.height; y++) {
    let row = 0;
    for (let x = 0; x < mini.width; x++) {
      if (rgba[4 * (y * mini.width + x) + 3] > 12) row++;
      sum[(y + 1) * stride + x + 1] = sum[y * stride + x + 1] + row;
    }
  }
  return (box: Box) => {
    const x0 = clamp(Math.floor(box.x / step), 0, mini.width),
      x1 = clamp(Math.ceil((box.x + box.w) / step), 0, mini.width);
    const y0 = clamp(Math.floor(box.y / step), 0, mini.height),
      y1 = clamp(Math.ceil((box.y + box.h) / step), 0, mini.height);
    return sum[y1 * stride + x1] - sum[y1 * stride + x0] - sum[y0 * stride + x1] + sum[y0 * stride + x0];
  };
}

type Ink = ReturnType<typeof inkOn>;
const notePositions: Record<Slot, Anchor[]> = {
  top: [
    [1, 0.23],
    [0.78, 0],
    [1, 0.5],
    [0, 0.25],
  ],
  onePiece: [
    [1, 0.25],
    [0.75, 0],
    [1, 0.58],
    [0, 0.38],
  ],
  bag: [
    [1, 0.28],
    [0.8, 0],
    [1, 0.68],
    [0, 0.55],
  ],
  layer: [
    [0.28, 1],
    [0, 0.78],
    [0.6, 1],
    [0, 0.38],
  ],
  shoes: [
    [1, 0.72],
    [0.76, 1],
    [0, 0.68],
    [0.19, 1],
  ],
  bottom: [
    [1, 0.28],
    [0.8, 0],
    [1, 0.76],
    [0.74, 1],
  ],
};

function nearbyBox(piece: Box, anchor: Anchor, w: number, h: number, gap: number): Box {
  const [u, v] = anchor;
  const offset = (a: number, dimension: number) =>
    a === 0 ? -gap - dimension / 2 : a === 1 ? gap + dimension / 2 : 0;
  return {
    x: clamp(piece.x + u * piece.w + offset(u, w) - w / 2, margin, CARD_W - margin - w),
    y: clamp(piece.y + v * piece.h + offset(v, h) - h / 2, 205, ART_H - 24 - h),
    w,
    h,
  };
}

function closest(points: Point[], to: Point, fallback: Box) {
  let best = {
    x: clamp(to.x, fallback.x, fallback.x + fallback.w),
    y: clamp(to.y, fallback.y, fallback.y + fallback.h),
  };
  let min = Infinity;
  for (const p of points) {
    const d = (p.x - to.x) ** 2 + (p.y - to.y) ** 2;
    if (d < min) {
      min = d;
      best = p;
    }
  }
  return best;
}

function arrow(ctx: Context, label: Box, piece: Positioned, ink: Ink, claimed: Box[]) {
  const centre = { x: label.x + label.w / 2, y: label.y + label.h / 2 };
  const end = closest(piece.outline, centre, piece.box);
  const dx = end.x - centre.x,
    dy = end.y - centre.y,
    dist = Math.hypot(dx, dy);
  if (dist < 1) return;
  const exit = Math.min(label.w / 2 / Math.max(1, Math.abs(dx)), label.h / 2 / Math.max(1, Math.abs(dy)));
  const a = { x: centre.x + dx * exit, y: centre.y + dy * exit },
    b = { x: end.x - (dx * 10) / dist, y: end.y - (dy * 10) / dist };
  const span = distance(a, b);
  if (exit >= 1 || span < 14 || span > 207) return;
  for (const bend of [0.21, -0.19, 0]) {
    const mid = { x: (a.x + b.x) / 2 - (b.y - a.y) * bend, y: (a.y + b.y) / 2 + (b.x - a.x) * bend };
    let clear = true;
    for (let t = 0.08; t < 1; t += 0.08) {
      const f = 1 - t,
        x = f * f * a.x + 2 * t * f * mid.x + t * t * b.x,
        y = f * f * a.y + 2 * t * f * mid.y + t * t * b.y;
      const dot = { x: x - 1, y: y - 1, w: 2, h: 2 };
      if (ink(dot) || claimed.some((box) => touches(box, dot))) {
        clear = false;
        break;
      }
    }
    if (!clear) continue;
    ctx.strokeStyle = pencil;
    ctx.lineWidth = 1.8;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.quadraticCurveTo(mid.x, mid.y, b.x, b.y);
    ctx.stroke();
    const angle = Math.atan2(b.y - mid.y, b.x - mid.x);
    ctx.beginPath();
    ctx.moveTo(b.x - 12 * Math.cos(angle - 0.37), b.y - 12 * Math.sin(angle - 0.37));
    ctx.lineTo(b.x, b.y);
    ctx.lineTo(b.x - 8 * Math.cos(angle + 0.49), b.y - 8 * Math.sin(angle + 0.49));
    ctx.stroke();
    return;
  }
}

function caption(ctx: Context, text: string, piece: Positioned, occupied: Ink, claimed: Box[]) {
  const maxWidth = 224;
  let size = 38,
    lines: string[];
  do {
    ctx.font = `470 ${size}px "Wearly Hand", cursive`;
    lines = wrap(ctx, text, maxWidth);
    if (lines.length <= 2 || size <= 29) break;
    size -= 2;
  } while (true);
  if (!lines.length) return;
  const pitch = size * 0.88;
  const marks = lines.map((l) => ctx.measureText(l));
  const ascent = Math.max(...marks.map((m) => m.actualBoundingBoxAscent));
  const descent = Math.max(...marks.map((m) => m.actualBoundingBoxDescent));
  const w = Math.min(maxWidth, Math.max(...marks.map((m) => m.width))) + 22;
  const h = ascent + descent + (lines.length - 1) * pitch + 22;
  const candidates = notePositions[piece.slot].map((a) => nearbyBox(piece.box, a, w, h, 27));
  let best = candidates[0],
    least = Infinity;
  const choose = (box: Box, preference: number) => {
    const centre = { x: box.x + w / 2, y: box.y + h / 2 };
    const d = distance(centre, closest(piece.outline, centre, piece.box));
    const cost =
      occupied(box) * 50 +
      (claimed.some((b) => touches(b, box)) ? 1e6 : 0) +
      preference +
      0.34 * Math.abs(d - 118);
    if (cost < least) {
      least = cost;
      best = box;
    }
  };
  candidates.forEach((box, i) => choose(box, i * 40));
  if (occupied(best) || claimed.some((b) => touches(b, best))) {
    // Very long notes and unusual garment shapes can need a different part of the margin.
    for (let y = 213; y + h <= ART_H - 22; y += 39)
      for (let x = margin; x + w <= CARD_W - margin; x += 45) choose({ x, y, w, h }, 45);
  }
  arrow(ctx, best, piece, occupied, claimed);
  ctx.save();
  ctx.translate(best.x + w / 2, best.y + h / 2);
  ctx.rotate(radians(piece.slot === "bag" || piece.slot === "layer" ? -3 : 2));
  ctx.fillStyle = pencil;
  ctx.textAlign = "center";
  const first = (ascent - descent - (lines.length - 1) * pitch) / 2;
  lines.forEach((line, i) => ctx.fillText(line, 0, first + i * pitch, maxWidth));
  ctx.restore();
  claimed.push(best);
}

type Flourish = "sparkle" | "ticks" | "flower" | "loop";

function flourish(ctx: Context, kind: Flourish, colour: string) {
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (kind === "sparkle") {
    const star = new Path2D("M -5 -23 Q -3 -6 10 -3 Q -3 1 -7 16 Q -7 3 -20 -1 Q -7 -6 -5 -23 Z");
    ctx.save();
    ctx.translate(3, 3);
    ctx.fillStyle = colour;
    ctx.globalAlpha = 0.43;
    ctx.fill(star);
    ctx.restore();
    ctx.strokeStyle = pencil;
    ctx.lineWidth = 2.35;
    ctx.stroke(star);
    ctx.stroke(new Path2D("M 13 -16 Q 16 -22 16 -28 Q 17 -22 23 -21 Q 17 -20 15 -13 Z"));
    ctx.fillStyle = pencil;
    ctx.beginPath();
    ctx.arc(18, 6, 1.65, 0, 2 * Math.PI);
    ctx.fill();
  } else if (kind === "flower") {
    const petals = new Path2D("M 0 1 C -23 1 -23 -18 -12 -15 Q -4 -12 0 -2 C -10 -27 10 -28 7 -13 L 3 -2 C 22 -23 27 -6 16 -1 L 4 2 C 27 7 16 23 8 15 L 2 5 C -3 26 -19 18 -12 9 Z");
    ctx.fillStyle = colour;
    ctx.globalAlpha = 0.34;
    ctx.fill(petals);
    ctx.globalAlpha = 0.9;
    ctx.lineWidth = 2;
    ctx.strokeStyle = pencil;
    ctx.stroke(petals);
    ctx.beginPath();
    ctx.arc(1, 2, 2.8, 0, 2 * Math.PI);
    ctx.fillStyle = pencil;
    ctx.fill();
  } else if (kind === "ticks") {
    ctx.strokeStyle = colour;
    ctx.globalAlpha = 0.57;
    ctx.lineWidth = 6;
    ctx.stroke(new Path2D("M -17 9 Q -22 0 -27 -7 M -6 5 Q -9 -8 -8 -18 M 6 7 Q 12 -2 15 -11"));
    ctx.globalAlpha = 0.85;
    ctx.lineWidth = 1.7;
    ctx.strokeStyle = pencil;
    ctx.stroke(new Path2D("M -14 7 Q -19 -4 -24 -10 M -3 2 Q -6 -8 -5 -21 M 9 5 L 20 -10"));
  } else {
    ctx.strokeStyle = colour;
    ctx.globalAlpha = 0.37;
    ctx.lineWidth = 5.5;
    ctx.stroke(new Path2D("M -30 12 Q -9 16 8 6"));
    ctx.globalAlpha = 0.88;
    ctx.lineWidth = 2.15;
    ctx.strokeStyle = pencil;
    ctx.stroke(
      new Path2D("M -32 9 C -20 14 -1 8 3 -1 C 9 -16 -12 -18 -10 -3 C -8 10 8 14 27 -6 M 30 -9 L 33 -13"),
    );
  }
}

function marginSketches(ctx: Context, pieces: Positioned[], hero: Positioned, labels: Box[]) {
  const occupied = inkOn(ctx.canvas);
  const requests: { kind: Flourish; piece: Positioned; anchors: Anchor[]; w: number; h: number }[] = [
    {
      kind: "sparkle",
      piece: pieces.find((p) => p.slot === "bag") ?? hero,
      anchors: [
        [0.83, 0],
        [1, 0.09],
        [0, 0.27],
        [0.23, 0],
        [1, 0.75],
      ],
      w: 58,
      h: 62,
    },
    {
      kind: /floral|flower|botanical/i.test(hero.pattern ?? "") ? "flower" : "ticks",
      piece: hero,
      anchors: [
        [1, 0.09],
        [0.83, 0],
        [0.14, 0],
        [0, 0.23],
        [1, 0.66],
      ],
      w: 66,
      h: 53,
    },
  ];
  const shoes = pieces.find((p) => p.slot === "shoes");
  if (shoes && pieces.length >= 4)
    requests.push({
      kind: "loop",
      piece: shoes,
      anchors: [
        [0.37, 1],
        [0, 0.76],
        [1, 0.92],
        [0.15, 0],
      ],
      w: 82,
      h: 44,
    });
  const reserved = [...labels];
  for (const { kind, piece, anchors, w, h } of requests) {
    for (const anchor of anchors) {
      const box = nearbyBox(piece.box, anchor, w, h, 10);
      if (occupied(box) || reserved.some((b) => touches(b, box))) continue;
      const colour = piece.swatch && /^#[\da-f]{6}$/i.test(piece.swatch) ? piece.swatch : "#b88374";
      ctx.save();
      ctx.translate(box.x + w / 2, box.y + h / 2);
      flourish(ctx, kind, colour);
      ctx.restore();
      reserved.push({ x: box.x - 20, y: box.y - 18, w: box.w + 40, h: box.h + 36 });
      break;
    }
  }
}

export function drawJournal(
  ctx: Context,
  photos: GarmentPhoto[],
  title: string,
  heroId: string | null | undefined,
  notes: CardNote[],
) {
  heading(ctx, title);
  const pieces = arrangePhotos(ctx, photos, heroId);
  const hero =
    pieces.find((p) => p.id === heroId) ??
    pieces.find((p) => p.slot === "top" || p.slot === "onePiece") ??
    pieces[0];
  if (!hero) return;
  const occupied = inkOn(ctx.canvas),
    labels: Box[] = [];
  for (const note of notes) {
    const piece = pieces.find((p) => p.id === note.itemId);
    if (piece) caption(ctx, note.text, piece, occupied, labels);
  }
  marginSketches(ctx, pieces, hero, labels);
}
