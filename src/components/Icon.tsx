const PATHS = {
  arrow: { box: "0 0 36 16", d: "M2 8.4 C11 7.4 23 9 34 7.8 M34 7.8 L28.4 3.4 M34 7.8 L28.8 12.6" },
  plus: { box: "0 0 18 18", d: "M9 2.5 C9.2 6.5 8.8 11.5 9 15.5 M2.5 9 C6.5 8.8 11.5 9.2 15.5 9" },
  more: { box: "0 0 20 20", d: "M4 10 h0.01 M10 10 h0.01 M16 10 h0.01" },
  filter: {
    box: "0 0 20 20",
    d: "M3 6 H11 M15 6 H17 M3 14 H5 M9 14 H17 M13 4 a2 2 0 1 0 0.01 0 M7 12 a2 2 0 1 0 0.01 0",
  },
  mic: {
    box: "0 0 20 22",
    d: "M10 2.5 C8.3 2.5 7.4 3.6 7.4 5.2 V10 C7.4 11.6 8.3 12.7 10 12.7 C11.7 12.7 12.6 11.6 12.6 10 V5.2 C12.6 3.6 11.7 2.5 10 2.5 Z M4.5 10 C4.5 13.4 6.8 15.4 10 15.4 C13.2 15.4 15.5 13.4 15.5 10 M10 15.4 V19.5",
  },
  close: { box: "0 0 18 18", d: "M4 4 L14 14 M14 4 L4 14" },
  back: { box: "0 0 18 18", d: "M11.5 3.5 L5.5 9 L11.5 14.5" },
  check: { box: "0 0 20 20", d: "M4 10.6 C5.8 12 7.2 13.5 8.4 15.3 C10.6 10.8 13.2 7.4 16.4 4.6" },
  rotate: { box: "0 0 24 24", d: "M20 12a8 8 0 1 1-2.6-5.9M20 4v4.5h-4.5" },
  lock: {
    box: "0 0 20 22",
    d: "M5.5 10 V6.8 C5.5 1.4 14.5 1.4 14.5 6.8 V10 M3.5 10 H16.5 C17.3 10 17.8 10.5 17.8 11.3 V18.7 C17.8 19.5 17.3 20 16.5 20 H3.5 C2.7 20 2.2 19.5 2.2 18.7 V11.3 C2.2 10.5 2.7 10 3.5 10 Z",
  },
  unlock: {
    box: "0 0 20 22",
    d: "M5.5 10 V6.2 C5.5 0.8 14.5 0.8 14.5 5.6 M3.5 10 H16.5 C17.3 10 17.8 10.5 17.8 11.3 V18.7 C17.8 19.5 17.3 20 16.5 20 H3.5 C2.7 20 2.2 19.5 2.2 18.7 V11.3 C2.2 10.5 2.7 10 3.5 10 Z",
  },
  swap: { box: "0 0 20 20", d: "M3 7 H16 M16 7 L12.5 3.5 M17 13 H4 M4 13 L7.5 16.5" },
  bin: {
    box: "0 0 20 20",
    d: "M4 5.5 H16 M8 5.5 V3.6 H12 V5.5 M5.5 5.5 L6.3 16.4 H13.7 L14.5 5.5 M8.5 8.5 V13.5 M11.5 8.5 V13.5",
  },
  bookmark: { box: "0 0 20 22", d: "M5 3 H15 V19 L10 15.2 L5 19 Z" },
  share: {
    box: "0 0 22 22",
    d: "M11 14 C10.8 10.5 11.2 6.5 11 3 M11 3 L6.8 7 M11 3 L15.2 7 M6.5 10.5 H5 C4.2 10.5 3.7 11 3.7 11.8 V18 C3.7 18.8 4.2 19.3 5 19.3 H17 C17.8 19.3 18.3 18.8 18.3 18 V11.8 C18.3 11 17.8 10.5 17 10.5 H15.5",
  },
  download: {
    box: "0 0 22 22",
    d: "M11 3 C11.2 7 10.8 11 11 14.5 M11 14.5 L6.5 10.2 M11 14.5 L15.5 10.2 M3.5 15.5 V18 C3.5 18.8 4 19.2 4.8 19.2 H17.2 C18 19.2 18.5 18.8 18.5 18 V15.5",
  },
  hanger: {
    box: "0 0 24 24",
    d: "M12 8.5V7.2a2 2 0 1 0-2-2M12 8.5l8.2 6.1c.9.7.4 2.1-.7 2.1H4.5c-1.1 0-1.6-1.4-.7-2.1L12 8.5Z",
  },
  spark: {
    box: "0 0 24 24",
    d: "M12 3.5v4M12 16.5v4M3.5 12h4M16.5 12h4M6.2 6.2l2.6 2.6M15.2 15.2l2.6 2.6M17.8 6.2l-2.6 2.6M8.8 15.2l-2.6 2.6",
  },
  book: {
    box: "0 0 24 24",
    d: "M12 6.5c-2-1.3-4.6-1.7-7.5-1.5v12.5c2.9-.2 5.5.2 7.5 1.5m0-12.5c2-1.3 4.6-1.7 7.5-1.5v12.5c-2.9-.2-5.5.2-7.5 1.5m0-12.5V19",
  },
  // garment glyphs for prompts and empty slots (never shown as a person's real clothes)
  top: {
    box: "30 30 64 72",
    d: "M55 35 C58 39 66.5 39 69.5 35 L80 40.5 L88.5 52.5 L82 57.5 L77 52.5 C76.5 68 77 82 77.8 96 C68 98 56 98 46.4 96 C47 82 47.6 68 47 52.5 L42 57.5 L35.5 52.5 L44 40.5 Z",
  },
  bottom: { box: "156 33 44 80", d: "M165 37 H191 L194.5 108 H181.5 L178.2 60 L174.5 108 H161.5 Z M165.2 43.5 H190.8" },
  dress: {
    box: "94 32 52 80",
    d: "M112 36 C112.5 42 111.5 46 110 50 C113 57 108 76 99 104 C112 109 128 109 141 104 C132 76 127 57 130 50 C128.5 46 127.5 42 128 36 C125 40.5 115 40.5 112 36 Z M110 50 C116 52.5 124 52.5 130 50",
  },
  shoe: {
    box: "0 0 60 34",
    d: "M5 11 C5 8 8 7.5 10 9 C14 13 20 16 27 17.5 C37 19.5 50 20 54 24.5 C55.5 26.5 55 29 52 29 H8 C6 29 5 28 5 26 Z M5 22.5 H54",
  },
  bag: {
    box: "0 0 48 48",
    d: "M9 20 H39 L42 43 C42 44.5 41 45 39.5 45 H8.5 C7 45 6 44.5 6 43 Z M16 20 C16 9 32 9 32 20 M20.5 28 H27.5",
  },
} as const;

