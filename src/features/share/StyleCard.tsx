import { blobToJpeg } from "../../lib/image";
import { swatchHex } from "../../../shared/garmentPixels.ts";
import { footerLayers } from "../../../server/lib/cardLayout.ts";
import { useEffect, useMemo, useRef, useState } from "react";
import { SLOTS, type Look } from "../../../shared/contracts.ts";
import { db, dataUrlToBlob, type ClosetItem } from "../../db/db";
import { useLive } from "../../db/useLive";
import { editorialCard, type CardRequest } from "../../lib/api";
import { getCutout } from "../../lib/cutout";
import { layoutFor } from "../../components/Board";
import { HANGER_OUTLINE } from "../../components/hangerPath";
import { Icon, IconButton } from "../../components/Icon";
import { StillHanger } from "../../components/Rail";

const privateSite = import.meta.env.MODE === "sites";
const W = 1080;
const H = privateSite ? 1500 : 1350;
const INK = "#302B26";
const CANVAS = "#FAF9F6";
const PANEL = "#F2F0ED";
const BLUSH = "#E9B9C5";

/** Export the same framed garment photos used by the outfit editor. */
async function renderCard(look: Look, items: ClosetItem[]): Promise<Blob> {
  await Promise.allSettled([
    document.fonts.load('italic 500 92px "Cormorant Garamond"'),
    document.fonts.load('500 46px "Cormorant Garamond"'),
    document.fonts.load(privateSite ? '600 48px "Wearly Hand"' : '600 46px "Caveat"'),
  ]);
  const byId = new Map(items.map((item) => [item.id, item]));

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext("2d")!;
  c.fillStyle = CANVAS;
  c.fillRect(0, 0, W, H);

  let size = privateSite ? 80 : 96;
  c.font = `italic 500 ${size}px "Cormorant Garamond", Georgia, serif`;
  while (c.measureText(look.title).width > 916 && size > 42) {
    size -= 4;
    c.font = `italic 500 ${size}px "Cormorant Garamond", Georgia, serif`;
  }
  const baseline = privateSite ? 110 : 168;
  if (!privateSite) {
    const tw = c.measureText(look.title).width;
    c.strokeStyle = BLUSH;
    c.lineWidth = size * 0.34;
    c.lineCap = "round";
    c.beginPath();
    c.moveTo(80, baseline - size * 0.16);
    c.bezierCurveTo(
      72 + tw * 0.3,
      baseline - size * 0.27,
      72 + tw * 0.7,
      baseline - size * 0.06,
      76 + tw,
      baseline - size * 0.2,
    );
    c.stroke();
  }
  c.fillStyle = INK;
  c.textAlign = privateSite ? "center" : "left";
  c.fillText(look.title, privateSite ? W / 2 : 72, baseline, 916);
  c.textAlign = "left";

  // The private grid matches the framed 4:5 outfit board, including its gutters.
  const bx = 72,
    bw = W - 2 * bx;
  const by = privateSite ? 138 : 232;
  const bh = privateSite ? (bw * 5) / 4 : 850;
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
    c.translate(72, privateSite ? 1342 : 1146);
    c.rotate(-0.035);
    c.font = privateSite ? '600 48px "Wearly Hand", Georgia, serif' : '600 48px "Caveat"';
    c.fillStyle = INK;
    c.fillText(note.toLowerCase(), 0, 0);
    c.restore();
  }
  if (privateSite) {
    for (const { svg, left, top } of footerLayers(swatches.map(swatchHex))) {
      const layer = new Image();
      layer.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
      await layer.decode();
      c.drawImage(layer, left, top);
    }
  } else {
    const fy = H - 118;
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
    c.font = `500 ${fs}px "Cormorant Garamond", Georgia, serif`;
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
  }

  return new Promise((res, rej) =>
    canvas.toBlob((b) => (b ? res(b) : rej(new Error("render failed"))), "image/png"),
  );
}

type Illustration = { blob: Blob; checked: boolean };
const drawn = new Map<string, Illustration>();

/** Submit each selected catalogue photograph at its original aspect ratio. */
async function requestForLook(look: Look, rows: ClosetItem[]): Promise<CardRequest> {
  const items: CardRequest["items"] = [];
  const palette: string[] = [];
  for (const item of rows) {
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
      },
      image: await blobToJpeg(item.image),
    });
  }
  const slots = Object.fromEntries(SLOTS.map((s) => [s, look.slots[s] ?? null]));
  return {
    look: {
      title: look.title.slice(0, 80),
      mood: look.mood?.slice(0, 120),
      rationale: look.rationale?.slice(0, 600),
      heroItemId: look.heroItemId ?? null,
      slots,
    },
    items,
    palette: palette.filter((h) => /^#[0-9A-F]{6}$/.test(h)),
  };
}

function useDownload(blob: Blob | undefined, name: string) {
  const [download, setDownload] = useState<{ blob: Blob; url: string; file: File }>();
  useEffect(() => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    setDownload({ blob, url, file: new File([blob], name, { type: blob.type }) });
    return () => URL.revokeObjectURL(url);
  }, [blob, name]);
  return download?.blob === blob && download?.file.name === name ? download : undefined;
}

