import { build } from "esbuild";
import { copyFile, cp, mkdir, rm } from "node:fs/promises";
import { build as buildClient } from "vite";

await rm("dist", { recursive: true, force: true });
await buildClient({ mode: "sites", build: { outDir: "dist/client" } });
await build({
  entryPoints: ["sites/worker.ts"],
  outfile: "dist/server/index.js",
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
  loader: { ".md": "text" },
});
await mkdir("dist/.openai", { recursive: true });
await copyFile(".openai/hosting.json", "dist/.openai/hosting.json");
await cp("drizzle", "dist/.openai/drizzle", { recursive: true });