export type IconName = keyof typeof PATHS;

/** Fine-line icon. Stroke stays the same weight at every size. */
export function Icon({ name, size = 18, height }: { name: IconName; size?: number; height?: number }) {
  const p = PATHS[name];
  const [, , w, h] = p.box.split(" ").map(Number);
  return (
    <svg className="icon" width={size} height={height ?? Math.round((size * h) / w)} viewBox={p.box} aria-hidden="true">
      <path d={p.d} pathLength={1} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** Main action: serif label over the blush marker, with a drawn arrow. */
export function Act({
  children,
  onClick,
  disabled,
  arrow = true,
  mark,
  twinkle,
}: {
  children: string;
  onClick?: () => void;
  disabled?: boolean;
  arrow?: boolean;
  /** A leading icon in place of the arrow, for an action that opens a conversation rather than moving on. */
  mark?: IconName;
  /** Wearly's touch: two pen-drawn twinkles tucked against the last letter, in place of the arrow. */
  twinkle?: boolean;
}) {
  return (
    <button type="button" className={`act${twinkle ? " act-twinkle" : ""}`} onClick={onClick} disabled={disabled}>
      {mark && <Icon name={mark} size={24} />}
      <span>
        {children}
        {twinkle && (
          <svg className="twinkle" width="1" height="1" aria-hidden="true">
            <g transform="scale(0.8)">
              <path d="M0.2 -9 C1 -3.6 2.6 -1.4 7 0.2 C2.8 1.2 1.2 3.4 -0.1 9.5 C-1 3.6 -2.6 1.6 -6.5 0 C-2.4 -1.2 -1 -3.4 0.2 -9 Z" />
              <path
                transform="translate(8 8.5) rotate(8)"
                d="M0 -4.2 C0.5 -1.6 1.3 -0.6 3.4 0.1 C1.3 0.6 0.5 1.6 0 4.4 C-0.5 1.6 -1.2 0.7 -3.2 0 C-1.2 -0.6 -0.5 -1.6 0 -4.2 Z"
              />
            </g>
          </svg>
        )}
      </span>
      {arrow && !mark && !twinkle && !disabled && <Icon name="arrow" size={32} />}
    </button>
  );
}

/** Icon-only action. The label is read by screen readers and never shown. */
export function IconButton({
  name,
  label,
  onClick,
  on,
  small = false,
  size,
}: {
  name: IconName;
  label: string;
  onClick?: () => void;
  on?: boolean;
  small?: boolean;
  size?: number;
}) {
  return (
    <button
      type="button"
      className={`ico${on ? " ico-on" : ""}${small ? " ico-sm" : ""}`}
      aria-label={label}
      aria-pressed={on}
      onClick={onClick}
    >
      <Icon name={name} size={size ?? (small ? 14 : 18)} />
    </button>
  );
}