type CardProps = { look: Look; onClose: () => void; startIllustration?: boolean };
export function StyleCard({ look, onClose, startIllustration }: CardProps) {
  const firstKey = useRef<string | undefined>(undefined);
  const rows = useLive(
    () => db.items.bulkGet(SLOTS.map((s) => look.slots[s]).filter((id): id is string => !!id)),
    [look],
  );
  const items = useMemo(() => rows?.filter((item): item is ClosetItem => !!item), [rows]);
  if (!items || items.length !== rows?.length)
    return (
      <div className="step" role="dialog" aria-label="Style Card">
        <div className="step-inner">
          <div className="bar">
            <IconButton name="back" label="Back" onClick={onClose} />
          </div>
          <p className="status">{rows ? "A piece is no longer in your closet." : "Opening your outfit grid…"}</p>
        </div>
      </div>
    );
  const key = JSON.stringify([
    look.title,
    look.heroItemId,
    look.mood,
    look.slots,
    ...items.map((i) => [i.id, i.name, i.photoRevision ?? 0, i.image.size]),
  ]);
  firstKey.current ??= key;
  return (
    <CardView
      startIllustration={startIllustration && firstKey.current === key}
      key={key}
      cacheKey={key}
      look={look}
      items={items}
      onClose={onClose}
    />
  );
}

function CardView({
  look,
  items,
  cacheKey,
  onClose,
  startIllustration,
}: CardProps & { items: ClosetItem[]; cacheKey: string }) {
  const [grid, setGrid] = useState<Blob>();
  const [art, setArt] = useState<Illustration | undefined>(() => drawn.get(cacheKey));
  const [showArt, setShowArt] = useState((!privateSite || !!startIllustration) && drawn.has(cacheKey));
  const [drawing, setDrawing] = useState(false);
  const [error, setError] = useState("");
  const [gridError, setGridError] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const slug =
    look.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "look";
  const gridFile = useDownload(grid, `${slug}-wearly-grid.png`);
  const artFile = useDownload(art?.blob, `${slug}-wearly-${privateSite ? "magazine" : "illustration"}.jpg`);
  const card = showArt ? artFile : gridFile;
  const canShare = !!card && navigator.canShare?.({ files: [card.file] });

  useEffect(() => {
    let live = true;
    renderCard(look, items)
      .then((blob) => {
        if (live) setGrid(blob);
      })
      .catch(() => {
        if (live) setGridError(true);
      });
    return () => {
      live = false;
    };
  }, [look, items]);

  const progressText = privateSite ? "Composing your magazine page…" : "Illustrating your outfit…";

  async function illustrate() {
    if (pending.current) return;
    const ctrl = new AbortController();
    pending.current = ctrl;
    setDrawing(true);
    setError("");
    try {
      const req = await requestForLook(look, items);
      if (ctrl.signal.aborted) return;
      const result = await editorialCard(req, ctrl.signal);
      const made = { blob: await dataUrlToBlob(result.image), checked: (result.meta?.passedChecks ?? 0) > 0 };
      if (!ctrl.signal.aborted) {
        drawn.set(cacheKey, made);
        setArt(made);
        setShowArt(true);
      }
    } catch {
      if (!ctrl.signal.aborted)
        setError(privateSite
          ? "The magazine page didn’t finish. You can try again or save your outfit grid."
          : "The illustration didn’t finish. You can try again or save your outfit grid.");
    } finally {
      if (pending.current === ctrl) {
        pending.current = null;
        setDrawing(false);
      }
    }
  }
  useEffect(() => {
    if ((!privateSite || startIllustration) && !drawn.has(cacheKey)) void illustrate();
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [cacheKey]);

  return (
    <div className="step" role="dialog" aria-modal="true" aria-label="Style Card">
      <div className="step-inner">
        <div className="bar">
          <IconButton name="back" label="Back" onClick={onClose} size={17} />
          {privateSite && <span className="meta">{showArt ? "Magazine page" : "Outfit grid"}</span>}
        </div>
        <div className="step-body card-body">
          {!card && !gridError && (
            <p className="status" role="status">
              {drawing ? progressText : "Opening your outfit grid…"}
            </p>
          )}
          {gridError && !card && (
            <div className="notice">
              <StillHanger />
              <p className="empty-line">Couldn’t open the outfit grid.</p>
            </div>
          )}
          {card && (
            <figure className={`card-fig${drawing ? " sketching" : ""}`}>
              <img
                className={`card-img${privateSite || showArt ? " card-editorial" : ""}`}
                src={card.url}
                alt={`${showArt ? (privateSite ? "Photo magazine page" : "Illustration") : "Photo grid"} for ${look.title}`}
              />
              {drawing && (
                <figcaption className="sketch-note" role="status">
                  {progressText}
                </figcaption>
              )}
            </figure>
          )}
        </div>
        {error && (
          <p className="meta card-note" role="status">
            {error}
          </p>
        )}
        {privateSite && showArt && art && !art.checked && (
          <p className="meta card-note">Check the title and notes against your outfit grid.</p>
        )}
        <div className="step-foot card-foot">
          {privateSite && !drawing && (!art || showArt) && (
            <button type="button" className="quiet" onClick={() => void illustrate()}>
              {showArt ? "Create another page" : "Create magazine page"}
            </button>
          )}
          {privateSite && art && !drawing && (
            <button
              type="button"
              className="quiet"
              onClick={() => {
                setError("");
                setShowArt(!showArt);
              }}
            >
              {showArt ? "View outfit grid" : "View magazine page"}
            </button>
          )}
          {!privateSite && !drawing && (
            <IconButton name="rotate" label="Sketch another version" size={20} onClick={() => void illustrate()} />
          )}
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
      </div>
    </div>
  );
}
