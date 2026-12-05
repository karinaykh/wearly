import { GoogleGenAI, ThinkingLevel, type Part } from "@google/genai";

export type GeminiErrorKind = "not_configured" | "timeout" | "rate_limited" | "blocked" | "bad_json" | "provider";

export class GeminiError extends Error {
  kind: GeminiErrorKind;
  constructor(kind: GeminiErrorKind, message: string) {
    super(message);
    this.name = "GeminiError";
    this.kind = kind;
  }
}

export function reasoningModel(): string {
  return process.env.GEMINI_REASONING_MODEL || "gemini-4-hydrogen";
}

const RETRY_DELAYS_MS = [2000, 4000, 8000, 12000, 16000];

// Providers reject bursts with 429, so calls queue in-process.
function limiter(max: number) {
  let active = 0;
  const waiters: Array<() => void> = [];
  return {
    async acquire(): Promise<void> {
      if (active < max) {
        active++;
        return;
      }
      await new Promise<void>((resolve) => waiters.push(resolve));
    },
    release(): void {
      const next = waiters.shift();
      if (next) next();
      else active--;
    },
  };
}
const textQueue = limiter(Math.max(1, Number(process.env.GEMINI_MAX_CONCURRENCY) || 3));
const imageQueue = limiter(Math.max(1, Number(process.env.GEMINI_IMAGE_MAX_CONCURRENCY) || 3));

// Two possible backends: the Gemini API key (preferred) and Vertex AI with the service account.
// If the key is refused or stays rate limited, calls move to Vertex for a few minutes.
const FAILOVER_MS = 5 * 60 * 1000;
let keyClient: GoogleGenAI | null = null;
let vertexClient: GoogleGenAI | null = null;
let failoverUntil = 0;

const hasKey = () => Boolean(process.env.GEMINI_API_KEY);
const hasVertex = () => Boolean(process.env.GOOGLE_CLOUD_PROJECT);

function getClient(): GoogleGenAI {
  if (hasKey() && (Date.now() >= failoverUntil || !hasVertex())) {
    // GEMINI_API_KEY_VERTEX=true sends the key to Vertex AI (express mode) instead of the Gemini API.
    keyClient ??= new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      vertexai: process.env.GEMINI_API_KEY_VERTEX === "true",
    });
    return keyClient;
  }
  if (!hasVertex()) {
    throw new GeminiError("not_configured", "Neither GEMINI_API_KEY nor GOOGLE_CLOUD_PROJECT is set");
  }
  vertexClient ??= new GoogleGenAI({
    vertexai: true,
    project: process.env.GOOGLE_CLOUD_PROJECT,
    location: process.env.GOOGLE_CLOUD_LOCATION || "global",
  });
  return vertexClient;
}

/** True when the failed call should be retried once on the other backend. */
function failOver(status: number | undefined, msg: string, attempt: number): boolean {
  if (!hasKey() || !hasVertex() || Date.now() < failoverUntil) return false;
  const keyRefused = status === 401 || status === 403 || (status === 400 && /api key/i.test(msg));
  const stillBusy = (status === 429 || status === 503) && attempt >= 2;
  if (!keyRefused && !stillBusy) return false;
  failoverUntil = Date.now() + FAILOVER_MS;
  console.log(`[gemini] failover=vertex reason=${keyRefused ? "key_refused" : "rate_limited"} status=${status}`);
  return true;
}

export function imagePart(jpeg: Buffer, mimeType = "image/jpeg"): Part {
  return { inlineData: { mimeType, data: jpeg.toString("base64") } };
}

function stripFences(text: string): string {
  const t = text.trim();
  const m = t.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  return m ? m[1] : t;
}

export interface GeminiJsonResult {
  json: unknown;
  model: string;
  elapsedMs: number;
}

/** One JSON-mode call. Returns parsed JSON or throws a GeminiError. */
export async function generateJson(opts: {
  system: string;
  parts: Part[];
  model?: string;
  timeoutMs?: number;
  label?: string;
}): Promise<GeminiJsonResult> {
  const model = opts.model || reasoningModel();
  const started = Date.now();
  const done = (outcome: string) =>
    console.log(`[gemini] ${opts.label ?? "call"} model=${model} elapsedMs=${Date.now() - started} outcome=${outcome}`);
  let text: string | undefined;
  await textQueue.acquire();
  try {
    text = await callWithRetry(model, opts, done);
  } finally {
    textQueue.release();
  }
  try {
    const json = JSON.parse(stripFences(text));
    done("ok");
    return { json, model, elapsedMs: Date.now() - started };
  } catch {
    done("bad_json");
    throw new GeminiError("bad_json", "model did not return valid JSON");
  }
}

