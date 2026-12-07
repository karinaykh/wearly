import type { Part, Stylist } from "../server/workflows/runtime.ts";
import { boundedEditReference, bytes64 } from "./images.ts";
import { ApiProblem } from "./problem.ts";
import { imageCharge, MAX_OUTPUT_TOKENS, textCharge, voiceCharge, withBudget } from "./budget.ts";
import type { UsageDB } from "./testerUsage.ts";
import { meterRecording } from "./recording.ts";

export interface ModelSettings {
  OPENAI_API_KEY?: string;
  WEARLY_BUDGET_OPENING?: string;
  OPENAI_STYLING_MODEL?: string;
  OPENAI_VISION_MODEL?: string;
  OPENAI_CLEANUP_MODEL?: string;
  OPENAI_EDITORIAL_MODEL?: string;
  OPENAI_TRANSCRIPTION_MODEL?: string;
}

export function imagePart(url: string): Part {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(url);
  if (!match) throw new ApiProblem(400, "invalid_image", "That image could not be read.");
  return { inlineData: { mimeType: match[1], data: match[2] } };
}

export function openAI(env: ModelSettings & { DB: UsageDB }, requestSignal: AbortSignal | undefined) {
  const vision = env.OPENAI_VISION_MODEL || "gpt-6.1-terra";
  const model = env.OPENAI_STYLING_MODEL || "gpt-6.2-sol";
  const cleanup = env.OPENAI_CLEANUP_MODEL || "gpt-image-2.6-flare";
  const editorial = env.OPENAI_EDITORIAL_MODEL || "gpt-image-2.6-sunburst";
  const transcription = env.OPENAI_TRANSCRIPTION_MODEL || "gpt-transcribe";

  async function post(endpoint: "responses" | "responses/input_tokens" | "images/edits" | "audio/transcriptions", body: string | FormData, timeout: number) {
    if (!env.OPENAI_API_KEY) throw new ApiProblem(503, "ai_not_configured", "The Site owner can enable the stylist in Wearly’s secret settings.");
    const headers = new Headers({ Authorization: "Bearer " + env.OPENAI_API_KEY });
    if (typeof body === "string") headers.set("Content-Type", "application/json");
    const controller = new AbortController();
    const cancel = () => controller.abort();
    const timer = setTimeout(cancel, timeout);
    if (requestSignal?.aborted) cancel();
    else requestSignal?.addEventListener("abort", cancel, { once: true });
    try {
      const response = await fetch("https://api.openai.com/v1/" + endpoint, {
        // Handle 3xx as a failed response so the Worker never forwards the credential.
        method: "POST", headers, body, redirect: "manual", signal: controller.signal,
      });
      if (!response.ok) {
        // Keep credentials, raw provider messages and user inputs out of the logs.
        const error = await response.json().catch(() => null) as { error?: { code?: string } } | null;
        const knownCodes = ["model_not_found", "invalid_api_key", "insufficient_quota", "rate_limit_exceeded",
          "invalid_value", "unsupported_parameter", "unsupported_country_region_territory", "billing_hard_limit_reached"];
        const code = knownCodes.find(c => c === error?.error?.code) ?? "upstream_error";
        console.warn(`[openai] ${endpoint} status=${response.status} code=${code}`);
        if (response.status === 429) throw new ApiProblem(503, "ai_busy", "The stylist is busy. Give it a moment and try again.", true);
        if (response.status === 401 || response.status === 403 || code === "model_not_found") {
          throw new ApiProblem(503, "ai_not_configured", "The Site owner needs to check Wearly’s OpenAI key and model access.");
        }
        throw new ApiProblem(502, "ai_unavailable", "The stylist couldn’t finish that just now. Please try again.", true);
      }
      return await response.json();
    } catch (error) {
      if (!(error instanceof ApiProblem)) console.warn(`[openai] ${endpoint} ${controller.signal.aborted ? "cancelled" : "transport_or_body_error"}`);
      throw error;
    } finally {
      clearTimeout(timer);
      requestSignal?.removeEventListener("abort", cancel);
    }
  }

  const generateJson: Stylist["generateJson"] = async ({ system, parts, label, timeoutMs }) => {
    const selected = label === "intake" || label === "editorial_judge" ? vision : model;
    const start = Date.now();
    const content = parts.map(p => p.inlineData
      ? { type: "input_image", image_url: "data:" + p.inlineData.mimeType + ";base64," + p.inlineData.data, detail: "high" }
      : { type: "input_text", text: p.text || "" });
    content.push({ type: "input_text", text: "Return the specified JSON object." });
    const input = {
      model: selected, instructions: system, input: [{ role: "user", content }],
      reasoning: { effort: "low" }, text: { format: { type: "json_object" } },
    };
    const tokens = await post("responses/input_tokens", JSON.stringify(input), 25_000);
    const charge = textCharge(selected, tokens.input_tokens);
    const reply = await withBudget(env.DB, charge, () => post("responses", JSON.stringify({
      ...input, store: false, service_tier: "default", max_output_tokens: MAX_OUTPUT_TOKENS,
    }), timeoutMs ?? 100_000), env.WEARLY_BUDGET_OPENING) as {
      status?: string; output?: { type: string; content?: { type: string; text?: string }[] }[];
    };
    const value = reply.output?.filter(o => o.type === "message").flatMap(o => o.content ?? [])
      .filter(c => c.type === "output_text").map(c => c.text).join("");
    if (reply.status !== "completed" || !value) throw new ApiProblem(502, "ai_bad_response", "The stylist returned an incomplete response. Please try again.", true);
    try {
      return { json: JSON.parse(value), model: selected, elapsedMs: Date.now() - start };
    } catch {
      throw new ApiProblem(502, "ai_bad_response", "The stylist returned an unreadable response. Please try again.", true);
    }
  };

  async function edit(parts: Part[], purpose: "cleanup" | "editorial") {
    const form = new FormData();
    const selected = purpose === "cleanup" ? cleanup : editorial;
    form.set("model", selected);
    form.set("prompt", parts.flatMap(p => p.text ? [p.text] : []).join("\n"));
    form.set("size", purpose === "cleanup" ? "768x1024" : "1024x1280");
    form.set("quality", "medium");
    form.set("n", "1");
    let index = 0;
    for (const { inlineData } of parts) {
      if (!inlineData?.data || !inlineData.mimeType) continue;
      const type = inlineData.mimeType;
      const photo = await boundedEditReference(bytes64(inlineData.data), type);
      form.append("image[]", photo, "garment-" + (++index) + ".jpeg");
    }
    const charge = imageCharge(selected, String(form.get("prompt")), index);
    const reply = await withBudget(env.DB, charge, () => post("images/edits", form, 240_000), env.WEARLY_BUDGET_OPENING) as { data?: { b64_json?: string }[] };
    const encoded = reply.data?.[0]?.b64_json;
    if (!encoded) throw new ApiProblem(502, "ai_bad_response", "The image did not finish. Please try again.", true);
    return { bytes: bytes64(encoded), model: selected };
  }

  async function transcribe(file: Blob) {
    const { audio, filename, maximumSeconds } = await meterRecording(file);
    const form = new FormData();
    form.set("model", transcription);
    form.set("prompt", "A brief spoken instruction in a wardrobe styling app. Transcribe in the original language.");
    form.set("file", audio, filename);
    const reply = await withBudget(env.DB, voiceCharge(transcription, maximumSeconds),
      () => post("audio/transcriptions", form, 45_000), env.WEARLY_BUDGET_OPENING) as { text?: unknown };
    if (typeof reply.text !== "string") throw new ApiProblem(502, "ai_bad_response", "Couldn't hear that just now. Try again, or type your request.", true);
    return { text: reply.text.replace(/\s+/g, " ").trim().slice(0, 1000) };
  }
  return { model, editorial, generateJson, edit, transcribe };
}
