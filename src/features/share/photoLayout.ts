import type { Slot } from "../../../shared/contracts.ts";
import { measureGarment } from "../../../shared/garmentPixels.ts";
import { CARD_H, footerLayers } from "../../../server/lib/cardLayout.ts";
import type { CardRequest } from "../../lib/api";
import handFont from "../../assets/Caveat.woff?url";

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
const rect = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });
const W = 1080,
  H = 1350;
const ink = "#322f2b";
const paper = "#f7f7f1";
let hand: Promise<void> | undefined;

function loadHandwriting() {
  hand ??= new FontFace("Wearly Hand", `url("${handFont}")`, { weight: "400 700" })
    .load()
    .then((face) => {
      document.fonts.add(face);
    })
    .catch(() => {});
  return hand;
}

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

/** Trim catalogue padding and remove a uniform background only where it can be identified. */
async function garment(url: string, slot: Slot) {
  const photo = new Image();
  photo.src = url;
  await photo.decode();
  const k = Math.min(1, 780 / Math.max(photo.naturalWidth, photo.naturalHeight));
  const c = canvas(Math.max(1, Math.round(photo.naturalWidth * k)), Math.max(1, Math.round(photo.naturalHeight * k)));
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(photo, 0, 0, c.width, c.height);
  const pixels = ctx.getImageData(0, 0, c.width, c.height);
  const { data } = pixels;
  const bounds = measureGarment(data, c.width, c.height);
  const bg = (bounds.bg.match(/\d+/g) ?? []).map(Number);
  const difference = (p: number) =>
    Math.abs(data[4 * p] - bg[0]) + Math.abs(data[4 * p + 1] - bg[1]) + Math.abs(data[4 * p + 2] - bg[2]);
  const w = c.width,
    h = c.height;
  let edgeChecks = 0,
    matching = 0;
  function check(p: number) {
    edgeChecks++;
    if (difference(p) < 28) matching++;
  }
  for (let x = 0; x < w; x += 8) {
    check(x);
    check((h - 1) * w + x);
  }
  for (let y = 0; y < h; y += 8) {
    check(y * w);
    check(y * w + w - 1);
  }
  if (matching >= edgeChecks * 0.88) {
    const queue = new Uint32Array(w * h);
    let write = 0,
      read = 0;
    const take = (p: number) => {
      if (data[4 * p + 3] && difference(p) < 34) {
        data[4 * p + 3] = 0;
        queue[write++] = p;
      }
    };
    for (let x = 0; x < w; x++) {
      take(x);
      take((h - 1) * w + x);
    }
    for (let y = 0; y < h; y++) {
      take(y * w);
      take(y * w + w - 1);
    }
    while (read < write) {
      const p = queue[read++],
        x = p % w;
      if (x) take(p - 1);
      if (x < w - 1) take(p + 1);
      if (p >= w) take(p - w);
      if (p < (h - 1) * w) take(p + w);
    }
    // Catalogue paper also shows inside bag handles and between sandal straps.
    if (slot === "bag" || slot === "shoes") {
      for (let p = 0; p < w * h; p++) if (difference(p) < 10) data[p * 4 + 3] = 0;
    }
    // Very pale garments can be indistinguishable from paper. Keep the original in that case.
    if (write < w * h * 0.96) ctx.putImageData(pixels, 0, 0);
  }
  const cut = canvas(bounds.width, bounds.height);
  cut.getContext("2d")!.drawImage(c, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0, cut.width, cut.height);
  return cut;
}

function lineBreak(ctx: CanvasRenderingContext2D, text: string, width: number) {
  const lines: string[] = [];
  let line = "";
  for (const word of text.trim().split(/\s+/u)) {
    const candidate = line ? line + " " + word : word;
    if (line && ctx.measureText(candidate).width > width) {
      lines.push(line);
      line = word;
    } else line = candidate;
  }
  if (line) lines.push(line);
  return lines;
}

function title(ctx: CanvasRenderingContext2D, text: string) {
  let size = 91,
    lines: string[];
  do {
    ctx.font = `500 ${size}px "Wearly Hand", cursive`;
    lines = lineBreak(ctx, text, 830);
    if ((lines.length <= 2 && lines.every((l) => ctx.measureText(l).width <= 830)) || size <= 36) break;
    size -= 3;
  } while (true);
  ctx.fillStyle = ink;
  ctx.textAlign = "center";
  const last = lines.length === 1 ? 181 : 195;
  lines.forEach((l, i) => ctx.fillText(l, W / 2, last - (lines.length - i - 1) * size * 0.83, 830));
  const span = ctx.measureText(lines.at(-1) ?? "").width;
  const x = W / 2 + span / 2;
  ctx.strokeStyle = "rgba(221,158,143,.60)";
  ctx.lineCap = "round";
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.moveTo(x - Math.min(235, span * 0.5), last + 18);
  ctx.quadraticCurveTo(x - 82, last + 6, x + 4, last + 14);
  ctx.stroke();
}

