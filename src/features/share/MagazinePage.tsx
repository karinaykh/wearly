import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { SLOTS, type Look } from "../../../shared/contracts.ts";
import { IconButton } from "../../components/Icon";
import { db, dataUrlToBlob, type ClosetItem } from "../../db/db";
import { useLive } from "../../db/useLive";
import { ApiFailure, editorialCard } from "../../lib/api";
import { outfitReferences } from "./outfitReferences";

export function magazineKey(look: Look, byId: Map<string, ClosetItem>) {
  const photos = SLOTS.map(slot => {
    const id = look.slots[slot];
    const item = id ? byId.get(id) : undefined;
    return item ? [item.id, item.name, item.photoRevision ?? 0, item.image.size] : id ?? null;
  });
  return JSON.stringify([look.title, look.mood, look.rationale, photos]);
}

const pending = new Map<string, Promise<Blob>>();

function getOrGenerate(key: string, look: Look, items: ClosetItem[]): Promise<Blob> {
  const existing = pending.get(key);
  if (existing) return existing;
  const generate = async () => {
    const cached = await db.magazinePages.get(key);
    if (cached) return cached.image;
    const image = await dataUrlToBlob(await editorialCard(await outfitReferences(look, items)));
    await db.magazinePages.put({ key, image });
    return image;
  };
  // Reopening the look, or opening it in another tab, can join an outstanding generation.
  const job = (navigator.locks ? navigator.locks.request("wearly-magazine:" + key, generate) : generate())
    .finally(() => pending.delete(key));
  pending.set(key, job);
  return job;
}

export function MagazineAction({ cacheKey, look, byId }: {
  cacheKey: string; look: Look; byId: Map<string, ClosetItem>;
}) {
  const cached = useLive(() => db.magazinePages.get(cacheKey).then(row => row?.image ?? null), [cacheKey]);
  const [page, setPage] = useState<Blob | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function open() {
    if (cached) { setPage(cached); return; }
    if (busy || cached === undefined) return;
    const pieces: ClosetItem[] = [];
    for (const slot of SLOTS) {
      const id = look.slots[slot];
      if (!id) continue;
      const item = byId.get(id);
      if (!item) { setError("One piece was removed. Swap it before generating a page."); return; }
      pieces.push(item);
    }
    setBusy(true);
    setError("");
    try {
      const image = await getOrGenerate(cacheKey, look, pieces);
      if (mounted.current) setPage(image);
    } catch (e) {
      if (mounted.current) setError(e instanceof ApiFailure ? e.message : "Couldn’t save this magazine page. Please try again.");
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <div className="magazine-action">
      <IconButton
        name="magazine"
        label={busy ? "Generating magazine page…" : cached ? "View magazine page" : "Generate magazine page"}
        disabled={busy || cached === undefined}
        busy={busy}
        onClick={open}
        size={22}
      />
      {error && <p className="meta" role="status">{error}</p>}
      {page && createPortal(<MagazinePage image={page} title={look.title} onClose={() => setPage(null)} />, document.body)}
    </div>
  );
}

function MagazinePage({ image, title, onClose }: { image: Blob; title: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [url, setUrl] = useState("");
  const [notice, setNotice] = useState("");
  const file = useMemo(() => {
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "outfit";
    return new File([image], slug + "-wearly.jpg", { type: image.type });
  }, [image, title]);
  useLayoutEffect(() => {
    const view = dialog.current!;
    const src = URL.createObjectURL(image);
    setUrl(src);
    view.showModal();
    return () => { view.close(); URL.revokeObjectURL(src); };
  }, [image]);

  async function share() {
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title }); return; }
      catch (e) { if (e instanceof Error && e.name === "AbortError") return; }
    }
    const download = document.createElement("a");
    download.href = url;
    download.download = file.name;
    download.click();
    setNotice("Image downloaded for sharing.");
  }

  return (
    <dialog className="step magazine-dialog" ref={dialog} aria-label="Magazine page" onCancel={onClose}>
      <div className="step-inner">
        <div className="bar"><IconButton name="back" label="Back to outfit" onClick={onClose} size={17} /></div>
        <div className="step-body card-body">
          {url && <img className="card-img card-editorial" src={url} alt={title + " magazine page"} />}
        </div>
        {notice && <p className="meta card-note" role="status">{notice}</p>}
        <div className="step-foot card-foot"><IconButton name="share" label="Share image" onClick={share} size={22} /></div>
      </div>
    </dialog>
  );
}
