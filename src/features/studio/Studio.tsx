import { useEffect, useMemo, useRef, useState } from "react";
import type { Look, StyleRequest, WardrobeSnapshotItem } from "../../../shared/contracts.ts";
import { db, type ClosetItem } from "../../db/db";
import { useLive } from "../../db/useLive";
import { requestLooks } from "../../lib/api";
import { BlobImage } from "../../components/BlobImage";
import { Board, Swatches } from "../../components/Board";
import { Rail, StillHanger } from "../../components/Rail";
import { Act, Icon, IconButton } from "../../components/Icon";
import { getWeather, savedCity, type Weather } from "../../lib/weather";
import { FAMILY_HEX } from "../../lib/colours";
import { Mic } from "../../components/Mic";

const OCCASIONS = ["Everyday", "Work", "Brunch", "Dinner", "Evening", "Travel"];
const MOODS = ["Effortless", "Chic", "Playful", "Minimalist", "Statement"];

type Stage = { kind: "brief" } | { kind: "loading" } | { kind: "looks"; looks: Look[]; note: string | null } | { kind: "problem"; line: string };

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result as string);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(blob);
  });
}

/** A trade-off or precaution the stylist flagged, if any. Most looks have none. */
export function lookNote(look: Look): string | null {
  const c = look.contextConsiderations;
  // A note that only reports the absence of something ("No preferences were supplied") tells the wearer nothing.
  const empty = /^(no |none\b|not provided|weather details are unavailable|n\/a)/i;
  const notes = [c?.weather, c?.occasion, c?.preferences].filter(
    (n): n is string => Boolean(n && n.trim()) && !empty.test(n!.trim()),
  );
  return notes.length ? notes.join(" ") : null;
}

