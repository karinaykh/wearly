import { Wordmark } from "../../components/Wordmark";
import { Act } from "../../components/Icon";

/**
 * The first screen: the name is the hero. Its hanger draws itself and settles on its hook, the promise
 * arrives a phrase at a time, then the way in. After that the hanger stirs now and then, and nothing else moves.
 */
export function Welcome({ onStart, onSample }: { onStart: () => void; onSample: () => void }) {
  return (
    <div className="welcome">
      <div className="welcome-hero">
        <Wordmark size={84} animate />
        <h1 className="welcome-tag">
          <span>Your closet.</span> <em>Endless looks.</em>
        </h1>
      </div>
      <div className="welcome-actions">
        <Act onClick={onStart}>Meet your wardrobe</Act>
        <button type="button" className="quiet" onClick={onSample}>
          or try a sample closet
        </button>
      </div>
    </div>
  );
}
