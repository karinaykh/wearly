import { StrapRepair } from "./StrapRepair";
import { useLive } from "../../db/useLive";
import { useTidying } from "../../lib/tidying";
import { useState } from "react";
import { db, dataUrlToBlob, type ClosetItem } from "../../db/db";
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
  const current = useLive(() => db.items.get(opened.id), [opened.id]);
  const item = current ?? opened;
  const tidying = useTidying();
  const [original, setOriginal] = useState(false);
  const [name, setName] = useState(item.name);
  const [category, setCategory] = useState(item.category);
  const [recat, setRecat] = useState(false);

  function rename() {
    const next = name.trim();
    if (!next) return setName(item.name);
    if (next !== item.name) void db.items.update(item.id, { name: next });
  }
  function move(c: ClosetItem["category"]) {
    setCategory(c);
    setRecat(false);
    void db.items.update(item.id, { category: c });
  }

  const facts = [
    item.styling.styles.filter((s) => s !== "unknown" && s !== "other")[0],
    item.styling.formality !== "unknown" ? item.styling.formality : null,
  ]
    .filter(Boolean)
    .map((s) => nice(s as string));
  const canStyle = ["tops", "bottoms", "dresses", "layers", "shoes", "bags"].includes(category);

  const [removing, setRemoving] = useState(false);
  async function remove() {
    await db.items.delete(item.id);
    onClose();
  }

  return (
    <div className="step" role="dialog" aria-modal="true" aria-label={item.name}>
      <div className="step-inner">
        <div className="bar">
          <IconButton name="back" label="Back" onClick={onClose} size={17} />
          <IconButton name="bin" label="Remove from closet" onClick={() => setRemoving(true)} size={17} />
        </div>
        <div className="step-body garment">
          <button
            type="button"
            className="well garment-well"
            disabled={!item.original || item.representation === "crop"}
            aria-label={original ? "Show the clean image" : "Show your original photo"}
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
              className="garment-name garment-name-field"
              rows={2}
              value={name}
              maxLength={80}
              aria-label="Name of this piece"
              enterKeyHint="done"
              onChange={(e) => setName(e.target.value)}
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
              {item.representation !== "crop" && (item.origin !== "sample" || item.representation === "repaired")
                ? original
                  ? " · your photo"
                  : item.representation === "repaired"
                    ? " · strap repaired by AI"
                    : " · tidied by AI"
                : ""}
            </p>
          </div>
          {import.meta.env.MODE === "sites" && category === "bags" && !tidying.has(item.id) && (
            <StrapRepair
              key={item.photoRevision ?? 0}
              name={item.name}
              subcategory={item.subcategory}
              crop={item.original ?? item.image}
              current={item.thumb}
              source={item.sourcePhoto}
              onUse={async (result) => {
                const image = await dataUrlToBlob(result.image),
                  thumb = await dataUrlToBlob(result.thumb);
                await db.transaction("rw", db.items, async () => {
                  const saved = await db.items.get(item.id);
                  if (
                    !saved ||
                    saved.category !== "bags" ||
                    (saved.photoRevision ?? 0) !== (item.photoRevision ?? 0)
                  )
                    throw new Error("Bag changed");
                  await db.items.update(saved.id, {
                    image,
                    thumb,
                    original: saved.original ?? saved.image,
                    sourcePhoto: result.reference ?? saved.sourcePhoto,
                    representation: "repaired",
                    photoRevision: (saved.photoRevision ?? 0) + 1,
                  });
                });
                setOriginal(false);
              }}
            />
          )}
        </div>
        {canStyle && (
          <div className="step-foot step-foot-end">
            <Act onClick={() => onStyle(item)}>Style this piece</Act>
          </div>
        )}
      </div>
      {removing && (
        <Confirm
          line="Remove this piece from your closet?"
          action="Remove"
          onNo={() => setRemoving(false)}
          onYes={() => void remove()}
        />
      )}
    </div>
  );
}
