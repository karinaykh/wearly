/**
 * Signature waiting state: three pieces swaying from their hooks on a clothing rail.
 * Indeterminate by design — it never implies progress. Pair it with real status text.
 */
export function Rail({ width = 236 }: { width?: number }) {
  return (
    <svg className="rail ink" width={width} viewBox="0 0 240 114" aria-hidden="true">
      <path d="M14 21.5 C70 19.8 170 23.2 226 20.8" />
      <path
        d="M11 21.6 a3 3 0 1 0 6 0 a3 3 0 1 0 -6 0 M223 20.9 a3 3 0 1 0 6 0 a3 3 0 1 0 -6 0"
        fill="var(--canvas)"
      />
      <g className="sway" style={{ transformOrigin: "62.3px 21px" }}>
        <path d="M58.5 25.5 C58.5 22.5 60.5 21 62.5 21 C65 21 66.5 23 66 25.2 C65.6 27.3 62.3 28 62.3 31 V34" />
        <path
          fill="var(--brand-periwinkle)"
          d="M55 35 C58 39 66.5 39 69.5 35 L80 40.5 L88.5 52.5 L82 57.5 L77 52.5 C76.5 68 77 82 77.8 96 C68 98 56 98 46.4 96 C47 82 47.6 68 47 52.5 L42 57.5 L35.5 52.5 L44 40.5 Z"
        />
        <path d="M62.3 39 V46 M59 62 h0.01 M59 72 h0.01" />
      </g>
      <g className="sway sway-b" style={{ transformOrigin: "120px 21.6px" }}>
        <path d="M116.2 26 C116.2 23 118.2 21.5 120.2 21.5 C122.7 21.5 124.2 23.5 123.7 25.7 C123.3 27.8 120 28.5 120 31.5 V34 M120 34 L112 36 M120 34 L128 36" />
        <path
          fill="var(--brand-blush)"
          d="M112 36 C112.5 42 111.5 46 110 50 C113 57 108 76 99 104 C112 109 128 109 141 104 C132 76 127 57 130 50 C128.5 46 127.5 42 128 36 C125 40.5 115 40.5 112 36 Z"
        />
        <path d="M110 50 C116 52.5 124 52.5 130 50 M113 70 C112 82 109 94 106.5 105.6 M127 70 C128 82 131 94 133.5 105.6" />
      </g>
      <g className="sway sway-c" style={{ transformOrigin: "178px 21.2px" }}>
        <path d="M174.2 25.6 C174.2 22.6 176.2 21.1 178.2 21.1 C180.7 21.1 182.2 23.1 181.7 25.3 C181.3 27.4 178 28.1 178 31.1 V33.5 M178 33.5 L165 37 M178 33.5 L191 37" />
        <path fill="var(--brand-matcha)" d="M165 37 H191 L194.5 108 H181.5 L178.2 60 L174.5 108 H161.5 Z" />
        <path d="M165.2 43.5 H190.8 M178.2 43.5 V60 M168 48 C169 51 171.5 52.5 174 52.5" />
      </g>
    </svg>
  );
}

/** Still illustration for empty and error states: an ink hanger over one blush marker stroke. */
export function StillHanger({ width = 120 }: { width?: number }) {
  return (
    <svg className="ink" width={width} viewBox="0 0 120 80" aria-hidden="true">
      <path className="marker" d="M22 70 C48 66.5 78 71.5 100 67.5" />
      <path d="M54.5 15.5 C54.5 10.5 57.5 8 60.5 8 C64.2 8 66.5 11 65.8 14.3 C65.2 17.5 60 18.6 60 23 V27" />
      <path d="M60 27 C48 36 30 46 13 55.5 C8.5 58 10 64.5 15.5 64.5 H104.5 C110 64.5 111.5 58 107 55.5 C90 46 72 36 60 27 Z" />
    </svg>
  );
}
