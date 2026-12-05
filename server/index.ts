import fs from "node:fs";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { intakeRouter } from "./routes/intake.ts";
import { styleRouter } from "./routes/style.ts";
import { restyleRouter } from "./routes/restyle.ts";
import { rateLimit } from "./rateLimit.ts";
import { editorialRouter } from "./routes/editorial.ts";
import { voiceRouter } from "./routes/voice.ts";
import { weatherRouter } from "./routes/weather.ts";
import { enhanceRouter } from "./routes/enhance.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(__dirname, "../dist");

const app = express();
app.set("trust proxy", true);
app.disable("x-powered-by");
app.use(express.json({ limit: "12mb" }));

const api = express.Router();
api.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

api.get("/health", (_req, res) => {
  res.json({ ok: true, service: "wearly", aiConfigured: Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_CLOUD_PROJECT) });
});

// Feature routes (intake, style, editorial) mount here.
// Model-backed routes share one per-visitor budget: enough to load and tidy a whole closet, not to drain the key.
const aiLimit = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: Number(process.env.AI_RATE_LIMIT_PER_5MIN) || 120,
});
api.use(["/intake", "/style", "/editorial", "/voice"], aiLimit);
api.use("/intake/enhance", enhanceRouter);
api.use("/intake", intakeRouter);
api.use("/weather", weatherRouter);
api.use("/voice", voiceRouter);
api.use("/editorial", editorialRouter);
api.use("/style/revise", restyleRouter);
api.use("/style", styleRouter);

// Unknown API routes must return JSON, never the SPA shell.
api.use((_req, res) => {
  res.status(404).json({ code: "not_found", message: "Unknown API route", retryable: false });
});

app.use("/api", api);
// Hashed build files never change, so they can be cached for good. The page itself must always be
// re-checked: a cached page from an older deploy would point at build files that no longer exist.
app.use(
  express.static(dist, {
    index: false,
    setHeaders: (res, file) => {
      if (file.includes(`${path.sep}assets${path.sep}`)) res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    },
  }),
);
// A build file that isn't there is a 404, never the page (which would break the app with a blank screen).
app.get(/^\/assets\//, (_req, res) => {
  res.status(404).type("text/plain").send("Not found");
});
const PAGE_TAG = `"page-${Date.now().toString(36)}"`;
app.get(/^(?!\/api).*/, (req, res) => {
  // no-store, and no ETag/Last-Modified: on Cloud Run every build has the same file date and the page is always the
  // same size, so validators are identical across deploys and a browser would be told its old page is still current.
  // The ETag is unique to each server start, so a browser holding an older page never gets "not modified".
  res.set({ "Cache-Control": "no-store", ETag: PAGE_TAG });
  if (req.headers["if-none-match"] === PAGE_TAG) return void res.status(304).end();
  res.status(200).type("html").end(fs.readFileSync(path.join(dist, "index.html")));
});

const port = Number(process.env.PORT) || 8080;
app.listen(port, "0.0.0.0", () => {
  console.log(`wearly listening on ${port}`);
});