function note(ctx: CanvasRenderingContext2D, text: string, box: Rect, target: Rect, slot: Slot) {
  let size = 39,
    lines: string[];
  do {
    ctx.font = `500 ${size}px "Wearly Hand", cursive`;
    lines = lineBreak(ctx, text, box.w);
    if (lines.length <= 2 || size <= 26) break;
    size -= 2;
  } while (true);
  const lineH = size * 0.91;
  const cx = box.x + box.w / 2;
  ctx.fillStyle = ink;
  ctx.textAlign = "center";
  lines.forEach((l, i) => ctx.fillText(l, cx, box.y + i * lineH, box.w));
  const lastY = box.y + (lines.length - 1) * lineH;
  const textW = Math.max(...lines.map((l) => Math.min(box.w, ctx.measureText(l).width)));
  // Each role has a free margin. Direct its pen line from that margin toward the visible silhouette.
  const points: Record<Slot, [number, number, number, number]> = {
    top: [cx - 22, lastY + 9, target.x + target.w * 0.96 + 8, target.y + target.h * 0.35],
    onePiece: [cx - 22, lastY + 9, target.x + target.w * 0.9 + 8, target.y + target.h * 0.34],
    layer: [cx + 17, box.y - size * 0.81, target.x + target.w * 0.45, target.y + target.h + 4],
    bag: [cx - textW / 2 - 7, box.y - 3, target.x + target.w * 0.78 + 8, target.y + target.h * 0.37],
    shoes: [box.x + 17, lastY + 1, target.x + target.w * 0.9 + 4, target.y + target.h * 0.78],
    bottom: [cx + 8, lastY + 8, target.x + target.w * 0.79, target.y + target.h * 0.1 - 7],
  };
  const [startX, startY, ex, ey] = points[slot];
  const len = Math.hypot(ex - startX, ey - startY);
  if (len < 15 || len > 225) return;
  const mx = (startX + ex) / 2 - (ey - startY) * 0.19,
    my = (startY + ey) / 2 + (ex - startX) * 0.19;
  ctx.lineWidth = 1.9;
  ctx.strokeStyle = ink;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(startX, startY);
  ctx.quadraticCurveTo(mx, my, ex, ey);
  ctx.stroke();
  const angle = Math.atan2(ey - my, ex - mx);
  ctx.beginPath();
  ctx.moveTo(ex - 12 * Math.cos(angle - 0.38), ey - 12 * Math.sin(angle - 0.38));
  ctx.lineTo(ex, ey);
  ctx.lineTo(ex - 9 * Math.cos(angle + 0.4), ey - 9 * Math.sin(angle + 0.4));
  ctx.stroke();
}

/** The actual wardrobe photos make both the spatial reference and a full-resolution alternate card. */
async function compose(req: CardRequest, notes: { itemId: string; text: string }[]) {
  await loadHandwriting();
  const page = canvas(W, H),
    ctx = page.getContext("2d")!;
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, W, H);
  title(ctx, req.look.title);
  const layered = Boolean(req.look.slots.layer);
  const groups: Record<Slot, Rect> = {
    bag: rect(130, 208, 218, 345),
    layer: rect(76, 558, 427, 591),
    top: layered ? rect(346, 385, 448, 505) : rect(227, 353, 479, 574),
    bottom: layered ? rect(671, 648, 344, 489) : rect(609, 575, 391, 587),
    shoes: rect(495, 1001, 330, 278),
    onePiece: rect(353, 324, 435, 747),
  };
  const margins: Record<Slot, Rect> = {
    bag: rect(343, 317, 242, 0),
    layer: rect(78, 1198, 235, 0),
    top: rect(799, 468, 239, 0),
    bottom: rect(803, 605, 232, 0),
    shoes: rect(828, 1197, 208, 0),
    onePiece: rect(793, 504, 242, 0),
  };
  const order: Slot[] = ["bottom", "layer", "top", "onePiece", "bag", "shoes"];
  const hero = req.look.heroItemId;
  order.sort((a, b) => Number(req.look.slots[a] === hero) - Number(req.look.slots[b] === hero));
  const placed = new Map<string, { slot: Slot; box: Rect }>();
  for (const slot of order) {
    const id = req.look.slots[slot];
    const item = id && req.items.find((i) => i.id === id);
    if (!item || !item.image) continue;
    const cut = await garment(item.image, slot),
      region = groups[slot];
    const scale = Math.min(region.w / cut.width, region.h / cut.height);
    const w = cut.width * scale,
      h = cut.height * scale;
    const box = rect(region.x + (region.w - w) / 2, region.y + (region.h - h) / 2, w, h);
    ctx.drawImage(cut, box.x, box.y, w, h);
    placed.set(item.id, { slot, box });
  }
  for (const n of notes) {
    const p = placed.get(n.itemId);
    if (p) note(ctx, n.text, margins[p.slot], p.box, p.slot);
  }
  return page;
}

export async function photoLayout(req: CardRequest, notes: { itemId: string; text: string }[]) {
  return (await compose(req, notes)).toDataURL("image/jpeg", 0.9);
}

/** The default share card uses local garment data. It needs no model call. */
export async function photoCard(req: CardRequest): Promise<Blob> {
  const slots = req.look.slots;
  const priority = [req.look.heroItemId, slots.top, slots.onePiece, slots.layer, slots.bag, slots.shoes, slots.bottom];
  const notes = [...new Set(priority)]
    .flatMap((id) => {
      const item = id && req.items.find((i) => i.id === id);
      if (!item) return [];
      const colour = item.visual?.colorName || item.visual?.primaryColor;
      const kind = item.subcategory || item.category;
      const label = [colour, kind]
        .filter((word) => word && word !== "unknown")
        .map((word) => word!.replace(/_/g, " "))
        .join(" ");
      return [{ itemId: item.id, text: label || item.name }];
    })
    .slice(0, 4);
  const art = await compose(req, notes);
  const page = canvas(W, CARD_H),
    ctx = page.getContext("2d")!;
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, W, CARD_H);
  ctx.drawImage(art, 0, 0);
  for (const { svg, left, top } of footerLayers(req.palette ?? [])) {
    const layer = new Image();
    layer.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    await layer.decode();
    ctx.drawImage(layer, left, top);
  }
  return new Promise((resolve, reject) =>
    page.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Photo card export failed"))), "image/png"),
  );
}
