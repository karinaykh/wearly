import { useMemo, useRef, useState } from "react";
import { SLOT_CATEGORY, type Look, type Slot } from "../../../shared/contracts.ts";
import { db, type SavedLook } from "../../db/db";
import { useLive } from "../../db/useLive";
import { ApiFailure, restyle } from "../../lib/api";
import { snapshot } from "../../lib/wardrobe";
import { BlobImage } from "../../components/BlobImage";
import { Board, Swatches, type Slots } from "../../components/Board";
import { IconButton } from "../../components/Icon";
import { lookNote } from "./Studio";
import { Mic } from "../../components/Mic";
import { Act, Icon } from "../../components/Icon";
import { MagazineAction, magazineKey } from "../share/MagazinePage";

const SLOT_NAME: Record<Slot, string> = {
  top: "Top",
  bottom: "Bottom",
  onePiece: "Dress",
  layer: "Layer",
  shoes: "Shoes",
  bag: "Bag",
};
const OPTIONAL: Slot[] = ["layer", "shoes", "bag"];
const sig = (s: Slots) => Object.values(s).join("|");

/** One outfit, made yours: swap a piece, keep a piece, ask Wearly to change it, save it, share it. */
export function Editor({
  look: initial,
  locked: initialLocked,
  savedId,
  onClose,
  onShare,
  covered = false,
  onSaved,
}: {
  look: Look;
  locked: string[];
  savedId?: string;
  onClose: () => void;
  onShare: (look: Look) => void;
  covered?: boolean;
  onSaved: (saved: boolean) => void;
}) {
  const items = useLive(() => db.items.toArray(), []) ?? [];
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  // `look` is the stylist's version (its title and explanation); `slots` is what is on the board right now.
  const [look, setLook] = useState<Look>(initial);
  const [slots, setSlots] = useState<Slots>(initial.slots);
  const [locked, setLocked] = useState<Set<string>>(new Set(initialLocked));
  const [swapping, setSwapping] = useState<Slot | null>(null);
  const [savedSig, setSavedSig] = useState<string | null>(savedId ? sig(initial.slots) : null);
  const [ask, setAsk] = useState("");
  const [asking, setAsking] = useState<{ since: number } | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [reply, setReply] = useState<string | null>(null);
  const [previous, setPrevious] = useState<{ look: Look; slots: Slots } | null>(null);
  const abort = useRef<AbortController | null>(null);
  const rowId = useRef<string | null>(savedId ?? null);
  const [askOpen, setAskOpen] = useState(false);
  const saving = useRef(false);

  const edited = sig(slots) !== sig(look.slots);
  const current: Look = {
    ...look, slots,
    ...(edited && import.meta.env.MODE === "sites" && {
      rationale: "",
      contextConsiderations: { weather: null, occasion: null, preferences: null },
    }),
  };
  const isSaved = savedSig === sig(slots);
  const pageKey = import.meta.env.MODE === "sites" ? magazineKey(current, byId) : "";

  async function save() {
    // The bookmark is a toggle: tapping it on a saved look takes the look out of the Lookbook.
    if (saving.current) return;
    saving.current = true;
    try {
      if (isSaved) {
        if (rowId.current) await db.looks.delete(rowId.current);
        rowId.current = null;
        setSavedSig(null);
        onSaved(false);
        return;
      }
      const existing = import.meta.env.MODE === "sites" ? rowId.current : null;
      const row: SavedLook = {
        ...current, id: existing ?? `look_${crypto.randomUUID().slice(0, 8)}`,
        occasion: null, savedAt: Date.now(),
      };
      await db.looks.put(row);
      rowId.current = row.id;
      setSavedSig(sig(slots));
      onSaved(true);
    } catch {
      setReply("Couldn’t update your Lookbook. Please try again.");
    } finally {
      saving.current = false;
    }
  }

  function toggleLock(id: string) {
    setLocked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function openAsk() {
    setReply(null);
    setAskOpen(true);
  }

  async function askWearly(spoken?: string) {
    const instruction = (spoken ?? ask).trim();
    if (!instruction || asking) return;
    const since = Date.now();
    setAsking({ since });
    setElapsed(0);
    setReply(null);
    const tick = setInterval(() => setElapsed(Math.round((Date.now() - since) / 1000)), 1000);
    abort.current = new AbortController();
    const asked = sig(slots);
    try {
      const onBoard = new Set(Object.values(slots).filter(Boolean) as string[]);
      const res = await restyle(
        {
          brief: { text: instruction, date: new Date().toISOString().slice(0, 10) },
          anchorItemId: null,
          lockedItemIds: [...locked].filter((id) => onBoard.has(id)),
          excludedItemIds: [],
          excludedCategories: [],
          wardrobe: await snapshot(items),
          current: { title: look.title, slots },
          scope: "minimal_change",
          instruction,
        },
        abort.current.signal,
      );
      const next = res.looks[0];
      if (!next) {
        setReply(res.clarification || "I couldn't restyle this look with the pieces available.");
      } else {
        setPrevious({ look, slots });
        setLook(next);
        setSlots(next.slots);
        setAsk("");
        // A real change closes the sheet so the outfit is in view; "nothing to change" stays open with the reason.
        if (sig(next.slots) === asked && res.clarification) setReply(res.clarification);
        else setAskOpen(false);
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") {
        setReply(e instanceof ApiFailure ? e.message : "Your stylist needs a moment. Try that again.");
      }
    } finally {
      clearInterval(tick);
      setAsking(null);
    }
  }

  function undo() {
    if (!previous) return;
    setLook(previous.look);
    setSlots(previous.slots);
    setPrevious(null);
    setReply(null);
  }

  const options = swapping ? items.filter((i) => i.category === SLOT_CATEGORY[swapping]) : [];

  return (
    <div
      className="step"
      role="dialog"
      aria-modal="true"
      aria-label={look.title}
      inert={covered}
      aria-hidden={covered || undefined}
    >
      <div className="step-inner">
        <div className="bar">
          <IconButton name="back" label="Back" onClick={onClose} size={17} />
          <h1 className="look-title editor-title">{look.title}</h1>
          <span className="bar-end">
            {import.meta.env.MODE === "sites" ? (
              <button className="quiet lookbook-save" type="button" onClick={save} aria-pressed={isSaved}
                title={isSaved ? "Remove from Lookbook" : "Save to Lookbook"}>
                <Icon name="bookmark" size={14} />
                {isSaved ? "Saved to Lookbook" : "Save to Lookbook"}
              </button>
            ) : (
              <>
                <IconButton name="bookmark" label={isSaved ? "Remove from Lookbook" : "Save look"} on={isSaved} onClick={save} size={15} />
                <IconButton name="share" label="Make a Style Card" onClick={() => onShare(current)} size={19} />
              </>
            )}
          </span>
        </div>

        <div className="step-body editor-body">
          <Board
            slots={slots}
            byId={byId}
            hang={asking ? (id) => !locked.has(id) : undefined}
            controls={(slot, item) => {
              const isLocked = locked.has(item.id);
              return (
                <>
                  {!isLocked && (
                    <IconButton name="swap" label={`Swap ${item.name}`} small onClick={() => setSwapping(slot)} />
                  )}
                  <IconButton
                    name={isLocked ? "lock" : "unlock"}
                    label={isLocked ? `Stop keeping ${item.name}` : `Keep ${item.name}`}
                    on={isLocked}
                    small
                    onClick={() => toggleLock(item.id)}
                  />
                </>
              );
            }}
          />
          <div className="editor-foot">
            {/* The explanation describes the stylist's version; once a piece is swapped by hand it no longer applies. */}
            <p className="meta">{edited ? "" : [look.rationale, lookNote(look)].filter(Boolean).join(" ")}</p>
            <Swatches slots={slots} byId={byId} />
          </div>
        </div>

        <div className="step-foot ask-foot">
          {asking ? (
            <>
              <span className="sketch-note" role="status">
                Restyling…
              </span>
              <button type="button" className="quiet" onClick={() => abort.current?.abort()}>
                Cancel
              </button>
            </>
          ) : askOpen ? (
            <form
              className="ask-row"
              onSubmit={(e) => {
                e.preventDefault();
                void askWearly();
              }}
            >
              <input
                className="line-field"
                value={ask}
                maxLength={240}
                placeholder="e.g. make it more casual"
                aria-label="Tell Wearly how to restyle this look"
                enterKeyHint="send"
                onChange={(e) => setAsk(e.target.value)}
              />
              <Mic
                onError={setReply}
                onText={(t) => {
                  // Spoken requests replace what was typed and go straight to the stylist; "Undo the restyle" covers a mishearing.
                  const said = t.slice(0, 240);
                  setAsk(said);
                  void askWearly(said);
                }}
              />
              {ask.trim() ? (
                <button type="submit" className="ico" aria-label="Send to Wearly">
                  <Icon name="arrow" size={26} />
                </button>
              ) : (
                <IconButton name="close" label="Close" onClick={() => setAskOpen(false)} size={16} />
              )}
            </form>
          ) : (
            <>
              {import.meta.env.MODE === "sites" && (
                <MagazineAction key={pageKey} cacheKey={pageKey} look={current} byId={byId} />
              )}
              {previous ? (
                <button type="button" className="quiet" onClick={undo}>
                  Undo the restyle
                </button>
              ) : (
                import.meta.env.MODE !== "sites" && <span />
              )}
              <Act onClick={openAsk} mark="hanger">
                Restyle
              </Act>
            </>
          )}
        </div>
        {reply && !asking && (
          <p className="ask-reply" role="status">
            {reply}
          </p>
        )}
      </div>

      {swapping && (
        <div className="sheet-backdrop" onClick={() => setSwapping(null)}>
          <div
            className="sheet"
            role="dialog"
            aria-label={`Swap ${SLOT_NAME[swapping]}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sheet-head">
              <span className="sheet-title">{SLOT_NAME[swapping]}</span>
              <IconButton name="close" label="Close" onClick={() => setSwapping(null)} size={16} />
            </div>
            {options.length <= 1 && <p className="meta">This piece is one of a kind in your closet.</p>}
            <ul className="swap-grid">
              {options.map((o) => (
                <li key={o.id}>
                  <button
                    type="button"
                    className={`well swap-opt${slots[swapping] === o.id ? " swap-on" : ""}`}
                    aria-label={o.name}
                    aria-pressed={slots[swapping] === o.id}
                    onClick={() => {
                      setSlots({ ...slots, [swapping]: o.id });
                      setSwapping(null);
                    }}
                  >
                    <BlobImage blob={o.thumb} alt="" className="well-img" />
                  </button>
                </li>
              ))}
            </ul>
            {OPTIONAL.includes(swapping) && slots[swapping] && (
              <button
                type="button"
                className="quiet"
                onClick={() => {
                  setSlots({ ...slots, [swapping]: null });
                  setSwapping(null);
                }}
              >
                Wear without {SLOT_NAME[swapping].toLowerCase()}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