async function callWithRetry(
  model: string,
  opts: { system: string; parts: Part[]; timeoutMs?: number; label?: string },
  done: (outcome: string) => void,
): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await getClient().models.generateContent({
        model,
        contents: [{ role: "user", parts: opts.parts }],
        config: {
          systemInstruction: opts.system,
          responseMimeType: "application/json",
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          httpOptions: { timeout: opts.timeoutMs ?? 90_000 },
        },
      });
      if (!res.text) {
        done("empty");
        throw new GeminiError("blocked", `empty response (${res.candidates?.[0]?.finishReason ?? "no candidate"})`);
      }
      return res.text;
    } catch (err) {
      if (err instanceof GeminiError) throw err;
      const status = (err as { status?: number }).status;
      const msg = err instanceof Error ? err.message : String(err);
      const kind: GeminiErrorKind =
        status === 429 ? "rate_limited" : /timeout|timed out|abort/i.test(msg) ? "timeout" : "provider";
      if (failOver(status, msg, attempt)) {
        attempt = -1;
        continue;
      }
      // Providers reject bursts; a short backoff usually clears it.
      if ((status === 429 || status === 503) && attempt < RETRY_DELAYS_MS.length) {
        console.log(`[gemini] ${opts.label ?? "call"} model=${model} retry=${attempt + 1} status=${status}`);
        await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt] + Math.random() * 1000));
        continue;
      }
      done(`error:${kind}:${status ?? ""}`);
      throw new GeminiError(kind, msg.slice(0, 300));
    }
  }
}

export function imageModel(): string {
  return process.env.GEMINI_IMAGE_MODEL || "gemini-nano-banana-2.1";
}

export function editorialModel(): string {
  return process.env.GEMINI_EDITORIAL_MODEL || "gemini-3-pro-image";
}

/** One image call: text and reference images in, one image out. Throws a GeminiError. */
export async function generateImage(opts: {
  parts: Part[];
  model?: string;
  aspectRatio?: string;
  timeoutMs?: number;
  label?: string;
}): Promise<{ image: Buffer; model: string; elapsedMs: number }> {
  const model = opts.model || imageModel();
  const started = Date.now();
  const log = (outcome: string) =>
    console.log(`[gemini] ${opts.label ?? "image"} model=${model} elapsedMs=${Date.now() - started} outcome=${outcome}`);
  await imageQueue.acquire();
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await getClient().models.generateContent({
          model,
          contents: [{ role: "user", parts: opts.parts }],
          config: {
            responseModalities: ["IMAGE"],
            imageConfig: { aspectRatio: opts.aspectRatio ?? "3:4" },
            httpOptions: { timeout: opts.timeoutMs ?? 90_000 },
          },
        });
        const data = res.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData?.data;
        if (!data) {
          log("no_image");
          throw new GeminiError("blocked", `no image returned (${res.candidates?.[0]?.finishReason ?? "no candidate"})`);
        }
        log("ok");
        return { image: Buffer.from(data, "base64"), model, elapsedMs: Date.now() - started };
      } catch (err) {
        if (err instanceof GeminiError) throw err;
        const status = (err as { status?: number }).status;
        const msg = err instanceof Error ? err.message : String(err);
        const kind: GeminiErrorKind =
          status === 429 ? "rate_limited" : /timeout|timed out|abort/i.test(msg) ? "timeout" : "provider";
        if (failOver(status, msg, attempt)) {
          attempt = -1;
          continue;
        }
        if ((status === 429 || status === 503) && attempt < 3) {
          console.log(`[gemini] ${opts.label ?? "image"} model=${model} retry=${attempt + 1} status=${status}`);
          await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt] + Math.random() * 1000));
          continue;
        }
        log(`error:${kind}:${status ?? ""}`);
        throw new GeminiError(kind, msg.slice(0, 300));
      }
    }
  } finally {
    imageQueue.release();
  }
}
