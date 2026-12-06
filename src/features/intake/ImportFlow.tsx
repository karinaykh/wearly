import { StrapRepair } from "../closet/StrapRepair";
import { Tidying } from "../../components/Tidying";
import { doneTidying, markTidying } from "../../lib/tidying";
import { useEffect, useRef, useState } from "react";
import { CATEGORIES, type Category, type DetectedItem } from "../../../shared/contracts.ts";
import { analysePhoto, ApiFailure } from "../../lib/api";
import { prepareUpload, rotateDataUrl, scaleDataUrl } from "../../lib/image";
import { db, dataUrlToBlob, newItemId } from "../../db/db";
import { Rail, StillHanger } from "../../components/Rail";
import { Act, Icon, IconButton } from "../../components/Icon";
import { enhance, type EnhanceResult } from "../../lib/enhance";

const privateSite = import.meta.env.MODE === "sites";
const clipped = (item: DetectedItem) =>
  item.edgeContact || item.visibility === "partial" || item.reviewReasons.includes("cropped_by_frame");

type Candidate = DetectedItem & {
  key: string;
  selected: boolean;
  crop: string;
  sourcePhoto?: Blob;
  repaired?: boolean;
  tidy: "pending" | "done" | "kept";
};

type Stage =
  | { kind: "working"; preview: string | null }
  | { kind: "review"; candidates: Candidate[] }
  | { kind: "notice"; line: string };

const REASON_COPY: Record<string, string> = {
  subcategory_uncertain: "Check the type",
  category_uncertain: "Check the category",
  colour_uncertain: "Check the colour",
  partial_visibility: "Partly hidden",
  cropped_by_frame: "May be cut off",
  item_overlap: "Overlaps another piece",
  ambiguous_boundary: "Check the crop",
  shoe_pair_uncertain: "Check the pair",
  orientation_uncertain: "Check the rotation",
  low_image_quality: "Photo is unclear",
};

const CATEGORY_LABEL: Record<Category, string> = {
  tops: "Top",
  bottoms: "Bottom",
  dresses: "Dress",
  layers: "Layer",
  shoes: "Shoes",
  bags: "Bag",
  accessories: "Accessory",
  other: "Other",
  unknown: "Not sure",
};

function flag(c: Candidate): string | null {
  if (c.edgeContact || c.reviewReasons.includes("cropped_by_frame")) return "May be cut off";
  for (const r of c.reviewReasons) if (REASON_COPY[r]) return REASON_COPY[r];
  return null;
}

