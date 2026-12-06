import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { editorialPage, PageNotice } from "./editorialPage";
import { SLOTS, type Look } from "../../../shared/contracts.ts";
import { db } from "../../db/db";
import { getCutout } from "../../lib/cutout";
import { layoutFor } from "../../components/Board";
import { HangingOutfit } from "./HangingOutfit";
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
 * The Diary Edit: a deterministic 1080x1350 card built from the look's real garment images.
 * No image model is involved, so every piece on the card is exactly the piece in the closet.
 */
async function renderCard(look: Look): Promise<Blob> {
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

type CardFile = { url: string; file: File; kind: "diary" | "editorial" };

export function StyleCard({ look, onClose }: { look: Look; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [grid, setGrid] = useState<Blob | null>(null);
  const [editorial, setEditorial] = useState<Blob | null>(null);
  const [card, setCard] = useState<CardFile | null>(null);
  const [gridFailed, setGridFailed] = useState(false);
  const [error, setError] = useState("");
  const [drawing, setDrawing] = useState(false);
  const [run, setRun] = useState(0);
  const slug = look.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "look";
  // The photo grid is only the fallback: it appears if the page could not be made, never while it is being made.
  const image = editorial ?? (error ? grid : null);
  const waiting = drawing;
  const kind = editorial ? "editorial" : "diary";

  useLayoutEffect(() => {
    const view = dialog.current!;
    view.showModal();
    return () => view.close();
  }, []);

  useEffect(() => {
    let live = true;
    renderCard(look)
      .then(blob => { if (live) setGrid(blob); })
      .catch(() => { if (live) setGridFailed(true); });
    return () => { live = false; };
  }, [look]);

  useEffect(() => {
    const ctrl = new AbortController();
    setError("");
    editorialPage(look, run > 0, ctrl.signal, () => setDrawing(true))
      .then(blob => { if (!ctrl.signal.aborted) setEditorial(blob); })
      .catch(cause => {
        if (!ctrl.signal.aborted) setError(cause instanceof PageNotice ? cause.message : "Couldn't get this look ready.");
      })
      .finally(() => { if (!ctrl.signal.aborted) setDrawing(false); });
    return () => ctrl.abort();
  }, [look, run]);

  useLayoutEffect(() => {
    if (!image) return setCard(null);
    const url = URL.createObjectURL(image);
    const name = kind === "editorial" ? `${slug}-wearly-editorial.jpg` : `${slug}-wearly.png`;
    setCard({ kind, url, file: new File([image], name, { type: image.type }) });
    return () => URL.revokeObjectURL(url);
  }, [image, kind, slug]);

  const canShare = Boolean(card && navigator.canShare?.({ files: [card.file] }));

  function redraw() {
    setDrawing(true);
    setRun(n => n + 1);
  }

  return (
    <dialog className="step style-card-dialog" ref={dialog} aria-label="Style Card" onCancel={onClose}>
      <div className="step-inner">
        <div className="bar">
          <IconButton name="back" label="Back" onClick={onClose} size={17} />
        </div>
        <div className="step-body card-body">
          {gridFailed && error && !card && !waiting && (
            <div className="notice">
              <StillHanger />
              <p className="empty-line">We couldn't create the image.</p>
            </div>
          )}
          {waiting && (
            <div className="card-wait">
              <HangingOutfit look={look} />
              <p className="sketch-note" role="status">
                Getting your look ready…
              </p>
            </div>
          )}
          {card && !waiting && (
            <figure className="card-fig">
              <img key={card.url} className={`card-img card-${card.kind}`} src={card.url} alt={`Style Card for ${look.title}`} />
            </figure>
          )}
        </div>
        {error && !waiting && <p className="meta card-note" role="status">{error}</p>}
        {(card || error) && !waiting && (
          <div className="step-foot card-foot">
            <IconButton name="rotate" label="Make another version" size={20} onClick={redraw} />
            {card && (
              <a className="ico" href={card.url} download={card.file.name} aria-label="Save image">
                <Icon name="download" size={22} />
              </a>
            )}
            {card && canShare && (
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
    </dialog>
  );
}
