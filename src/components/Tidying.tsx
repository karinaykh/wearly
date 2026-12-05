import { Icon } from "./Icon";

/** "We still have your photo and are cleaning it up": a small swaying hanger and one word, on the piece itself. */
export function Tidying() {
  return (
    <span className="tag tidy-tag" role="status">
      <span className="tidy-hanger">
        <Icon name="hanger" size={14} />
      </span>
      Tidying
    </span>
  );
}