/** Up to four photos in, reviewed pieces out. Nothing is saved until the person confirms. */
export function ImportFlow({
  files,
  hint,
  onClose,
  onAdded,
  onRetry,
}: {
  files: File[];
  hint?: string;
  onClose: () => void;
  onAdded: (count: number) => void;
  onRetry: () => void;
}) {
  const [stage, setStage] = useState<Stage>({ kind: "working", preview: null });
  const [elapsed, setElapsed] = useState(0);
  const [saving, setSaving] = useState(false);
  const started = useRef(Date.now());
  const tidying = useRef(new Map<string, Promise<EnhanceResult | null>>());

  useEffect(() => {
    const abort = new AbortController();
    // Show the person's photo straight away; shrinking it for upload can take a moment.
    const url = URL.createObjectURL(files[0]);
    setStage({ kind: "working", preview: url });
    (async () => {
      try {
        // Each photo is read on its own, at the same time; one unreadable photo does not lose the others.
        const results = await Promise.allSettled(
          files.map(async (f) => {
            const source = await prepareUpload(f);
            const result = await analysePhoto(source, hint, abort.signal);
            return { source, items: result.items };
          }),
        );
        const found = results.flatMap((r, p) =>
          r.status === "fulfilled"
            ? r.value.items.map((item, i) => ({ item, source: r.value.source, key: `${p}-${i}` }))
            : [],
        );
        if (found.length === 0) {
          const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
          if (failed) throw failed.reason;
          setStage({ kind: "notice", line: "We couldn't spot any wardrobe pieces." });
          return;
        }
        if (abort.signal.aborted) return;
        const candidates: Candidate[] = found.map(({ item, source, key }) => ({
          ...item,
          key,
          selected: true,
          crop: item.image,
          sourcePhoto: privateSite ? source : undefined,
          tidy: privateSite && item.category === "bags" && clipped(item) ? "kept" : "pending",
        }));
        setStage({ kind: "review", candidates });
        // Tidy each piece into a clean catalogue image while the person reviews. A failure keeps the crop.
        for (const c of candidates) {
          if (c.tidy !== "pending") continue;
          const job = enhance({
            image: c.image,
            name: c.name,
            category: c.category,
            subcategory: c.subcategory,
            reference: c.category === "bags" ? c.sourcePhoto : undefined,
          })
            .then((r) => {
              patch(c.key, { image: r.image, thumb: r.thumb, tidy: "done" });
              return r as EnhanceResult | null;
            })
            .catch(() => {
              patch(c.key, { tidy: "kept" });
              return null;
            });
          tidying.current.set(c.key, job);
        }
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
        setStage({
          kind: "notice",
          line: e instanceof ApiFailure ? "Your stylist needs a moment." : "This photo format isn't supported yet.",
        });
      }
    })();
    return () => {
      abort.abort();
      URL.revokeObjectURL(url);
    };
  }, [files, hint]);

  useEffect(() => {
    if (stage.kind !== "working") return;
    const t = setInterval(() => setElapsed(Math.round((Date.now() - started.current) / 1000)), 1000);
    return () => clearInterval(t);
  }, [stage.kind]);

  function patch(key: string, change: Partial<Candidate>) {
    setStage((s) =>
      s.kind === "review" ? { ...s, candidates: s.candidates.map((c) => (c.key === key ? { ...c, ...change } : c)) } : s,
    );
  }

  async function rotate(c: Candidate) {
    const image = await rotateDataUrl(c.image);
    patch(c.key, { image, thumb: await scaleDataUrl(image, 384, 512) });
  }

  async function confirm(candidates: Candidate[]) {
    const chosen = candidates.filter((c) => c.selected);
    if (chosen.length === 0 || saving) return;
    setSaving(true);
    try {
      const now = Date.now();
      const ids = chosen.map((c) => newItemId(c.category));
      const rows = await Promise.all(
        chosen.map(async (c, i) => ({
          id: ids[i],
          name: c.name.trim() || "Untitled piece",
          category: c.category,
          subcategory: c.subcategory,
          visual: c.visual,
          styling: c.styling,
          climate: c.climate,
          image: await dataUrlToBlob(c.image),
          thumb: await dataUrlToBlob(c.thumb),
          original: await dataUrlToBlob(c.crop),
          sourcePhoto: c.category === "bags" ? c.sourcePhoto : undefined,
          origin: "user" as const,
          representation: c.repaired ? ("repaired" as const) : c.tidy === "done" ? ("enhanced" as const) : ("crop" as const),
          partial: clipped(c),
          createdAt: now + i,
        })),
      );
      await db.items.bulkAdd(rows);
      // Pieces still being tidied are saved now and swap to the clean image when it arrives.
      chosen.forEach((c, i) => {
        if (c.tidy !== "pending") return;
        markTidying(ids[i]);
        void tidying.current
          .get(c.key)
          ?.then(async (r) => {
            if (!r) return;
            const image = await dataUrlToBlob(r.image),
              thumb = await dataUrlToBlob(r.thumb);
            await db.transaction("rw", db.items, async () => {
              const saved = await db.items.get(ids[i]);
              if (saved?.representation === "crop")
                await db.items.update(ids[i], {
                  image,
                  thumb,
                  representation: "enhanced",
                  photoRevision: (saved.photoRevision ?? 0) + 1,
                });
            });
          })
          .finally(() => doneTidying(ids[i]));
      });
      onAdded(rows.length);
    } catch {
      setSaving(false);
      setStage({ kind: "notice", line: "We couldn't save these pieces. Your closet is unchanged." });
    }
  }

  const chosen = stage.kind === "review" ? stage.candidates.filter((c) => c.selected).length : 0;

  return (
    <div className="step" role="dialog" aria-modal="true" aria-label="Add pieces from a photo">
      <div className="step-inner">
        <div className="bar">
          <span className="meta" aria-live="polite">
            {stage.kind === "review" && chosen < stage.candidates.length ? `${chosen} of ${stage.candidates.length}` : ""}
          </span>
          <IconButton name="close" label="Close" onClick={onClose} size={16} />
        </div>

        {stage.kind === "working" && (
          <>
            <div className="step-body finding">
              {stage.preview && (
                <span className={`finding-stack${files.length > 1 ? " finding-many" : ""}`}>
                  <img className="finding-photo" src={stage.preview} alt="Your photo" />
                  {files.length > 1 && <span className="tag">{files.length} photos</span>}
                </span>
              )}
              <Rail width={220} />
              <p className="status" role="status">
                {elapsed < 25 ? "Finding your pieces…" : "Still working…"} <span>{elapsed}s</span>
              </p>
            </div>
            <p className="meta disclosure">{import.meta.env.MODE === "sites" ? "Photos are sent to OpenAI to identify the pieces." : "Photos are sent to Google's Gemini to identify the pieces."}</p>
          </>
        )}

        {stage.kind === "notice" && (
          <div className="step-body notice">
            <StillHanger />
            <p className="empty-line">{stage.line}</p>
            <Act onClick={onRetry}>Try another photo</Act>
          </div>
        )}

        {stage.kind === "review" && (
          <>
            <div className="step-body">
              <h1 className="sr-only">Look what we found</h1>
              <ul className="grid">
                {stage.candidates.map((c, i) => {
                  const note = flag(c);
                  return (
                    <li
                      key={c.key}
                      className={`cand placed${c.selected ? "" : " cand-off"}`}
                      style={{ ["--i" as string]: Math.min(i, 8) }}
                    >
                      <div className="well">
                        {/* While the clean image is on its way the photo breathes; no badge. */}
                        <img
                          key={c.tidy}
                          className={`well-img swap-in${c.tidy === "pending" ? " tidying-img" : ""}`}
                          src={c.thumb}
                          alt={c.name}
                          aria-busy={c.tidy === "pending"}
                        />
                        {c.tidy === "pending" && <Tidying />}
                        <button
                          type="button"
                          className={`ico ico-sm cand-tick${c.selected ? " ico-on" : ""}`}
                          aria-label={c.selected ? `Leave out ${c.name}` : `Add ${c.name}`}
                          aria-pressed={c.selected}
                          onClick={() => patch(c.key, { selected: !c.selected })}
                        >
                          {c.selected && <Icon name="check" size={12} />}
                        </button>
                        <button
                          type="button"
                          className="ico ico-sm cand-rotate"
                          aria-label={`Rotate ${c.name}`}
                          onClick={() => rotate(c)}
                        >
                          <Icon name="rotate" size={16} />
                        </button>
                      </div>
                      <input
                        className="cand-name"
                        value={c.name}
                        aria-label="Name"
                        maxLength={60}
                        onChange={(e) => patch(c.key, { name: e.target.value })}
                      />
                      <p className="cand-facts">
                        <select
                          className="cand-cat"
                          value={c.category}
                          aria-label="Category"
                          onChange={(e) => patch(c.key, { category: e.target.value as Category })}
                        >
                          {CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {CATEGORY_LABEL[cat]}
                            </option>
                          ))}
                        </select>
                        {note && <span> · {note.toLowerCase()}</span>}
                      </p>
                      {privateSite &&
                        c.category === "bags" &&
                        c.tidy !== "pending" &&
                        (c.repaired ? (
                          <p className="meta">AI strap repair selected</p>
                        ) : (
                          <StrapRepair
                            crop={c.crop}
                            current={c.thumb}
                            source={c.sourcePhoto}
                            name={c.name}
                            subcategory={c.subcategory}
                            onUse={(r) =>
                              patch(c.key, {
                                image: r.image,
                                thumb: r.thumb,
                                tidy: "done",
                                repaired: true,
                                sourcePhoto: r.reference ?? c.sourcePhoto,
                              })
                            }
                          />
                        ))}
                    </li>
                  );
                })}
              </ul>
            </div>
            <div className="step-foot step-foot-end">
              <Act onClick={() => confirm(stage.candidates)} disabled={chosen === 0 || saving}>
                {saving ? "Adding…" : chosen === 0 ? "Choose a piece" : `Add ${chosen} ${chosen === 1 ? "piece" : "pieces"}`}
              </Act>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
