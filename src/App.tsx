import { useEffect, useRef, useState } from "react";
import type { Look } from "../shared/contracts.ts";
import { db, type ClosetItem } from "./db/db";
import { useLive } from "./db/useLive";
import { clearOnboarding, preference } from "./db/siteCloset";
import { Welcome } from "./features/onboarding/Welcome";
import { FirstEdit } from "./features/onboarding/FirstEdit";
import { Closet } from "./features/closet/Closet";
import { GarmentPage } from "./features/closet/GarmentPage";
import { ImportFlow } from "./features/intake/ImportFlow";
import { Studio } from "./features/studio/Studio";
import { Editor } from "./features/studio/Editor";
import { Lookbook } from "./features/lookbook/Lookbook";
import { StyleCard } from "./features/share/StyleCard";
import { TabBar, type Tab } from "./components/TabBar";
import { Wordmark } from "./components/Wordmark";
import { Icon, IconButton } from "./components/Icon";
import { Confirm } from "./components/Confirm";
import { loadSampleCloset, newSamplePieces } from "./lib/sample";

const ENTERED = "wearly.entered";
const ONBOARDED = "wearly.onboarded";

const privateSite = import.meta.env.MODE === "sites";
const resetLink = new URLSearchParams(location.search).has("reset");

async function startOver() {
  if (privateSite) {
    await db.reset();
    clearOnboarding();
  } else {
    await db.delete();
    clearOnboarding();
    location.replace(location.pathname);
  }
}

// The original demo shortcut operates only on the demo's browser database.
if (resetLink && !privateSite) void startOver();

