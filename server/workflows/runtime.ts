import type { ApiError } from "../../shared/contracts.ts";

export interface Part {
  text?: string;
  inlineData?: { mimeType?: string; data?: string };
}

export interface Stylist {
  model: string;
  generateJson(options: { system: string; parts: Part[]; label?: string; timeoutMs?: number }): Promise<{
    json: unknown;
    model: string;
    elapsedMs: number;
  }>;
}

export interface Reply {
  status(code: number): Reply;
  json(value: unknown): unknown;
}

export function fail(res: Reply, status: number, code: string, message: string, retryable = false) {
  const body: ApiError = { code, message, retryable };
  res.status(status).json(body);
}

export function errorKind(err: unknown) {
  // The hosted Worker returns its shared spend limit with its original HTTP status.
  if (err instanceof Error && "code" in err && err.code === "beta_monthly_limit") throw err;
  return err instanceof Error && "kind" in err ? err.kind : "provider";
}
