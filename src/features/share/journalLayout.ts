import { detailHeight, detailWidth, drawFabricDetail, fabricDetail, type FabricDetail } from "./fabricDetail";
import type { CardNote } from "./closetNotes";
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

function heading(ctx: Context, text: string, swatch?: string) {
  ctx.save();
  let size = 103;
  let lines: string[];
  do {
    ctx.font = `410 ${size}px "Wearly Hand", cursive`;
    lines = wrap(ctx, text, 834);
    if (
      lines.length <= 2 &&
      (lines.length === 1 || size <= 82) &&
      lines.every((line) => ctx.measureText(line).width <= 834)
    )
      break;
    size -= 3;
  } while (size >= 36);
  ctx.translate(CARD_W * 0.485, lines.length === 1 ? 158 : 174);
  ctx.rotate(radians(-2));
  ctx.textAlign = "center";
  ctx.fillStyle = pencil;
  lines.forEach((line, i) => ctx.fillText(line, 0, (i + 1 - lines.length) * size * 0.85, 834));

  // A translucent swipe under the final word ties the heading to the feature colour.
  const last = lines.at(-1) ?? "";
  const word = last.split(/\s+/u).at(-1) ?? "";
  const right = Math.min(834, ctx.measureText(last).width) / 2 + 5;
  const left = right - Math.min(300, ctx.measureText(word).width + 10);
  ctx.fillStyle = swatch && /^#[\da-f]{6}$/i.test(swatch) ? swatch : "#bd8779";
  ctx.globalAlpha = 0.31;
  ctx.beginPath();
  ctx.moveTo(left, 20);
  ctx.bezierCurveTo(left + 28, 12, right - 58, 6, right, 11);
  ctx.lineTo(right - 4, 20);
  ctx.bezierCurveTo(right - 52, 15, left + 46, 20, left + 3, 27);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function arrangement(photos: GarmentPhoto[]): Record<Slot, Placement> {
  const has = (slot: Slot) => photos.some((p) => p.slot === slot);
  const dress = has("onePiece"),
    jacket = has("layer"),
    bag = has("bag"),
    shoes = has("shoes");
  const few = photos.length <= 2;
  const bottom = photos.find((p) => p.slot === "bottom")?.cut;
  const longBottom = bottom && bottom.height > bottom.width * 1.22;
  return {
    bag: dress && !jacket ? [732, 260, 220, 322, 7] : [105, 220, 223, 302, -7],
    layer: dress ? [79, 544, 378, 560, -7] : [90, 521, 390, 571, -6],
    top: jacket
      ? [299, bag ? 339 : 274, 453, 506, -2]
      : [bag ? 243 : 153, bag ? 320 : 261, few ? 521 : 470, 577, -4],
    bottom: jacket
      ? longBottom
        ? [636, 641, 328, shoes ? 465 : 560, 5]
        : [625, 680, 365, 382, 3]
      : [571, 546, few ? 421 : 395, shoes ? 592 : 678, 6],
    onePiece: [jacket ? 331 : few ? 255 : 211, bag && jacket ? 312 : 253, few ? 563 : 481, shoes ? 800 : 872, 3],
    shoes: dress ? [545, 995, 345, 249, -8] : [493, 1004, 342, 230, -8],
  };
}

interface Positioned extends GarmentPhoto {
  box: Box;
  outline: Point[];
  onPage: DOMMatrix;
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
    const onPage = new DOMMatrix().translate(cx, cy).rotate(angle).scale(w, h).translate(-0.5, -0.5);
    placed.set(photo.slot, {
      ...photo,
      box: { x: cx - bw / 2, y: cy - bh / 2, w: bw, h: bh },
      outline: [],
      onPage,
    });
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
    [1, 0.28],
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
    [1, 0.23],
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

function closest(points: Point[], to: Point, bounds: Box, focusY?: number) {
  let best = { x: clamp(to.x, bounds.x, bounds.x + bounds.w), y: clamp(to.y, bounds.y, bounds.y + bounds.h) };
  let min = Infinity;
  for (const p of points) {
    const dy = focusY === undefined ? 0 : p.y - (bounds.y + bounds.h * focusY);
    const cost = (p.x - to.x) ** 2 + (p.y - to.y) ** 2 + 0.7 * dy ** 2;
    if (cost < min) {
      min = cost;
      best = p;
    }
  }
  return best;
}

/** Find the visible edge on the line from the note to the actual sampled patch. */
function edgeTowards(outline: Point[], from: Point, patch: Point) {
  const dx = patch.x - from.x,
    dy = patch.y - from.y;
  const length = Math.hypot(dx, dy);
  if (!length) return;
  let best: Point | undefined;
  let score = Infinity;
  for (const p of outline) {
    const x = p.x - from.x,
      y = p.y - from.y;
    const along = (x * dx + y * dy) / length;
    if (along <= 0 || along > length) continue;
    const cost = Math.abs(x * dy - y * dx) / length + along * 0.025;
    if (cost < score) {
      best = p;
      score = cost;
    }
  }
  return best;
}

function leaderTo(label: Box, end: Point | undefined, ink: Ink, claimed: Box[]) {
  if (!end) return;
  const centre = { x: label.x + label.w / 2, y: label.y + label.h / 2 };
  const dx = end.x - centre.x,
    dy = end.y - centre.y;
  const length = Math.hypot(dx, dy);
  if (length < 1) return;
  const exit = Math.min(label.w / 2 / Math.max(1, Math.abs(dx)), label.h / 2 / Math.max(1, Math.abs(dy)));
  const a = { x: centre.x + dx * exit, y: centre.y + dy * exit };
  const b = { x: end.x - (dx * 8) / length, y: end.y - (dy * 8) / length };
  const span = distance(a, b);
  if (exit >= 1 || span < 10 || span > 215) return;
  for (const bend of [0.26, -0.23, 0]) {
    const mid = { x: (a.x + b.x) / 2 - (b.y - a.y) * bend, y: (a.y + b.y) / 2 + (b.x - a.x) * bend };
    let clear = true;
    for (let t = 0.07; t < 1; t += 0.07) {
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
    const path = new Path2D();
    path.moveTo(a.x, a.y);
    path.quadraticCurveTo(mid.x, mid.y, b.x, b.y);
    const angle = Math.atan2(b.y - mid.y, b.x - mid.x);
    path.moveTo(b.x - 11 * Math.cos(angle - 0.4), b.y - 11 * Math.sin(angle - 0.4));
    path.lineTo(b.x, b.y);
    path.lineTo(b.x - 7 * Math.cos(angle + 0.54), b.y - 7 * Math.sin(angle + 0.54));
    return path;
  }
}

const focusY: Record<Slot, number> = {
  top: 0.53,
  onePiece: 0.52,
  bag: 0.69,
  layer: 0.7,
  bottom: 0.62,
  shoes: 0.53,
};

function captionPlacement(
  piece: Positioned,
  w: number,
  h: number,
  occupied: Ink,
  claimed: Box[],
  sample?: FabricDetail,
) {
  let linked: { box: Box; leader: Path2D } | undefined;
  let adjacent: Box | undefined;
  let linkedCost = Infinity,
    adjacentCost = Infinity;
  const patch = sample && piece.onPage.transformPoint({ x: sample.u, y: sample.v });
  const choose = (box: Box, preference: number) => {
    if (occupied(box) || claimed.some((other) => touches(other, box))) return;
    const centre = { x: box.x + w / 2, y: box.y + h / 2 };
    const nearest = closest(piece.outline, centre, piece.box);
    const cost = preference + 0.45 * Math.abs(distance(centre, nearest) - 139);
    if (cost < adjacentCost) {
      adjacent = box;
      adjacentCost = cost;
    }
    if (cost >= linkedCost) return;
    const goal = patch
      ? edgeTowards(piece.outline, centre, patch)
      : closest(piece.outline, centre, piece.box, focusY[piece.slot]);
    const leader =
      leaderTo(box, goal, occupied, claimed) ?? (!patch ? leaderTo(box, nearest, occupied, claimed) : undefined);
    if (leader) {
      linked = { box, leader };
      linkedCost = cost;
    }
  };
  notePositions[piece.slot].forEach((anchor, i) => choose(nearbyBox(piece.box, anchor, w, h, 33), i * 37));
  if (!linked) {
    for (let y = 214; y + h <= ART_H - 24; y += 36)
      for (let x = margin; x + w <= CARD_W - margin; x += 36) choose({ x, y, w, h }, 0);
  }
  // Approved captions survive a crowded composition. A disconnected fabric inset would be ambiguous.
  return linked ?? (!sample && adjacent ? { box: adjacent, leader: undefined } : undefined);
}

function caption(
  ctx: Context,
  text: string,
  piece: Positioned,
  occupied: Ink,
  claimed: Box[],
  detail?: FabricDetail,
) {
  const maxWidth = 226;
  let size = 43;
  let lines: string[];
  do {
    ctx.font = `455 ${size}px "Wearly Hand", cursive`;
    lines = wrap(ctx, text, maxWidth);
    if (lines.length <= 2 || size <= 29) break;
    size -= 2;
  } while (true);
  if (!lines.length) return;
  const pitch = size * 0.89;
  const marks = lines.map((line) => ctx.measureText(line));
  const ascent = Math.max(...marks.map((m) => m.actualBoundingBoxAscent));
  const descent = Math.max(...marks.map((m) => m.actualBoundingBoxDescent));
  const textHeight = ascent + descent + (lines.length - 1) * pitch;
  const textWidth = Math.min(maxWidth, Math.max(...marks.map((m) => m.width)));
  // A close-up earns its space only when a clear leader connects it to its source.
  for (const sample of detail ? [detail, undefined] : [undefined]) {
    const sampleSpace = sample ? detailHeight + 18 : 0;
    const w = Math.max(textWidth, sample ? detailWidth : 0) + 24;
    const h = textHeight + sampleSpace + 25;
    const placement = captionPlacement(piece, w, h, occupied, claimed, sample);
    if (!placement) continue;
    const { box, leader } = placement;
    const centre = { x: box.x + w / 2, y: box.y + h / 2 };
    ctx.save();
    if (leader) {
      ctx.strokeStyle = "#555047";
      ctx.lineWidth = 1.9;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.stroke(leader);
    }
    ctx.translate(centre.x, centre.y);
    ctx.rotate(radians(piece.slot === "bag" || piece.slot === "layer" ? -3 : 1.5));
    if (sample) drawFabricDetail(ctx, sample.photo, -3, -(textHeight + 18) / 2);
    ctx.textAlign = "center";
    ctx.fillStyle = pencil;
    const first = (ascent - descent - (lines.length - 1) * pitch + sampleSpace) / 2;
    lines.forEach((line, i) => ctx.fillText(line, 0, first + i * pitch, maxWidth));
    ctx.restore();
    claimed.push(box);
    return;
  }
}

export function drawJournal(
  ctx: Context,
  photos: GarmentPhoto[],
  title: string,
  heroId: string | null | undefined,
  notes: CardNote[],
) {
  const hero =
    photos.find((p) => p.id === heroId) ??
    photos.find((p) => p.slot === "onePiece" || p.slot === "top") ??
    photos[0];
  heading(ctx, title, hero?.swatch);
  const pieces = arrangePhotos(ctx, photos, hero?.id);
  const labels: Box[] = [];
  for (const note of notes) {
    const piece = pieces.find((p) => p.id === note.itemId);
    if (!piece) continue;
    const detail = note.texture && piece.id === hero?.id ? fabricDetail(piece.cut) : undefined;
    const label = note.texture && !detail ? note.texture.fallbackText : note.text;
    caption(ctx, label, piece, inkOn(ctx.canvas), labels, detail);
  }
}
