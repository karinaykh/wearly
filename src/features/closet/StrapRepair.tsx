import { useRef, useState } from "react";
import { BlobImage } from "../../components/BlobImage";
import { enhance, type EnhanceResult } from "../../lib/enhance";
import { blobToJpeg, prepareUpload } from "../../lib/image";

type Preview = EnhanceResult & { reference?: Blob };
interface Props {
  crop: string | Blob;
  current: string | Blob;
  source?: Blob;
  name: string;
  subcategory?: string;
  onUse: (preview: Preview) => void | Promise<void>;
}

/** A reconstruction belongs to the catalogue only after the owner selects the preview. */
export function StrapRepair({ crop, current, source, name, subcategory, onUse }: Props) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<Preview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef(false);

  function close() {
    setOpen(false);
    setFile(undefined);
    setPreview(undefined);
    setError("");
  }
  async function generate() {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    setError("");
    try {
      const reference = file ? await prepareUpload(file, 1280) : undefined;
      const result = await enhance({
        name,
        category: "bags",
        subcategory,
        mode: "repair_strap",
        image: typeof crop === "string" ? crop : await blobToJpeg(crop),
        reference: reference ?? source,
      });
      setPreview({ ...result, reference });
    } catch {
      setError("Couldn’t make the strap preview. Try again with a clear reference photo.");
    } finally {
      active.current = false;
      setBusy(false);
    }
  }
  async function accept() {
    if (!preview || active.current) return;
    active.current = true;
    setBusy(true);
    setError("");
    try {
      await onUse(preview);
      close();
    } catch {
      setError("Couldn’t apply the repair. Reopen the piece and try again.");
    } finally {
      active.current = false;
      setBusy(false);
    }
  }

  if (!open)
    return (
      <button type="button" className="quiet strap-open" onClick={() => setOpen(true)}>
        Repair strap
      </button>
    );
  return (
    <section className="strap-repair" aria-label={`Repair strap for ${name}`}>
      {preview ? (
        <>
          <div className="strap-pair">
            <figure>
              {typeof current === "string" ? (
                <img src={current} alt="Current bag" />
              ) : (
                <BlobImage blob={current} alt="Current bag" />
              )}
              <figcaption>Current photo</figcaption>
            </figure>
            <figure>
              <img src={preview.thumb} alt="Proposed strap repair" />
              <figcaption>AI repair preview</figcaption>
            </figure>
          </div>
          <button type="button" className="quiet" disabled={busy} onClick={() => void accept()}>
            Use repaired photo
          </button>
        </>
      ) : (
        <>
          <p className="meta">
            A full-strap photo gives the most accurate repair. AI estimates any missing section.
          </p>
          <label className="meta">
            Full-strap photo (optional)
            <input type="file" accept="image/*" disabled={busy} onChange={(e) => setFile(e.target.files?.[0])} />
          </label>
          <button type="button" className="quiet" disabled={busy} onClick={() => void generate()}>
            {busy ? "Repairing strap…" : "Generate repair preview"}
          </button>
        </>
      )}
      <button type="button" className="quiet" disabled={busy} onClick={close}>
        Keep current photo
      </button>
      {error && (
        <p className="meta" role="status">
          {error}
        </p>
      )}
    </section>
  );
}
