import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { editorialPage, PageNotice, savedEditorial } from "./editorialPage";
import { type Look } from "../../../shared/contracts.ts";
import { renderOotd } from "./ootdCard";
import { HangingOutfit } from "./HangingOutfit";
import { Act, IconButton } from "../../components/Icon";
import { StillHanger } from "../../components/Rail";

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
  // Two versions of one card. The OOTD is the look's own photos, ready at once; the Editorial is made on request.
  const [view, setView] = useState<"ootd" | "editorial">("ootd");
  const slug = look.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "look";
  const showing = view === "editorial" && editorial ? "editorial" : "diary";
  const image = showing === "editorial" ? editorial : grid;
  const waiting = drawing && view === "editorial";
  const kind = showing;

  useLayoutEffect(() => {
    const view = dialog.current!;
    view.showModal();
    // Opening a dialog focuses its first button, which draws a focus ring around Back on a phone.
    view.focus();
    return () => view.close();
  }, []);

  useEffect(() => {
    let live = true;
    renderOotd(look)
      .then(blob => { if (live) setGrid(blob); })
      .catch(() => { if (live) setGridFailed(true); });
    return () => { live = false; };
  }, [look]);

  // An Editorial made earlier for this look is offered without making it again.
  useEffect(() => {
    let live = true;
    void savedEditorial(look).then(blob => { if (live && blob) setEditorial(blob); });
    return () => { live = false; };
  }, [look]);

  useEffect(() => {
    if (run === 0) return;
    const ctrl = new AbortController();
    setError("");
    editorialPage(look, false, ctrl.signal, () => setDrawing(true))
      .then(blob => { if (!ctrl.signal.aborted) setEditorial(blob); })
      .catch(cause => {
        if (ctrl.signal.aborted) return;
        setError(cause instanceof PageNotice ? cause.message : "Couldn't get this look ready.");
        setEditorial(current => { if (!current) setView("ootd"); return current; });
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

  function make() {
    setView("editorial");
    setDrawing(true);
    setRun(n => n + 1);
  }

  function save() {
    if (!card) return;
    const link = document.createElement("a");
    link.href = card.url;
    link.download = card.file.name;
    link.click();
  }

  return (
    <dialog className="step style-card-dialog" ref={dialog} tabIndex={-1} aria-label="Style Card" onCancel={onClose}>
      <div className="step-inner">
        <div className="bar">
          <IconButton name="back" label="Back" onClick={onClose} size={17} />
          <div className="chips card-kinds" role="tablist" aria-label="Version">
            <button type="button" role="tab" className="chip" aria-selected={view === "ootd"} onClick={() => setView("ootd")}>
              OOTD
            </button>
            <button
              type="button"
              role="tab"
              className="chip"
              aria-selected={view === "editorial"}
              onClick={() => (editorial || drawing ? setView("editorial") : make())}
            >
              Editorial
            </button>
          </div>
          <span className="bar-balance" />
        </div>
        <div className="step-body card-body">
          {gridFailed && !card && !waiting && (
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
              <img key={card.url} className={`card-img card-${card.kind}`} src={card.url} alt={`${look.title}, ${card.kind === "editorial" ? "Editorial" : "OOTD"}`} />
            </figure>
          )}
        </div>
        {error && !waiting && <p className="meta card-note" role="status">{error}</p>}
        {card && !waiting && (
          <div className="step-foot step-foot-end">
            {/* One action. On a phone the share sheet also offers to save the image; without one, the image is saved. */}
            {canShare ? (
              <Act onClick={() => void navigator.share({ files: [card.file], title: look.title }).catch(() => {})}>Share</Act>
            ) : (
              <Act onClick={save}>Save</Act>
            )}
          </div>
        )}
      </div>
    </dialog>
  );
}
