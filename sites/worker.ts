import { style } from "../server/workflows/style.ts";
import { revise } from "../server/workflows/restyle.ts";
import { editorialBrief } from "../server/workflows/editorial.ts";
import { weather } from "../server/workflows/weather.ts";
import type { Reply } from "../server/workflows/runtime.ts";
import p07 from "../server/prompts/p07.md";
import p09 from "../server/prompts/p09.md";
import { analyse, card, enhance, magazineSnapshot, voice } from "./media.ts";
import { openAI, type ModelSettings } from "./openai.ts";
import { ApiProblem } from "./problem.ts";
import { checkMonthlyBudget } from "./budget.ts";
import { admitAttempt, imageRequestId, UsageProblem, withImageQuota, type UsageDB } from "./testerUsage.ts";

interface Environment extends ModelSettings {
  ASSETS: { fetch(request: Request): Promise<Response> };
  DB: UsageDB;
}

const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const json = (value: unknown, status = 200) => Response.json(value, { status, headers });
function problem(err: ApiProblem) {
  const res = json({ code: err.code, message: err.message, retryable: err.retryable }, err.status);
  if (err instanceof UsageProblem && err.retryAfter !== undefined) res.headers.set("Retry-After", String(err.retryAfter));
  return res;
}

async function workflow(run: (res: Reply) => Promise<unknown>) {
  let status = 200;
  let body: unknown;
  const reply: Reply = {
    status(code) { status = code; return this; },
    json(data) { body = data; },
  };
  await run(reply);
  return json(body, status);
}

const routes = new Set(["/api/style", "/api/style/revise", "/api/editorial/brief", "/api/editorial/card",
  "/api/intake/analyse", "/api/intake/enhance", "/api/voice"]);

async function readBody(req: Request, multipart: boolean, maxBytes: number) {
  const type = req.headers.get("Content-Type") ?? "";
  if (!(multipart ? /^multipart\/form-data\b/i : /^application\/json\b/i).test(type))
    throw new ApiProblem(415, "unsupported_type", "The request format could not be read.");
  const tooLarge = () => new ApiProblem(413, "body_too_large", "That upload is too large. Try a smaller one.");
  if (Number(req.headers.get("Content-Length")) > maxBytes) throw tooLarge();
  const reader = req.body?.getReader();
  if (!reader) throw new ApiProblem(400, "invalid_request", "The request is empty.");
  const parts: ArrayBuffer[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) { await reader.cancel(); throw tooLarge(); }
    parts.push(new Uint8Array(value).buffer);
  }
  const body = new Response(new Blob(parts), { headers: { "Content-Type": type } });
  try { return multipart ? await body.formData() : await body.json(); }
  catch { throw new ApiProblem(400, "invalid_request", "The request could not be read."); }
}

async function serve(req: Request, env: Environment) {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/$/, "");
  if (path !== "/api" && !path.startsWith("/api/")) {
    if (req.method !== "GET" && req.method !== "HEAD") return new Response(null, { status: 405 });
    const staticResponse = await env.ASSETS.fetch(req);
    if (staticResponse.status !== 404 || !req.headers.get("Accept")?.includes("text/html") || /\/[^/]+\.[^/]+$/.test(path)) return staticResponse;
    return env.ASSETS.fetch(new Request(new URL("/index.html", url), req));
  }
  if (path === "/api/health" && req.method === "GET") return json({ ok: true, service: "wearly", aiConfigured: Boolean(env.OPENAI_API_KEY) });
  if (path === "/api/weather" && req.method === "GET") return workflow(res => weather(Object.fromEntries(url.searchParams), res));
  if (!routes.has(path)) throw new ApiProblem(404, "not_found", "Unknown API route.");
  if (req.method !== "POST") throw new ApiProblem(405, "method_not_allowed", "This action requires a POST request.");
  const origin = req.headers.get("Origin");
  if ((origin && origin !== url.origin) || req.headers.get("Sec-Fetch-Site") === "cross-site")
    throw new ApiProblem(403, "wrong_origin", "Open Wearly to make this request.");
  const browser = req.headers.get("X-Wearly-Browser");
  if (browser !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(browser))
    throw new ApiProblem(400, "invalid_browser", "Open Wearly to make this request.");
  // A guest identifier only groups usage. This Site serves no private records by browser ID.
  // Already-open older clients can finish their requests with their Sites identity.
  const account = browser ? "browser:" + browser.toLowerCase() : req.headers.get("oai-authenticated-user-id")?.trim();
  if (!account) throw new ApiProblem(400, "browser_required", "Open Wearly to make this request.");
  if (!env.DB) throw new ApiProblem(503, "usage_unavailable", "The stylist is unavailable. Please try again.", true);
  await checkMonthlyBudget(env.DB);
  const ai = openAI(env, req.signal);
  if (path !== "/api/intake/enhance" && path !== "/api/editorial/card") {
    await admitAttempt(env.DB, account, path === "/api/intake/analyse" ? "recognition" : "other");
  }
  if (path === "/api/voice") return json(await voice(await readBody(req, true, 2 * 1024 * 1024 + 4096) as FormData, ai));
  if (path === "/api/intake/analyse") return json(await analyse(await readBody(req, true, 10 * 1024 * 1024 + 4096) as FormData, ai));
  const body = await readBody(req, false, 12 * 1024 * 1024);
  switch (path) {
    case "/api/style": return workflow(res => style(body, res, ai, p07));
    case "/api/style/revise": return workflow(res => revise(body, res, ai, p07));
    case "/api/editorial/brief": return workflow(res => editorialBrief(body, res, ai, p09));
    case "/api/editorial/card": {
      const snapshot = magazineSnapshot(body);
      return withImageQuota(env.DB, account, "editorial", await imageRequestId(req, snapshot), snapshot.count, async () => {
        const notes = await workflow(res => editorialBrief(snapshot, res, ai, p09));
        if (!notes.ok) return notes;
        return json(await card(snapshot, await notes.json(), ai));
      });
    }
    case "/api/intake/enhance":
      return withImageQuota(env.DB, account, "tidy", await imageRequestId(req, body), 1, async () => json(await enhance(body, ai)));
    default: throw new ApiProblem(404, "not_found", "Unknown API route.");
  }
}

export default {
  async fetch(request: Request, env: Environment) {
    try { return await serve(request, env); }
    catch (err) {
      return problem(err instanceof ApiProblem ? err : new ApiProblem(502, "service_unavailable", "Wearly couldn’t finish that just now. Please try again.", true));
    }
  },
};
