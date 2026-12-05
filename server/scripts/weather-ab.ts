// Re-runnable check of how the stylist's context notes and look order respond to weather.
// Same sample closet and occasion every time; only the weather changes.
//
//   1. start the server:  PORT=8098 npx tsx --env-file=.env server/index.ts
//   2. run:               npx tsx server/scripts/weather-ab.ts [baseUrl]
//
// Expected: the storm run leads with a closed-shoe look and any sandals look carries a caution;
// the clear run leaves weather null unless a piece is a trade-off; occasion and preferences stay null.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { StyleRequest, StyleResponse, WardrobeSnapshotItem } from "../../shared/contracts.ts";

const base = process.argv[2] || "http://127.0.0.1:8098";
const here = path.dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(
  fs.readFileSync(path.resolve(here, "../../public/sample-wardrobe/manifest.json"), "utf8"),
) as { items: Array<WardrobeSnapshotItem & { image: string; thumb: string }> };
const wardrobe: WardrobeSnapshotItem[] = manifest.items.map(({ image: _i, thumb: _t, ...rest }) => rest);
const nameOf = new Map(wardrobe.map((w) => [w.id, w.name]));

const runs: Array<[string, string | null]> = [
  ["STORM", "29°C and thunderstorms now, 25–30°C today, rain likely (96%)"],
  ["CLEAR", "27°C and clear now, 24–29°C today"],
  ["NO WEATHER", null],
];

for (const [label, summary] of runs) {
  const body: StyleRequest = {
    brief: { occasion: "Dinner", weather: summary ? { summary, source: "sample" } : null },
    anchorItemId: null,
    lockedItemIds: [],
    excludedItemIds: [],
    excludedCategories: [],
    requestedLooks: 3,
    wardrobe,
  };
  const started = Date.now();
  const res = await fetch(`${base}/api/style`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const out = (await res.json()) as StyleResponse & { code?: string; message?: string };
  console.log(`\n===== ${label}: ${summary ?? "(none)"}`);
  if (!res.ok || !out.looks) {
    console.log(`  HTTP ${res.status} ${out.code ?? ""} ${out.message ?? ""}`);
    continue;
  }
  console.log(
    `  status=${out.status} looks=${out.looks.length} rejected=${out.meta.rejectedLooks} ` +
      `${((Date.now() - started) / 1000).toFixed(1)}s prompt=${out.meta.promptVersion}`,
  );
  out.looks.forEach((l, i) => {
    const n = (id: string | null) => (id ? nameOf.get(id) ?? id : "none");
    console.log(`  ${i + 1}. ${l.title}`);
    console.log(`     shoes: ${n(l.slots.shoes)} | layer: ${n(l.slots.layer)}`);
    console.log(`     rationale: ${l.rationale}`);
    console.log(`     weather: ${l.contextConsiderations.weather ?? "null"}`);
    console.log(`     occasion: ${l.contextConsiderations.occasion ?? "null"}`);
    console.log(`     preferences: ${l.contextConsiderations.preferences ?? "null"}`);
  });
}
