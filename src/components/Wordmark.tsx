import { useId } from "react";
import { HANGER_CENTRE, HANGER_OUTLINE, HANGER_VIEWBOX } from "./hangerPath";

/**
 * The wearly. wordmark: Cormorant Garamond Medium with a pen-drawn hanger standing in for the "a".
 * The hanger's thick and thin strokes follow the font's own contrast (see hangerPath.ts).
 */
export function Wordmark({ size = 30, animate = false }: { size?: number; animate?: boolean }) {
  return (
    <span className={`wm${animate ? " wm-animate" : ""}`} style={{ fontSize: size }} role="img" aria-label="wearly.">
      <span aria-hidden="true">we</span>
      <Hanger className="wm-hanger" animate={animate} />
      <span aria-hidden="true">rly.</span>
    </span>
  );
}

/** The hanger glyph on its own. When animated, a wide stroke along the centre line is revealed through the outline. */
export function Hanger({ className = "", animate = false }: { className?: string; animate?: boolean }) {
  const clipId = useId();
  return (
    <svg className={className} viewBox={HANGER_VIEWBOX} aria-hidden="true">
      {animate ? (
        <g className="hanger-swing">
          <clipPath id={clipId}>
            <path d={HANGER_OUTLINE} />
          </clipPath>
          <path
            className="hanger-draw"
            d={HANGER_CENTRE}
            pathLength={1}
            fill="none"
            stroke="currentColor"
            strokeWidth={10}
            strokeLinecap="round"
            strokeLinejoin="round"
            clipPath={`url(#${clipId})`}
          />
        </g>
      ) : (
        <path d={HANGER_OUTLINE} fill="currentColor" />
      )}
    </svg>
  );
}
