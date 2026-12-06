import { swatchHex } from "../../../shared/garmentPixels.ts";
import { useEffect, useState } from "react";
import { SLOTS, type Look } from "../../../shared/contracts.ts";
import { db } from "../../db/db";
import { editorialCard, type CardRequest } from "../../lib/api";
import { dataUrlToBlob } from "../../db/db";
import { getCutout } from "../../lib/cutout";
import { layoutFor } from "../../components/Board";
import { HANGER_OUTLINE } from "../../components/hangerPath";
import { Icon, IconButton } from "../../components/Icon";
import { StillHanger } from "../../components/Rail";

const W = 1080;
const H = 1350;
const INK = "#302B26";
const CANVAS = "#FAF9F6";
const PANEL = "#F2F0ED";
const BLUSH = "#E9B9C5";

/**
 * The Diary Edit is built from the look's real garment images.
 * No image model is involved, so every piece on the card is exactly the piece in the closet.
 */
async function renderCard(look: Look): Promise<Blob> {
  if (privateSite) {
    const { photoCard } = await import("./photoLayout");
    return photoCard(await requestForLook(look, { localNotes: true }));
  }
  await Promise.all([
    document.fonts.load('italic 500 92px "Cormorant Garamond"'),
    document.fonts.load('500 46px "Cormorant Garamond"'),
    document.fonts.load('600 46px "Caveat"'),
  ]);
  const ids = SLOTS.map((s) => look.slots[s]).filter(Boolean) as string[];
  const items = await db.items.bulkGet(ids);
  const byId = new Map(items.filter(Boolean).map((i) => [i!.id, i!]));

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext("2d")!;
  c.fillStyle = CANVAS;
  c.fillRect(0, 0, W, H);

  // Title over a blush marker stroke
  let size = 96;
  c.font = `italic 500 ${size}px "Cormorant Garamond"`;
  while (c.measureText(look.title).width > 900 && size > 56) {
    size -= 4;
    c.font = `italic 500 ${size}px "Cormorant Garamond"`;
  }
  const tw = c.measureText(look.title).width;
  const baseline = 168;
  c.strokeStyle = BLUSH;
  c.lineWidth = size * 0.34;
  c.lineCap = "round";
  c.beginPath();
  c.moveTo(80, baseline - size * 0.16);
  c.bezierCurveTo(72 + tw * 0.3, baseline - size * 0.27, 72 + tw * 0.7, baseline - size * 0.06, 76 + tw, baseline - size * 0.2);
  c.stroke();
  c.fillStyle = INK;
  c.textBaseline = "alphabetic";
  c.fillText(look.title, 72, baseline);

  // Outfit board: the same layout as in the app
  const bx = 72;
  const by = 232;
  const bw = 936;
  const bh = 850;
  const layout = layoutFor(look.slots);
  const swatches: string[] = [];
  for (const s of SLOTS) {
    const id = look.slots[s];
    const region = layout[s];
    const item = id ? byId.get(id) : undefined;
    if (!item || !region) continue;
    const cut = await getCutout(item);
    swatches.push(cut.colour);
    const [x, y, w, h] = region;
    const px = bx + x * bw;
    const py = by + y * bh;
    const pw = w * bw;
    const ph = h * bh;
    c.fillStyle = cut.bg || PANEL;
    c.beginPath();
    c.roundRect(px, py, pw, ph, 8);
    c.fill();
    const pad = 0.06;
    const scale = Math.min((pw * (1 - pad * 2)) / cut.width, (ph * (1 - pad * 2)) / cut.height);
    const dw = cut.width * scale;
    const dh = cut.height * scale;
    c.save();
    c.beginPath();
    c.roundRect(px, py, pw, ph, 8);
    c.clip();
    c.drawImage(cut.canvas, px + (pw - dw) / 2, py + (ph - dh) / 2, dw, dh);
    c.restore();
  }

  // Footer: a handwritten note, the outfit's colours, the signature
  if (look.mood) {
    const note = look.mood.length > 34 ? look.mood.slice(0, 33).trimEnd() + "…" : look.mood;
    c.save();
    c.translate(72, 1146);
    c.rotate(-0.035);
    c.font = '600 48px "Caveat"';
    c.fillStyle = INK;
    c.fillText(note.toLowerCase(), 0, 0);
    c.restore();
  }
  const fy = 1232;
  swatches.slice(0, 5).forEach((col, i) => {
    c.beginPath();
    c.arc(96 + i * 62, fy, 24, 0, Math.PI * 2);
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

const sig = (look: Look) => JSON.stringify([look.title, look.heroItemId ?? null, ...SLOTS.map(s => look.slots[s] ?? null)]);
/** Editorial cards already drawn in this visit, so reopening a look does not draw it again. */
type Illustration = { blob: Blob; checked: boolean; photoLayout: boolean };
const drawn = new Map<string, Illustration>();
const privateSite = import.meta.env.MODE === "sites";

async function blobToJpeg(blob: Blob, maxEdge = 1024): Promise<string> {
  const bmp = await createImageBitmap(blob);
  const k = Math.min(1, maxEdge / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * k);
  canvas.height = Math.round(bmp.height * k);
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return canvas.toDataURL("image/jpeg", 0.88);
}
/** Use the same references, palette and hero for the local photo card and the optional AI rendering. */
async function requestForLook(look: Look, { localNotes = false } = {}): Promise<CardRequest> {
  const ids = SLOTS.map((s) => look.slots[s]).filter(Boolean) as string[];
  const rows = (await db.items.bulkGet(ids)).filter(Boolean);
  if (rows.length !== ids.length) throw new Error("A piece in this look is no longer in the closet");
  const items: CardRequest["items"] = [];
  const palette: string[] = [];
  for (const row of rows) {
    const item = row!;
    palette.push(swatchHex((await getCutout(item)).colour));
    items.push({
      id: item.id,
      name: item.name.slice(0, 120),
      category: item.category,
      subcategory: item.subcategory,
      visual: {
        primaryColor: item.visual.primaryColor,
        colorName: item.visual.colorName ?? null,
        pattern: item.visual.pattern,
        silhouette: item.visual.silhouette ?? null,
        ...(localNotes && { details: item.visual.details }),
      },
      image: await blobToJpeg(item.image),
    });
  }
  const slots = Object.fromEntries(SLOTS.map((s) => [s, look.slots[s] ?? null]));
  return {
    look: {
      title: look.title.slice(0, 80), mood: look.mood?.slice(0, 120), rationale: look.rationale?.slice(0, 600),
      heroItemId: look.heroItemId ?? null, slots,
    },
    items,
    palette: palette.filter((h) => /^#[0-9A-F]{6}$/.test(h)),
  };
}

async function drawEditorial(look: Look, signal: AbortSignal): Promise<Illustration> {
  const card = await editorialCard(await requestForLook(look), signal);
  return { blob: await dataUrlToBlob(card.image), checked: (card.meta?.passedChecks ?? 0) > 0, photoLayout: Boolean(card.meta?.photoLayouts) };
}

type Kind = "diary" | "editorial";

export function StyleCard({ look, onClose }: { look: Look; onClose: () => void }) {
  const [cards, setCards] = useState<Partial<Record<Kind, { url: string; file: File }>>>({});
  const [kind, setKind] = useState<Kind>("diary");
  const [failed, setFailed] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [editorialNote, setEditorialNote] = useState("");
  const [run, setRun] = useState(0);
  const slug = look.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "look";

  useEffect(() => {
    let url: string | null = null;
    let live = true;
    renderCard(look)
      .then((blob) => {
        if (!live) return;
        url = URL.createObjectURL(blob);
        setCards((c) => ({ ...c, diary: { url: url!, file: new File([blob], `${slug}-wearly.png`, { type: "image/png" }) } }));
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [look, slug]);

  useEffect(() => {
    let url: string | null = null;
    let live = true;
    const ctrl = new AbortController();
    const key = sig(look);
    const show = ({ blob, checked, photoLayout }: Illustration) => {
      setEditorialNote(photoLayout ? "Made with your original garment photos." : checked ? "" : "Check the illustration against your pieces before sharing.");
      url = URL.createObjectURL(blob);
      setCards((c) => ({ ...c, editorial: { url: url!, file: new File([blob], `${slug}-wearly-editorial.jpg`, { type: blob.type || "image/jpeg" }) } }));
      // Bring the new card forward unless the person has already picked which one to look at.
      setKind("editorial");
    };
    const cached = run === 0 ? drawn.get(key) : undefined;
    if (cached) {
      show(cached);
      return () => { if (url) URL.revokeObjectURL(url); };
    }
    if (privateSite && run === 0) return;
    setEditorialNote("");
    setDrawing(true);
    drawEditorial(look, ctrl.signal)
      .then((blob) => {
        drawn.set(key, blob);
        if (live) show(blob);
      })
      .catch(() => { if (live && privateSite) setEditorialNote("The illustration did not finish. Your photo layout is ready to save."); })
      .finally(() => {
        if (live) setDrawing(false);
      });
    return () => {
      live = false;
      ctrl.abort();
    };
  }, [look, slug, run]);

  const card = cards[kind] ?? cards.diary;
  const canShare = Boolean(card && navigator.canShare?.({ files: [card.file] }));

  return (
    <div className="step" role="dialog" aria-modal="true" aria-label="Style Card">
      <div className="step-inner">
        <div className="bar">
          <IconButton name="back" label="Back" onClick={onClose} size={17} />
        </div>
        <div className="step-body card-body">
          {failed && !card && (
            <div className="notice">
              <StillHanger />
              <p className="empty-line">We couldn't create the image.</p>
            </div>
          )}
          {card && (
            <figure className={`card-fig${drawing ? " sketching" : ""}`}>
              <img key={card.url} className={`card-img card-${privateSite ? "editorial" : cards[kind] ? kind : "diary"}`} src={card.url} alt={`Style Card for ${look.title}`} />
              {/* One card: your pieces are laid out at once, then Wearly's hand-drawn page settles in over them. */}
              {drawing && (
                <figcaption className="sketch-note" role="status">
                  Wearly is sketching your page…
                </figcaption>
              )}
            </figure>
          )}
        </div>
        {privateSite && editorialNote && <p className="meta card-note" role="status">{editorialNote}</p>}
        {card && (
          <div className="step-foot card-foot">
            {privateSite && !drawing && (
              <button type="button" className="quiet" onClick={() => setRun(n => n + 1)}>
                {cards.editorial ? "Illustrate again" : "Illustrate this look"}
              </button>
            )}
            {privateSite && cards.editorial && cards.diary && !drawing && (
              <button type="button" className="quiet" onClick={() => setKind(kind === "diary" ? "editorial" : "diary")}>
                {kind === "diary" ? "See illustration" : "See photos"}
              </button>
            )}
            {!privateSite && !drawing && (
              <IconButton name="rotate" label="Sketch another version" size={20} onClick={() => setRun((n) => n + 1)} />
            )}
            <a className="ico" href={card.url} download={card.file.name} aria-label="Save image">
              <Icon name="download" size={22} />
            </a>
            {canShare && (
              <IconButton
                name="share"
                label="Share"
                size={22}
                onClick={() => navigator.share({ files: [card.file], title: look.title }).catch(() => {})}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
