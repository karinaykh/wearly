// Local runner for the same bundle deployed to the private Site.
import { createServer } from "node:http";
import { mkdir, open } from "node:fs/promises";
import { localUsageDB } from "./local-usage.mjs";
import { extname, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: {
  host: { type: "string", default: "127.0.0.1" }, port: { type: "string", default: process.env.PORT || "5173" },
  strictPort: { type: "boolean" }, build: { type: "boolean" },
} });
if (values.build) await import("./build.mjs");
const { default: worker } = await import("../dist/server/index.js");
await mkdir(".wearly-local", { recursive: true });
const DB = localUsageDB(".wearly-local/tester-usage.sqlite");
const root = resolve("dist/client");
const mime = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css",
  ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".json": "application/json" };
const ASSETS = {
  async fetch(request) {
    const path = decodeURIComponent(new URL(request.url).pathname);
    const file = resolve(root, "." + (path === "/" ? "/index.html" : path));
    if (!file.startsWith(root + sep)) return new Response(null, { status: 404 });
    let handle;
    try {
      handle = await open(file);
      const stat = await handle.stat();
      if (!stat.isFile()) return new Response(null, { status: 404 });
      return new Response(request.method === "HEAD" ? null : await handle.readFile(),
        { headers: { "Content-Type": mime[extname(file)] || "application/octet-stream", "Content-Length": String(stat.size) } });
    } catch { return new Response(null, { status: 404 }); }
    finally { await handle?.close(); }
  },
};

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://" + req.headers.host);
    const method = req.method;
    // A fixed local account keeps preview limits realistic. The deployed Worker trusts only Sites dispatch.
    const options = { method, headers: { ...req.headers, "oai-authenticated-user-id": "local-preview" }, duplex: "half" };
    if (method !== "GET" && method !== "HEAD") options.body = Readable.toWeb(req);
    const response = await worker.fetch(new Request(url, options), { ...process.env, ASSETS, DB });
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) Readable.fromWeb(response.body).pipe(res);
    else res.end();
  } catch { res.writeHead(500); res.end(); }
}).listen(Number(values.port), values.host, () => console.log("Wearly Site listening on port " + values.port));
