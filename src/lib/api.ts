import type { AnalyseResponse, ApiError, StyleRequest, StyleResponse } from "../../shared/contracts.ts";
import { betaFetch } from "./betaFetch";

export class ApiFailure extends Error {
  constructor(message: string, readonly retryable: boolean, readonly code?: string) {
    super(message);
  }
  get limitMessage() {
    return this.code === "tester_image_limit" || this.code === "tester_attempt_limit" || this.code === "slow_down"
      ? this.message : undefined;
  }
}

export async function parse<T>(res: Response): Promise<T> {
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON body */
  }
  if (!res.ok) {
    const err = body as Partial<ApiError> | null;
    throw new ApiFailure(err?.message || "Something went wrong on our side.", err?.retryable ?? true, err?.code);
  }
  return body as T;
}

export async function analysePhoto(image: Blob, hint?: string, signal?: AbortSignal): Promise<AnalyseResponse> {
  const form = new FormData();
  form.append("image", image, "photo.jpg");
  if (hint) form.append("hint", hint);
  return parse(await betaFetch("/api/intake/analyse", { method: "POST", body: form, signal }));
}

export async function requestLooks(req: StyleRequest, signal?: AbortSignal): Promise<StyleResponse> {
  return parse(
    await betaFetch("/api/style", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req),
      signal,
    }),
  );
}

/** Ask the stylist to revise a look in plain words. Locks are always kept; the reply is validated like any look. */
export async function restyle(
  body: Omit<StyleRequest, "requestedLooks"> & {
    current: { title?: string; slots: Record<string, string | null> };
    scope: "targeted" | "minimal_change" | "explore";
    instruction?: string;
  },
  signal?: AbortSignal,
): Promise<StyleResponse> {
  return parse(
    await betaFetch("/api/style/revise", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    }),
  );
}

export interface CardItem {
  id: string;
  name: string;
  category: string;
  subcategory?: string;
  visual?: {
    primaryColor?: string;
    colorName?: string | null;
    pattern?: string;
    silhouette?: string | null;
  };
  image?: string;
}
export interface CardRequest {
  look: { title: string; mood?: string; rationale?: string; heroItemId?: string | null; slots: Record<string, string | null> };
  items: CardItem[];
  palette?: string[];
}

function post(url: string, body: unknown, signal?: AbortSignal, requestId?: string) {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (requestId) headers.set("Idempotency-Key", requestId);
  return betaFetch(url, { method: "POST", headers, body: JSON.stringify(body), signal });
}

interface CardResult {
  image: string;
  meta?: { passedChecks?: number; source?: "ai"; garmentSource?: "closet_photos" };
}

/** Generate a page from the selected photos. The Site runs the creative brief within the same request. */
export async function editorialCard(req: CardRequest, signal?: AbortSignal, requestId?: string): Promise<string> {
  if (import.meta.env.MODE === "sites") {
    const result = await parse<CardResult>(await post("/api/editorial/card", { ...req, count: 1 }, signal, requestId));
    if (result.meta?.source !== "ai" || result.meta.garmentSource !== "closet_photos" || !result.image) {
      throw new Error("The photographic magazine page was unavailable.");
    }
    return result.image;
  }
  const response = await parse<{ creativeDirection: string; publicOccasionLabel: string | null;
    annotations: { itemId: string; text: string }[] }>(await post("/api/editorial/brief", req, signal));
  const { creativeDirection, annotations, publicOccasionLabel } = response;
  const brief = { creativeDirection, annotations, publicOccasionLabel };
  return (await parse<CardResult>(await post("/api/editorial/card", { ...req, brief, count: 1 }, signal))).image;
}
