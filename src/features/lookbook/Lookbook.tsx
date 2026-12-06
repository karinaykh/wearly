import { useMemo } from "react";
import { db, type SavedLook } from "../../db/db";
import { useLive } from "../../db/useLive";
import { Board, Swatches } from "../../components/Board";
import { StillHanger } from "../../components/Rail";
import { Act } from "../../components/Icon";

export function Lookbook({ onOpen, onCreate }: { onOpen: (look: SavedLook) => void; onCreate: () => void }) {
  const looks = useLive(() => db.looks.orderBy("savedAt").reverse().toArray(), []);
  const items = useLive(() => db.items.toArray(), []);
  const byId = useMemo(() => new Map((items ?? []).map((i) => [i.id, i])), [items]);
  if (!looks || !items) return null;

  if (looks.length === 0) {
    return (
      <section className="page empty">
        <h1 className="sr-only">Lookbook</h1>
        <StillHanger />
        <p className="empty-line">Your first look starts here.</p>
        <Act onClick={onCreate}>Create a look</Act>
      </section>
    );
  }

  return (
    <section className="page">
      <h1 className="sr-only">Lookbook</h1>
      <ul className="grid">
        {looks.map((look, i) => (
          <li key={look.id} className="placed" style={{ ["--i" as string]: Math.min(i, 8) }}>
            {/* The same quiet card as a Studio look, without the explanation: these looks are already chosen. */}
            <button type="button" className="tile look saved-look" onClick={() => onOpen(look)}>
              <span className="saved-board">
                <Board slots={look.slots} byId={byId} animate={false} />
                {Object.values(look.slots).some((id) => id && !byId.has(id)) && <span className="tag">A piece was removed</span>}
              </span>
              <span className="saved-foot">
                <span className="look-title saved-title">{look.title}</span>
                <Swatches slots={look.slots} byId={byId} />
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
