import { db } from "../../db/db";
import { useLive } from "../../db/useLive";
import { Wordmark } from "../../components/Wordmark";
import { Act, Icon, type IconName } from "../../components/Icon";
import type { Category } from "../../../shared/contracts.ts";

const PROMPTS: { label: string; icon: IconName; size: number; hint: string; counts: Category[] }[] = [
  { label: "Tops", icon: "top", size: 54, hint: "tops", counts: ["tops"] },
  { label: "Bottoms", icon: "bottom", size: 40, hint: "bottoms", counts: ["bottoms"] },
  { label: "Shoes", icon: "shoe", size: 64, hint: "shoes", counts: ["shoes"] },
  { label: "Bags", icon: "bag", size: 50, hint: "bags and layers", counts: ["bags", "layers"] },
];

/**
 * Progressive onboarding: a few favourites are enough. Each prompt opens the same photo picker with a
 * category hint (a hint, never a restriction). Nothing here is a quota; Skip is always available.
 */
export function FirstEdit({
  onPick,
  onDone,
  onStyle,
  onSample,
}: {
  onPick: (hint?: string) => void;
  onDone: () => void;
  onStyle: () => void;
  onSample: () => void;
}) {
  const items = useLive(() => db.items.toArray(), []) ?? [];
  const count = (cats: Category[]) => items.filter((i) => cats.includes(i.category)).length;
  const canStyle = (count(["tops"]) > 0 && count(["bottoms"]) > 0) || count(["dresses"]) > 0;
  const dresses = count(["dresses"]);

  return (
    <div className="first">
      <div className="first-wordmark">
        <Wordmark size={30} />
      </div>
      <h1 className="sr-only">Add a few favourite pieces</h1>

      {/* The pieces to start with hang on one rail: tap one to photograph it. Added pieces fill in with a count. */}
      <div className="first-hero">
        <div className="first-rail">
          {PROMPTS.map((p, k) => {
            const n = count(p.counts);
            return (
              <button
                key={p.label}
                type="button"
                className={`hung${n > 0 ? " hung-on" : ""}`}
                style={{ ["--i" as string]: k }}
                onClick={() => onPick(p.hint)}
              >
                <span className="hung-art">
                  <Icon name={p.icon} size={p.size * 0.82} />
                  {n > 0 && (
                    <span className="prompt-count" aria-label={`${n} added`}>
                      {n}
                    </span>
                  )}
                </span>
                <span className="hung-label">{p.label}</span>
              </button>
            );
          })}
        </div>
        <button type="button" className="quiet" onClick={() => onPick()}>
          or any photo of your clothes{dresses > 0 ? ` · ${dresses} ${dresses === 1 ? "dress" : "dresses"} added` : ""}
        </button>
      </div>

      <div className="first-foot">
        <span className="first-quiet">
          <button type="button" className="quiet" onClick={onDone}>
            {items.length > 0 ? "Go to my closet" : "Skip"}
          </button>
          {items.length === 0 && (
            <button type="button" className="quiet" onClick={onSample}>
              Try a sample closet
            </button>
          )}
        </span>
        {canStyle && <Act onClick={onStyle}>Create my first look</Act>}
      </div>
    </div>
  );
}