export function Studio({
  anchorId,
  onAnchor,
  onClearAnchor,
  onOpenLook,
  onAdd,
}: {
  anchorId: string | null;
  onAnchor: (id: string) => void;
  onClearAnchor: () => void;
  onOpenLook: (look: Look, locked: string[]) => void;
  onAdd: () => void;
}) {
  const items = useLive(() => db.items.toArray(), []);
  const byId = useMemo(() => new Map((items ?? []).map((i) => [i.id, i])), [items]);
  const [stage, setStage] = useState<Stage>({ kind: "brief" });
  const [occasion, setOccasion] = useState<string | null>(null);
  const [mood, setMood] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const abort = useRef<AbortController | null>(null);
  const [city, setCity] = useState(savedCity);
  const [editingCity, setEditingCity] = useState(false);
  const [weather, setWeather] = useState<Weather | "loading" | "none">("loading");

  useEffect(() => {
    const ctl = new AbortController();
    setWeather("loading");
    getWeather(city, ctl.signal)
      .then(setWeather)
      .catch((e) => (e as Error).name !== "AbortError" && setWeather("none"));
    return () => ctl.abort();
  }, [city]);

  const [choosing, setChoosing] = useState(false);
  const [pickCat, setPickCat] = useState<string>("all");
  const [colours, setColours] = useState<string[]>([]);

  const changeCity = (value: string) => {
    setEditingCity(false);
    if (value.trim() && value.trim() !== city) setCity(value.trim());
  };

  if (!items) return null;
  const anchor: ClosetItem | undefined = anchorId ? byId.get(anchorId) : undefined;
  const count = (c: string) => items.filter((i) => i.category === c).length;
  const canStyle = (count("tops") > 0 && count("bottoms") > 0) || count("dresses") > 0;

  if (!canStyle) {
    return (
      <section className="page empty">
        <h1 className="sr-only">Studio</h1>
        <StillHanger />
        <p className="empty-line">Let's add one more piece.</p>
        <p className="meta">A look needs a top and a bottom, or a dress.</p>
        <Act onClick={onAdd}>Add pieces</Act>
      </section>
    );
  }

  // The strip shows the newest few pieces; the rest are behind "more".
  const newest = [...items].sort((a, b) => b.createdAt - a.createdAt);
  let strip = newest.slice(0, 7);
  // Pieces keep their place when tapped; a piece chosen from the full closet is brought to the front.
  if (anchor && !strip.some((i) => i.id === anchor.id)) strip = [anchor, ...strip.slice(0, 6)];
  // Colours actually present in this closet, most common first.
  const tally = new Map<string, number>();
  for (const i of items) {
    const f = i.visual.primaryColor;
    if (f && f !== "unknown" && f !== "other") tally.set(f, (tally.get(f) ?? 0) + 1);
  }
  const families = [...tally.entries()].sort((a, b) => b[1] - a[1]).map(([f]) => f);

  async function create() {
    const started = Date.now();
    setElapsed(0);
    setStage({ kind: "loading" });
    const tick = setInterval(() => setElapsed(Math.round((Date.now() - started) / 1000)), 1000);
    abort.current = new AbortController();
    try {
      const wardrobe: WardrobeSnapshotItem[] = await Promise.all(
        items!.slice(0, 60).map(async (i, n) => ({
          id: i.id,
          name: i.name,
          category: i.category,
          subcategory: i.subcategory,
          visual: i.visual,
          styling: i.styling,
          climate: i.climate,
          thumb: n < 24 ? await blobToDataUrl(i.thumb) : undefined,
        })),
      );
      const req: StyleRequest = {
        brief: {
          occasion: occasion ?? undefined,
          mood: mood ?? undefined,
          text:
            [text.trim(), colours.length > 0 && `Lean towards these colours: ${colours.join(", ")}`].filter(Boolean).join(". ") ||
            undefined,
          date: new Date().toISOString().slice(0, 10),
          city: typeof weather === "object" ? weather.city : undefined,
          weather: typeof weather === "object" ? { summary: weather.summary, source: "live" } : null,
        },
        anchorItemId: anchor?.id ?? null,
        lockedItemIds: anchor ? [anchor.id] : [],
        excludedItemIds: [],
        excludedCategories: [],
        requestedLooks: 3,
        wardrobe,
      };
      const res = await requestLooks(req, abort.current.signal);
      if (res.looks.length === 0) {
        setStage({ kind: "problem", line: res.clarification || "We couldn't put a look together from these pieces." });
      } else {
        setStage({ kind: "looks", looks: res.looks, note: res.status === "partial_success" ? res.clarification : null });
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") setStage({ kind: "problem", line: "Your stylist needs a moment." });
    } finally {
      clearInterval(tick);
    }
  }

  if (stage.kind === "loading") {
    return (
      <section className="page waiting-page">
        <Rail width={220} />
        <p className="status" role="status">
          Putting your looks together… <span>{elapsed}s</span>
        </p>
        <button
          type="button"
          className="quiet"
          onClick={() => {
            abort.current?.abort();
            setStage({ kind: "brief" });
          }}
        >
          Cancel
        </button>
      </section>
    );
  }

  if (stage.kind === "problem") {
    return (
      <section className="page empty">
        <StillHanger />
        <p className="empty-line">{stage.line}</p>
        <Act onClick={() => setStage({ kind: "brief" })}>Back to the brief</Act>
      </section>
    );
  }

  if (stage.kind === "looks") {
    return (
      <section className="page">
        <h1 className="sr-only">Wearly's edit</h1>
        <div className="looks-back">
          <IconButton name="back" label="Back to the brief" onClick={() => setStage({ kind: "brief" })} size={17} />
        </div>
        {stage.note && <p className="meta">{stage.note}</p>}
        <ul className="looks">
          {stage.looks.map((look, i) => (
            <li key={i} className="placed" style={{ ["--i" as string]: i * 2 }}>
              <button
                type="button"
                className="look"
                aria-label={`Open ${look.title}`}
                onClick={() => onOpenLook(look, anchor ? [anchor.id] : [])}
              >
                <Board slots={look.slots} byId={byId} />
                <span className="look-foot">
                  <span className="look-title">{look.title}</span>
                  <Swatches slots={look.slots} byId={byId} />
                  <span className="look-go">
                    <Icon name="arrow" size={28} />
                  </span>
                </span>
                <span className="meta look-why">{look.rationale}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    );
  }

  return (
    <section className="page brief">
      <h1 className="sr-only">Studio</h1>

      <div className="today">
        <span>{new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</span>
        {editingCity ? (
          <input
            className="line-field today-city"
            autoFocus
            defaultValue={city}
            aria-label="City"
            onBlur={(e) => changeCity(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && changeCity((e.target as HTMLInputElement).value)}
          />
        ) : (
          <button type="button" className="today-weather" onClick={() => setEditingCity(true)} aria-label="Change city">
            {weather === "loading" && `${city} · checking the forecast…`}
            {weather === "none" && `${city} · forecast unavailable`}
            {typeof weather === "object" &&
              `${weather.city} · ${weather.temp}° ${weather.label}${weather.rainChance != null && weather.rainChance >= 30 ? ` · ${weather.rainChance}% rain` : ""}`}
          </button>
        )}
      </div>

      <div className="group">
        <p className="meta">Build around a piece, or leave it to Wearly</p>
        <div className="strip">
          {strip.map((i) => {
            const on = i.id === anchorId;
            return (
              <button
                key={i.id}
                type="button"
                className={`well strip-item${on ? " strip-on" : ""}`}
                aria-label={on ? `Stop building around ${i.name}` : `Build around ${i.name}`}
                aria-pressed={on}
                onClick={() => (on ? onClearAnchor() : onAnchor(i.id))}
              >
                <BlobImage blob={i.thumb} alt="" className="well-img" />
                {on && (
                  <span className="ico ico-sm ico-on strip-lock">
                    <Icon name="lock" size={12} />
                  </span>
                )}
              </button>
            );
          })}
          {items.length > strip.length && (
            <button type="button" className="well strip-item strip-more" aria-label="Choose from the whole closet" onClick={() => setChoosing(true)}>
              <Icon name="more" size={20} />
            </button>
          )}
        </div>
      </div>

      <div className="group">
        <p className="meta">Occasion</p>
        <div className="chips" role="group" aria-label="Occasion">
          {OCCASIONS.map((o) => (
            <button key={o} type="button" className="chip" aria-pressed={occasion === o} onClick={() => setOccasion(occasion === o ? null : o)}>
              {o}
            </button>
          ))}
        </div>
      </div>

      <div className="group">
        <p className="meta">Mood</p>
        <div className="chips" role="group" aria-label="Mood">
          {MOODS.map((m) => (
            <button key={m} type="button" className="chip" aria-pressed={mood === m} onClick={() => setMood(mood === m ? null : m)}>
              {m}
            </button>
          ))}
        </div>
      </div>

      {families.length > 1 && (
        <div className="group">
          <p className="meta">Colour</p>
          <div className="chips" role="group" aria-label="Colours to lean towards">
            {families.map((f) => (
              <button
                key={f}
                type="button"
                className="chip chip-colour"
                aria-pressed={colours.includes(f)}
                onClick={() => setColours(colours.includes(f) ? colours.filter((c) => c !== f) : [...colours, f].slice(-3))}
              >
                <i style={{ background: FAMILY_HEX[f] ?? "#ccc" }} />
                {f[0].toUpperCase() + f.slice(1)}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="field-row">
        <input
          className="line-field"
          value={text}
          maxLength={240}
          placeholder="Anything else? e.g. gallery after brunch, no heels"
          aria-label="Anything else Wearly should know"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && create()}
        />
        <Mic onText={(t) => setText((prev) => (prev ? `${prev} ${t}` : t).slice(0, 240))} label="Speak to Wearly" />
      </div>

      <div className="brief-foot">
        <Act onClick={create}>Create my looks</Act>
      </div>
      {choosing && (
        <div className="sheet-backdrop" onClick={() => setChoosing(false)}>
          <div className="sheet pick-sheet" role="dialog" aria-label="Choose a piece to build around" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-head">
              <div className="chips sheet-chips" role="tablist" aria-label="Category">
                {["all", ...new Set(items.map((i) => i.category))].map((c) => (
                  <button key={c} type="button" role="tab" className="chip" aria-selected={pickCat === c} onClick={() => setPickCat(c)}>
                    {c[0].toUpperCase() + c.slice(1)}
                  </button>
                ))}
              </div>
              <IconButton name="close" label="Close" onClick={() => setChoosing(false)} size={16} />
            </div>
            <ul className="swap-grid">
              {items
                .filter((i) => pickCat === "all" || i.category === pickCat)
                .map((i) => (
                  <li key={i.id}>
                    <button
                      type="button"
                      className={`well swap-opt${i.id === anchorId ? " swap-on" : ""}`}
                      aria-label={`Build around ${i.name}`}
                      onClick={() => {
                        onAnchor(i.id);
                        setChoosing(false);
                      }}
                    >
                      <BlobImage blob={i.thumb} alt="" className="well-img" />
                    </button>
                  </li>
                ))}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}
