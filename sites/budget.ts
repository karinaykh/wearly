import type { UsageDB } from "./testerUsage.ts";
import { ApiProblem } from "./problem.ts";

// USD millionths. These are Standard, direct API prices, checked 2026-12-07:
// https://developers.openai.com/api/docs/pricing
const MONTHLY_LIMIT = 10_000_000;
export const MAX_OUTPUT_TOKENS = 8192;
const MONTHLY_MESSAGE = "The stylist is unavailable. Please try again.";

export interface Charge {
  maximum: number;
  actual(usage: Usage): number | undefined;
}

export interface Usage {
  input_tokens?: number;
  output_tokens?: number;
  input_tokens_details?: { image_tokens?: number; text_tokens?: number };
  type?: string;
  seconds?: number;
}

export async function checkMonthlyBudget(db: UsageDB) {
  const month = new Date().toISOString().slice(0, 7);
  const balance = await db.prepare("SELECT used_micros, stopped FROM beta_monthly_spend WHERE month = ?")
    .bind(month).first<{ used_micros: number; stopped: number }>();
  if (balance && (balance.stopped || balance.used_micros >= MONTHLY_LIMIT))
    throw new ApiProblem(429, "beta_monthly_limit", MONTHLY_MESSAGE);
}

function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function unknownPrice(): never {
  throw new ApiProblem(503, "price_unavailable", MONTHLY_MESSAGE);
}

export function textCharge(model: string, maxInput: number): Charge {
  if (!count(maxInput)) return unknownPrice();
  const factor = model === "gpt-6.2-sol" ? 1 : model === "gpt-6.1-terra" ? 0.5 : 0;
  if (!factor) return unknownPrice();
  // Include the highest Standard cache-write rate even when the provider gives a discount.
  const price = (input: number, output: number) => Math.ceil(factor * (input > 272_000
    ? input * 10 + output * 15 : input * 5 + output * 10));
  return {
    maximum: price(maxInput, MAX_OUTPUT_TOKENS),
    actual: u => count(u.input_tokens) && count(u.output_tokens) ? price(u.input_tokens, u.output_tokens) : undefined,
  };
}

export function imageCharge(model: string, prompt: string, referenceCount: number): Charge {
  if (model !== "gpt-image-2.6-sunburst" && model !== "gpt-image-2.6-flare") return unknownPrice();
  // Single medium raster, at most 1024×1280. Leave room beyond the published output
  // calculator and the vision patch ceiling for each bounded photographic reference.
  const text = new TextEncoder().encode(prompt).length + 256;
  return {
    maximum: text * 5 + referenceCount * 65_536 * 8 + 4096 * 30,
    actual(u) {
      if (!count(u.input_tokens) || !count(u.output_tokens)) return undefined;
      // Using the higher image rate for all input also covers omitted modality details.
      return u.input_tokens * 8 + u.output_tokens * 30;
    },
  };
}

export function voiceCharge(model: string, seconds: number): Charge {
  if (model !== "gpt-transcribe" || !Number.isFinite(seconds) || seconds <= 0) return unknownPrice();
  const price = (s: number) => Math.max(1, Math.ceil(s / 60)) * 4500;
  return { maximum: price(seconds), actual: u =>
    u.type === "duration" && typeof u.seconds === "number" && u.seconds > 0 ? price(u.seconds) : undefined };
}

export async function withBudget<T extends { usage?: Usage }>(
  db: UsageDB, charge: Charge, send: () => Promise<T>, openingBalance?: string,
): Promise<T> {
  const month = new Date().toISOString().slice(0, 7);
  const max = charge.maximum;
  if (!count(max) || max <= 0) return unknownPrice();
  const opening = openingBalance?.match(/^(\d{4}-(?:0[1-9]|1[0-2])):(\d{1,8})$/);
  if (openingBalance && !opening) return unknownPrice();
  const carried = opening?.[1] === month ? Number(opening[2]) : 0;
  // Initialization and conditional debit run in one transaction on the D1 primary.
  const [, booked] = await db.batch([
    db.prepare("INSERT OR IGNORE INTO beta_monthly_spend(month, used_micros) VALUES (?, ?)").bind(month, carried),
    db.prepare(`UPDATE beta_monthly_spend SET used_micros = used_micros + ?1
      WHERE month = ?2 AND stopped = 0 AND used_micros + ?1 <= ?3`).bind(max, month, MONTHLY_LIMIT),
  ]);
  if (!booked.meta.changes) throw new ApiProblem(429, "beta_monthly_limit", MONTHLY_MESSAGE);
  // A timeout, lost response, missing usage or crash leaves the full reservation in place.
  const result = await send();
  const actual = result.usage && charge.actual(result.usage);
  if (actual !== undefined && count(actual)) {
    if (actual > max) {
      // Stop further work if a provider tariff or metering contract changes unexpectedly.
      await db.prepare("UPDATE beta_monthly_spend SET stopped = 1, used_micros = used_micros + ? WHERE month = ?")
        .bind(actual - max, month).run();
      throw new ApiProblem(503, "price_unavailable", MONTHLY_MESSAGE);
    }
    if (actual < max) await db.prepare("UPDATE beta_monthly_spend SET used_micros = used_micros - ? WHERE month = ?")
      .bind(max - actual, month).run();
  }
  return result;
}