export default function App({ hasCloset = false }: { hasCloset?: boolean }) {
  const [entered, setEntered] = useState(() => hasCloset || localStorage.getItem(preference(ENTERED)) === "1");
  const [onboarded, setOnboarded] = useState(() => localStorage.getItem(preference(ONBOARDED)) === "1" ||
    (hasCloset && localStorage.getItem(preference(ENTERED)) !== "1"));
  useEffect(() => {
    // A returning owner's new device goes to Closet. Someone currently adding their
    // first favourites can still finish the existing onboarding at their own pace.
    if (hasCloset && localStorage.getItem(preference(ENTERED)) !== "1") {
      localStorage.setItem(preference(ENTERED), "1");
      localStorage.setItem(preference(ONBOARDED), "1");
      setEntered(true);
      setOnboarded(true);
    }
  }, [hasCloset]);
  const [tab, setTab] = useState<Tab>("closet");
  const [picked, setPicked] = useState<{ files: File[]; hint?: string } | null>(null);
  const [garment, setGarment] = useState<ClosetItem | null>(null);
  // Pieces the person wants in every look, in the order they chose them.
  const [keptIds, setKeptIds] = useState<string[]>([]);
  const [styleNow, setStyleNow] = useState(false);
  const [editing, setEditing] = useState<{ look: Look; locked: string[]; savedId?: string } | null>(null);
  const [sharing, setSharing] = useState<Look | null>(null);
  const [menu, setMenu] = useState(false);
  const [asking, setAsking] = useState(() => privateSite && new URLSearchParams(location.search).has("reset"));
  useEffect(() => {
    if (privateSite && resetLink) {
      const url = new URL(location.href);
      url.searchParams.delete("reset");
      history.replaceState(history.state, "", url);
    }
  }, []);
  const [toast, setToast] = useState<{ text: string; ok: boolean; busy?: boolean } | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const hint = useRef<string | undefined>(undefined);
  const hasSample = (useLive(() => db.items.where("origin").equals("sample").count(), []) ?? 0) > 0;
  useEffect(() => {
    const notify = (event: Event) => setToast({ text: (event as CustomEvent<string>).detail, ok: false });
    window.addEventListener("wearly-sync-notice", notify);
    return () => window.removeEventListener("wearly-sync-notice", notify);
  }, []);
  // A closet that already holds an older sample is offered the pieces added since.
  const [moreSample, setMoreSample] = useState(0);
  useEffect(() => {
    if (menu) void newSamplePieces().then(setMoreSample);
  }, [menu]);

  useEffect(() => {
    // a toast that says something is still happening stays until it is replaced
    if (!toast || toast.busy) return;
    const t = setTimeout(() => setToast(null), 2800);
    return () => clearTimeout(t);
  }, [toast]);

  // The phone's own chooser offers camera and gallery, so there is no in-app "take or upload" step.
  const pick = (h?: string) => {
    hint.current = h;
    picker.current?.click();
  };

  const finish = (next: Tab) => {
    localStorage.setItem(preference(ENTERED), "1");
    localStorage.setItem(preference(ONBOARDED), "1");
    setEntered(true);
    setOnboarded(true);
    setTab(next);
  };

  const useSample = async () => {
    setToast({ text: hasSample ? "Updating the sample closet…" : "Adding the sample closet…", ok: true, busy: true });
    try {
      const { added, updated } = await loadSampleCloset();
      finish("closet");
      setToast(null);
      if (added > 0) setToast({ text: `${added} sample ${added === 1 ? "piece" : "pieces"} added`, ok: true });
      else if (updated > 0) setToast({ text: "Sample closet updated", ok: true });
    } catch {
      setToast({ text: "The sample closet couldn't load", ok: false });
    }
  };

  let screen;
  if (!entered) {
    screen = (
      <Welcome
        onStart={() => {
          localStorage.setItem(preference(ENTERED), "1");
          setEntered(true);
        }}
        onSample={useSample}
      />
    );
  } else if (!onboarded) {
    screen = <FirstEdit onPick={pick} onDone={() => finish("closet")} onStyle={() => finish("studio")} onSample={useSample} />;
  } else {
    screen = (
      <div className="shell">
        <header className="shell-header">
          <Wordmark size={30} />
          <span className="bar-end">
            {tab === "closet" && <IconButton name="plus" label="Add pieces" onClick={() => pick()} size={17} />}
            <IconButton name="more" label="More" onClick={() => setMenu(true)} size={18} />
          </span>
        </header>
        <main className="shell-main">
          {tab === "closet" && <Closet onAdd={() => pick()} onOpen={setGarment} onSample={useSample} />}
          {/* Studio is always there, only hidden, so its looks and choices survive a visit to another tab. */}
          <div style={{ display: tab === "studio" ? "contents" : "none" }}>
            <Studio
              keptIds={keptIds}
              onKeep={setKeptIds}
              startNow={styleNow}
              onStarted={() => setStyleNow(false)}
              onOpenLook={(look, locked) => setEditing({ look, locked })}
              onAdd={() => pick()}
            />
          </div>
          {tab === "lookbook" && (
            <Lookbook onOpen={(look) => setEditing({ look, locked: [], savedId: look.id })} onCreate={() => setTab("studio")} />
          )}
        </main>
        <TabBar active={tab} onChange={setTab} />
      </div>
    );
  }

  return (
    <>
      {screen}

      <input
        ref={picker}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          // Up to four photos at once: each is a Gemini call, and four keeps the wait and the review screen reasonable.
          const all = [...(e.target.files ?? [])];
          const files = all.slice(0, 4);
          e.target.value = "";
          if (all.length > 4) setToast({ text: "Adding the first four photos", ok: true });
          if (files.length) setPicked({ files, hint: hint.current });
        }}
      />

      {garment && (
        <GarmentPage
          item={garment}
          onClose={() => setGarment(null)}
          onStyle={(item) => {
            setGarment(null);
            setKeptIds([item.id]);
            setStyleNow(true);
            setTab("studio");
          }}
        />
      )}

      {editing && (
        <Editor
          key={editing.savedId ?? editing.look.title + Object.values(editing.look.slots).join()}
          look={editing.look}
          locked={editing.locked}
          savedId={editing.savedId}
          onClose={() => setEditing(null)}
          covered={!!sharing}
          onShare={setSharing}
          onSaved={(saved) => setToast({ text: saved ? "Look saved" : "Removed from your Lookbook", ok: true })}
        />
      )}

      {sharing && <StyleCard look={sharing} onClose={() => setSharing(null)} />}

      {picked && (
        <ImportFlow
          key={picked.files[0].name + picked.files[0].lastModified + picked.files.length}
          files={picked.files}
          hint={picked.hint}
          onClose={() => setPicked(null)}
          onRetry={() => {
            setPicked(null);
            pick(picked.hint);
          }}
          onAdded={(n) => {
            setPicked(null);
            setToast({ text: `${n} ${n === 1 ? "piece" : "pieces"} added`, ok: true });
          }}
        />
      )}

      {asking && (
        <Confirm
          line="Start over?"
          detail={privateSite ? "This clears your pieces, saved looks and editorial pages on all your devices." : "This clears the closet and looks saved in this browser."}
          action="Start over"
          onNo={() => setAsking(false)}
          onYes={() => void startOver().catch(() => { setAsking(false); setToast({ text: "Couldn’t clear your closet. Please try again.", ok: false }); })}
        />
      )}

      {menu && (
        <div className="sheet-backdrop" onClick={() => setMenu(false)}>
          <div className="sheet menu" role="dialog" aria-label="More" onClick={(e) => e.stopPropagation()}>
            {(!hasSample || moreSample > 0) && (
              <button
                type="button"
                className="quiet"
                onClick={() => {
                  setMenu(false);
                  void useSample();
                }}
              >
                {hasSample ? "Update the sample closet" : "Add the sample closet"}
              </button>
            )}
            <button
              type="button"
              className="quiet"
              onClick={() => {
                setMenu(false);
                setAsking(true);
              }}
            >
              Start over
            </button>
          </div>
        </div>
      )}

      {toast && (
        <div className="toast" role="status" style={toast.ok ? undefined : { color: "var(--error-text)" }}>
          {toast.busy ? (
            <span className="tidy-hanger">
              <Icon name="hanger" size={16} />
            </span>
          ) : (
            toast.ok && <Icon name="check" size={18} />
          )}
          {toast.text}
        </div>
      )}
    </>
  );
}
