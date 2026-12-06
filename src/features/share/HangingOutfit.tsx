import { SLOTS, type Look } from "../../../shared/contracts.ts";
import { db, type ClosetItem } from "../../db/db";
import { useLive } from "../../db/useLive";
import { useCutouts } from "../../components/Board";

/**
 * Waiting for the Style Card: this outfit's own pieces hang on the rail and sway until the page is ready.
 * Indeterminate by design, like the Rail. Only real closet photos are shown.
 */
export function HangingOutfit({ look }: { look: Look }) {
  const ids = SLOTS.map((s) => look.slots[s]).filter((id): id is string => !!id);
  const rows = useLive(() => db.items.bulkGet(ids), [ids.join("|")]) ?? [];
  const items = rows.filter((r): r is ClosetItem => !!r);
  const cutouts = useCutouts(items);

  return (
    <div className="hung-rail" aria-hidden="true">
      <svg className="ink hung-line" viewBox="0 0 100 8" preserveAspectRatio="none">
        <path d="M1 4.2 C30 3.2 70 5.2 99 3.8" />
      </svg>
      <ul className="hung-row">
        {items.map((item, i) => {
          const cut = cutouts.get(item.id);
          return (
            <li key={item.id} className="hung-item" style={{ ["--i" as string]: i }}>
              {/* The hook passes in front of the card and ends in an eyelet, so the card hangs from it. */}
              <svg className="ink hung-hook" width="22" height="36" viewBox="54 19 16 26">
                <path d="M58.5 25.5 C58.5 22.5 60.5 21 62.5 21 C65 21 66.5 23 66 25.2 C65.6 27.3 62.3 28 62.3 31 V40.4" />
                <path className="hung-eye" d="M60.6 42 a1.7 1.7 0 1 0 3.4 0 a1.7 1.7 0 1 0 -3.4 0" />
              </svg>
              {cut && (
                <span className="hung-piece placed" style={{ background: cut.bg, ["--i" as string]: i }}>
                  <img src={cut.url} alt="" />
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
