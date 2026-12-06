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
  keptIds,
  onKeep,
  startNow,
  onStarted,
  onOpenLook,
  onAdd,
}: {
  /** Pieces to keep in every look: at most one per role, the first chosen leading the look. */
  keptIds: string[];
  onKeep: (ids: string[]) => void;
  /** Start styling as soon as the closet is read, without showing the brief first. */
  startNow: boolean;
  onStarted: () => void;
  onOpenLook: (look: Look, locked: string[]) => void;
  onAdd: () => void;
}) {
  const items = useLive(() => db.items.toArray(), []);
  const byId = useMemo(() => new Map((items ?? []).map((i) => [i.id, i])), [items]);
  // Studio stays in place behind the other tabs, so the looks and the brief are still here on return.
  const [stage, setStage] = useState<Stage>({ kind: "brief" });
  const [occasion, setOccasion] = useState<string | null>(null);
  const [mood, setMood] = useState<string | null>(null);
  const [text, setText] = useState("");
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

  // Styling straight from a piece waits briefly for the weather, then goes ahead with or without it.
  const begun = useRef(false);
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (!startNow) return;
    setWaited(false);
    const t = setTimeout(() => setWaited(true), 2500);
    return () => clearTimeout(t);
  }, [startNow]);
  // "Style this piece" skips the brief: the wait shows at once, and styling begins when the closet is read.
  useEffect(() => {
    if (!startNow) {
      begun.current = false;
      return;
    }
    if (begun.current) return;
    setStage({ kind: "loading" });
    if (!items || (weather === "loading" && !waited)) return;
    begun.current = true;
    onStarted();
    const has = (c: string) => items.some((i) => i.category === c);
    if ((has("tops") && has("bottoms")) || has("dresses")) void create();
    else setStage({ kind: "brief" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startNow, items, weather, waited]);

  const [choosing, setChoosing] = useState(false);
  const [pickCat, setPickCat] = useState<string>("all");
  const [colours, setColours] = useState<string[]>([]);

  const changeCity = (value: string) => {
    setEditingCity(false);
    if (value.trim() && value.trim() !== city) setCity(value.trim());
  };

  if (!items) return null;
  const kept = keptIds.map((id) => byId.get(id)).filter((i): i is ClosetItem => !!i);
  const isKept = (id: string) => kept.some((k) => k.id === id);
  // A look has one top, one bottom, one pair of shoes: keeping a second of a role swaps out the first.
  // A dress stands in for a top and a bottom, so keeping one releases the other.
  function toggleKeep(item: ClosetItem) {
    if (isKept(item.id)) return onKeep(kept.filter((k) => k.id !== item.id).map((k) => k.id));
    const clash = (k: ClosetItem) =>
      k.category === item.category ||
      (item.category === "dresses" && (k.category === "tops" || k.category === "bottoms")) ||
      (k.category === "dresses" && (item.category === "tops" || item.category === "bottoms"));
    onKeep([...kept.filter((k) => !clash(k)).map((k) => k.id), item.id]);
  }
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

  // Only pieces that can fill a place in a look can be kept.
  const stylable = items.filter((i) => ["tops", "bottoms", "dresses", "layers", "shoes", "bags"].includes(i.category));
  // The strip leads with the kept pieces, so what is locked is always in view, then the newest few; the rest are behind "more".
  const newest = [...stylable].sort((a, b) => b.createdAt - a.createdAt).filter((i) => !isKept(i.id));
  const strip = [...kept, ...newest].slice(0, Math.max(7, kept.length));
  // Colours actually present in this closet, most common first.
  const tally = new Map<string, number>();
  for (const i of items) {
    const f = i.visual.primaryColor;
    if (f && f !== "unknown" && f !== "other") tally.set(f, (tally.get(f) ?? 0) + 1);
  }
  const families = [...tally.entries()].sort((a, b) => b[1] - a[1]).map(([f]) => f);

  async function create() {
    setStage({ kind: "loading" });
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
        anchorItemId: kept[0]?.id ?? null,
        lockedItemIds: kept.map((k) => k.id),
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
    }
  }

  if (stage.kind === "loading") {
    return (
      <section className="page waiting-page">
        <Rail width={220} />
        <p className="status" role="status">
          Putting your looks together…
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
                onClick={() => onOpenLook(look, kept.map((k) => k.id))}
              >
                <Board slots={look.slots} byId={byId} />
                <span className="look-foot">
                  <span className="look-title">{look.title}</span>
                  <Swatches slots={look.slots} byId={byId} />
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
        <p className="meta">Build around a few pieces, or leave it to Wearly</p>
        <div className="strip">
          {strip.map((i) => {
            const on = isKept(i.id);
            return (
              <button
                key={i.id}
                type="button"
                className={`well strip-item${on ? " strip-on" : ""}`}
                aria-label={on ? `Stop keeping ${i.name}` : `Keep ${i.name} in every look`}
                aria-pressed={on}
                onClick={() => toggleKeep(i)}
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
          {stylable.length > strip.length && (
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
        <Act onClick={create} twinkle>
          Create my looks
        </Act>
      </div>
      {choosing && (
        <div className="sheet-backdrop" onClick={() => setChoosing(false)}>
          <div className="sheet pick-sheet" role="dialog" aria-label="Choose a piece to build around" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-head">
              <div className="chips sheet-chips" role="tablist" aria-label="Category">
                {["all", ...new Set(stylable.map((i) => i.category))].map((c) => (
                  <button key={c} type="button" role="tab" className="chip" aria-selected={pickCat === c} onClick={() => setPickCat(c)}>
                    {c[0].toUpperCase() + c.slice(1)}
                  </button>
                ))}
              </div>
              <IconButton name="close" label="Close" onClick={() => setChoosing(false)} size={16} />
            </div>
            <ul className="swap-grid">
              {stylable
                .filter((i) => pickCat === "all" || i.category === pickCat)
                .map((i) => (
                  <li key={i.id}>
                    <button
                      type="button"
                      className={`well swap-opt${isKept(i.id) ? " swap-on" : ""}`}
                      aria-label={isKept(i.id) ? `Stop keeping ${i.name}` : `Keep ${i.name} in every look`}
                      aria-pressed={isKept(i.id)}
                      onClick={() => {
                        toggleKeep(i);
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
