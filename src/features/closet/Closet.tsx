import { useMemo, useState } from "react";
import { useLive } from "../../db/useLive";
import { db, type ClosetItem } from "../../db/db";
import type { Category } from "../../../shared/contracts.ts";
import { BlobImage } from "../../components/BlobImage";
import { StillHanger } from "../../components/Rail";
import { Act, IconButton } from "../../components/Icon";
import { Tidying } from "../../components/Tidying";
import { useTidying } from "../../lib/tidying";
import { FAMILY_HEX, label, present } from "../../lib/colours";

const TABS: [Category | "all", string][] = [
  ["all", "All"],
  ["tops", "Tops"],
  ["bottoms", "Bottoms"],
  ["dresses", "Dresses"],
  ["layers", "Layers"],
  ["shoes", "Shoes"],
  ["bags", "Bags"],
  ["accessories", "Accessories"],
];

interface Filters {
  text: string;
  colours: string[];
  seasons: string[];
  occasions: string[];
}
const NONE: Filters = { text: "", colours: [], seasons: [], occasions: [] };
const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/** AND between groups, OR within a group. An empty group filters nothing; "all season" matches any season. */
function matches(i: ClosetItem, f: Filters): boolean {
  const q = f.text.trim().toLowerCase();
  if (q) {
    const hay = [i.name, i.subcategory, i.category, i.visual.colorName, i.visual.primaryColor].filter(Boolean).join(" ").toLowerCase();
    if (!q.split(/\s+/).every((w) => hay.includes(w))) return false;
  }
  if (f.colours.length && !f.colours.includes(i.visual.primaryColor)) return false;
  if (f.seasons.length && !i.climate.seasons.some((s) => s === "all_season" || f.seasons.includes(s))) return false;
  if (f.occasions.length && !i.styling.occasions.some((o) => f.occasions.includes(o))) return false;
  return true;
}

export function Closet({
  onAdd,
  onOpen,
  onSample,
}: {
  onAdd: () => void;
  onOpen: (item: ClosetItem) => void;
  onSample: () => void;
}) {
  const items = useLive(() => db.items.orderBy("createdAt").reverse().toArray(), []);
  const tidying = useTidying();
  const [category, setCategory] = useState<Category | "all">("all");
  const [filters, setFilters] = useState<Filters>(NONE);
  const [draft, setDraft] = useState<Filters | null>(null);

  const cats = useMemo(() => new Set(items?.map((i) => i.category)), [items]);
  if (!items) return null;

  if (items.length === 0) {
    return (
      <section className="page empty">
        <h1 className="sr-only">Closet</h1>
        <StillHanger />
        <p className="empty-line">Every great look starts somewhere.</p>
        <Act onClick={onAdd}>Add your first pieces</Act>
        <button type="button" className="quiet" onClick={onSample}>
          or try a sample closet
        </button>
      </section>
    );
  }

  const tabs = TABS.filter(([id]) => id === "all" || cats.has(id));
  const active = category !== "all" && !cats.has(category) ? "all" : category;
  const inCategory = items.filter((i) => active === "all" || i.category === active);
  const shown = inCategory.filter((i) => matches(i, filters));
  const filtering = (filters.text.trim() ? 1 : 0) + filters.colours.length + filters.seasons.length + filters.occasions.length > 0;

  const groups: { key: Exclude<keyof Filters, "text">; name: string; values: string[] }[] = [
    { key: "colours", name: "Colour", values: present(items.map((i) => i.visual.primaryColor)) },
    { key: "seasons", name: "Season", values: present(items.flatMap((i) => i.climate.seasons)).filter((s) => s !== "all_season") },
    { key: "occasions", name: "Occasion", values: present(items.flatMap((i) => i.styling.occasions)) },
  ];

  return (
    <section className="page">
      <h1 className="sr-only">Closet</h1>
      <div className="closet-head">
        <div className="chips" role="tablist" aria-label="Category">
          {tabs.map(([id, text]) => (
            <button key={id} type="button" role="tab" className="chip" aria-selected={active === id} onClick={() => setCategory(id)}>
              {text}
              {id === "all" && <span className="chip-count">{items.length}</span>}
            </button>
          ))}
        </div>
        <IconButton name="filter" label={filtering ? "Filters on. Change filters" : "Filter"} on={filtering} onClick={() => setDraft(filters)} size={18} />
      </div>

      {shown.length === 0 ? (
        <div className="empty" style={{ paddingTop: "8dvh" }}>
          <StillHanger />
          <p className="empty-line">No pieces match these filters.</p>
          <Act onClick={() => setFilters(NONE)} arrow={false}>
            Clear filters
          </Act>
        </div>
      ) : (
        <ul className="grid">
          {shown.map((item, i) => (
            <li key={item.id} className="placed" style={{ ["--i" as string]: Math.min(i, 8) }}>
              <button type="button" className="tile" onClick={() => onOpen(item)}>
                <span className="well">
                  <BlobImage blob={item.thumb} alt="" className="well-img" />
                  {item.origin === "sample" && <span className="tag">Sample</span>}
                  {tidying.has(item.id) && <Tidying />}
                </span>
                <span className="tile-name">{item.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {draft && (
        <div className="sheet-backdrop" onClick={() => setDraft(null)}>
          <div className="sheet filter-sheet" role="dialog" aria-label="Filter your closet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-head sheet-head-end">
              <IconButton name="close" label="Close" onClick={() => setDraft(null)} size={16} />
            </div>
            <input
              className="line-field"
              type="search"
              value={draft.text}
              maxLength={60}
              placeholder="Search your closet"
              aria-label="Search your closet"
              enterKeyHint="search"
              onChange={(e) => setDraft({ ...draft, text: e.target.value })}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                setFilters(draft);
                setDraft(null);
              }}
            />
            {groups
              .filter((g) => g.values.length > 0)
              .map((g) => (
                <div key={g.key} className="group">
                  <p className="meta">{g.name}</p>
                  <div className="chips" role="group" aria-label={g.name}>
                    {g.values.map((v) => (
                      <button
                        key={v}
                        type="button"
                        className={`chip${g.key === "colours" ? " chip-colour" : ""}`}
                        aria-pressed={draft[g.key].includes(v)}
                        onClick={() => setDraft({ ...draft, [g.key]: toggle(draft[g.key], v) })}
                      >
                        {g.key === "colours" && <i style={{ background: FAMILY_HEX[v] ?? "#ccc" }} />}
                        {label(v)}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            <div className="filter-foot">
              <button type="button" className="quiet" onClick={() => setDraft(NONE)}>
                Clear
              </button>
              <Act
                onClick={() => {
                  setFilters(draft);
                  setDraft(null);
                }}
              >
                {(() => {
                  const n = inCategory.filter((i) => matches(i, draft)).length;
                  return `Show ${n} ${n === 1 ? "piece" : "pieces"}`;
                })()}
              </Act>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
