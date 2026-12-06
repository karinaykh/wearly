import { useLive } from "../../db/useLive";
import { useEffect, useRef, useState } from "react";
import { db, type ClosetItem } from "../../db/db";
import { BlobImage } from "../../components/BlobImage";
import { Act, IconButton } from "../../components/Icon";
import { Confirm } from "../../components/Confirm";

const CATEGORY: Record<string, string> = {
  tops: "Top",
  bottoms: "Bottom",
  dresses: "Dress",
  layers: "Layer",
  shoes: "Shoes",
  bags: "Bag",
  accessories: "Accessory",
};
const CATEGORIES = Object.keys(CATEGORY) as ClosetItem["category"][];
const nice = (s: string) => s.replace(/_/g, " ");

export function GarmentPage({
  item: opened,
  onClose,
  onStyle,
}: {
  item: ClosetItem;
  onClose: () => void;
  onStyle: (item: ClosetItem) => void;
}) {
  const current = useLive(async () => ({ item: await db.items.get(opened.id) }), [opened.id]);
  useEffect(() => { if (current && !current.item) onClose(); }, [current, onClose]);
  const item = current?.item ?? opened;
  const [original, setOriginal] = useState(false);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const { category } = item;
  const [recat, setRecat] = useState(false);
  const nameField = useRef<HTMLTextAreaElement>(null);

  async function rename() {
    if (nameDraft === null) return;
    const next = nameDraft.trim();
    if (next && next !== item.name) await db.edit(() => db.items.update(item.id, { name: next }));
    setNameDraft(null);
  }
  function move(c: ClosetItem["category"]) {
    setRecat(false);
    void db.edit(() => db.items.update(item.id, { category: c }));
  }

  const facts = [
    item.styling.styles.filter((s) => s !== "unknown" && s !== "other")[0],
    item.styling.formality !== "unknown" ? item.styling.formality : null,
  ]
    .filter(Boolean)
    .map((s) => nice(s as string));
  // The clean image is the default and needs no label; the three-dot menu offers the person's own shot.
  const canCompare = Boolean(item.original) && item.representation !== "crop";
  const canStyle = ["tops", "bottoms", "dresses", "layers", "shoes", "bags"].includes(category);

  const [removing, setRemoving] = useState(false);
  const [menu, setMenu] = useState(false);
  async function remove() {
    await db.edit(() => db.items.delete(item.id));
    onClose();
  }

  return (
    <div className="step" role="dialog" aria-modal="true" aria-label={item.name}>
      <div className="step-inner">
        <div className="bar">
          <IconButton name="back" label="Back" onClick={onClose} size={17} />
          <IconButton name="more" label="More" onClick={() => setMenu(true)} size={18} />
        </div>
        <div className="step-body garment">
          <button
            type="button"
            className="well garment-well"
            disabled={!canCompare}
            aria-label={original ? "Show the clean image" : "Show your original photo"}
            aria-pressed={canCompare ? original : undefined}
            onClick={() => setOriginal(!original)}
          >
            <BlobImage
              blob={original && item.original ? item.original : item.image}
              alt={item.name}
              className="well-img"
            />
          </button>
          <div>
            <textarea
              ref={nameField}
              className="garment-name garment-name-field"
              rows={2}
              value={nameDraft ?? item.name}
              maxLength={80}
              aria-label="Name of this piece"
              enterKeyHint="done"
              onChange={(e) => setNameDraft(e.target.value)}
              onBlur={rename}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                e.currentTarget.blur();
              }}
            />
            {recat && (
              <div className="chips" role="group" aria-label="Category">
                {CATEGORIES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className="chip"
                    aria-pressed={c === category}
                    onClick={() => move(c)}
                  >
                    {CATEGORY[c]}
                  </button>
                ))}
              </div>
            )}
            <p className="meta">
              <button type="button" className="fact-link" aria-expanded={recat} onClick={() => setRecat(!recat)}>
                {CATEGORY[category]}
              </button>
              {facts.length ? " · " : ""}
              {facts.join(" · ")}
              {item.origin === "sample" ? " · sample" : ""}
            </p>
          </div>
        </div>
        {canStyle && (
          <div className="step-foot step-foot-end">
            <Act onClick={() => onStyle(item)} twinkle>
              Style this piece
            </Act>
          </div>
        )}
      </div>
      {menu && (
        <div className="sheet-backdrop" onClick={() => setMenu(false)}>
          <div className="sheet menu" role="dialog" aria-label="More" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="quiet"
              onClick={() => {
                setMenu(false);
                // once the menu has closed, put the cursor in the name with all of it selected
                setTimeout(() => {
                  nameField.current?.focus();
                  nameField.current?.select();
                }, 0);
              }}
            >
              Rename
            </button>
            {canCompare && (
              <button
                type="button"
                className="quiet"
                onClick={() => {
                  setMenu(false);
                  setOriginal(!original);
                }}
              >
                {original ? "See tidied photo" : "See original photo"}
              </button>
            )}
            <button
              type="button"
              className="quiet"
              onClick={() => {
                setMenu(false);
                setRemoving(true);
              }}
            >
              Remove from closet
            </button>
          </div>
        </div>
      )}
      {removing && (
        <Confirm
          line="Remove this piece?"
          detail="Saved looks that use it will show that a piece was removed."
          action="Remove"
          onNo={() => setRemoving(false)}
          onYes={() => void remove()}
        />
      )}
    </div>
  );
}
