import { SLOTS, type Slot } from "../../../shared/contracts.ts";
import { measureGarment } from "../../../shared/garmentPixels.ts";
import { ART_H, CARD_H, CARD_W, footerLayers } from "../../../server/lib/cardLayout.ts";
import type { CardRequest } from "../../lib/api";
import { drawJournal, type CardNote, type GarmentPhoto } from "./journalLayout";
import handFont from "../../assets/Caveat.woff?url";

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
  const c = canvas(
    Math.max(1, Math.round(photo.naturalWidth * k)),
    Math.max(1, Math.round(photo.naturalHeight * k)),
  );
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

/** The downloadable photo card and the illustration guide share the same composition. */
async function compose(req: CardRequest, notes: CardNote[]) {
  await loadHandwriting();
  const page = canvas(CARD_W, ART_H),
    ctx = page.getContext("2d")!;
  const pieces: GarmentPhoto[] = [];
  for (const slot of SLOTS) {
    const index = req.items.findIndex((item) => item.id === req.look.slots[slot]);
    const item = req.items[index];
    if (!item?.image) continue;
    pieces.push({
      id: item.id,
      slot,
      cut: await garment(item.image, slot),
      swatch: req.palette?.[index],
      pattern: item.visual?.pattern,
    });
  }
  drawJournal(ctx, pieces, req.look.title, req.look.heroItemId, notes);
  ctx.globalCompositeOperation = "destination-over";
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, CARD_W, ART_H);
  return page;
}

export async function photoLayout(req: CardRequest, notes: CardNote[]) {
  return (await compose(req, notes)).toDataURL("image/jpeg", 0.9);
}

/** The default share card uses local garment data. It needs no model call. */
export async function photoCard(req: CardRequest): Promise<Blob> {
  const slots = req.look.slots;
  const priority = [
    req.look.heroItemId,
    slots.top,
    slots.onePiece,
    slots.layer,
    slots.bag,
    slots.shoes,
    slots.bottom,
  ];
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
  const page = canvas(CARD_W, CARD_H),
    ctx = page.getContext("2d")!;
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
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
