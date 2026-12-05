/** Display colour for each P01 colour family (used for filter and brief chips only, never as a garment's measured colour). */
export const FAMILY_HEX: Record<string, string> = {
  white: "#FFFFFF",
  cream: "#F3EBDD",
  beige: "#D8C6A8",
  brown: "#6B4A36",
  black: "#26221F",
  grey: "#8E8E8E",
  navy: "#1F2A44",
  blue: "#5B84C4",
  green: "#6E8B5B",
  yellow: "#D9B43B",
  orange: "#D98A3B",
  red: "#B8433A",
  pink: "#E3A6B4",
  purple: "#8A6BB0",
  multicolour: "conic-gradient(#D9B43B, #B8433A, #5B84C4, #6E8B5B, #D9B43B)",
};

export const label = (v: string) => (v[0].toUpperCase() + v.slice(1)).replace(/_/g, " ");

/** Values present in a list, most common first, ignoring unknowns. */
export function present(values: string[]): string[] {
  const tally = new Map<string, number>();
  for (const v of values) if (v && v !== "unknown" && v !== "other") tally.set(v, (tally.get(v) ?? 0) + 1);
  return [...tally.entries()].sort((a, b) => b[1] - a[1]).map(([v]) => v);
}
