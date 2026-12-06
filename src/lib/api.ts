import type { AnalyseResponse, ApiError, StyleRequest, StyleResponse } from "../../shared/contracts.ts";

export class ApiFailure extends Error {
  retryable: boolean;
  constructor(message: string, retryable: boolean) {
    super(message);
    this.retryable = retryable;
  }
}

async function parse<T>(res: Response): Promise<T> {
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON body */
  }
  if (!res.ok) {
    const err = body as Partial<ApiError> | null;
    throw new ApiFailure(err?.message || "Something went wrong on our side.", err?.retryable ?? true);
  }
  return body as T;
}

export async function analysePhoto(image: Blob, hint?: string, signal?: AbortSignal): Promise<AnalyseResponse> {
  const form = new FormData();
  form.append("image", image, "photo.jpg");
  if (hint) form.append("hint", hint);
  return parse(await fetch("/api/intake/analyse", { method: "POST", body: form, signal }));
}

export async function requestLooks(req: StyleRequest, signal?: AbortSignal): Promise<StyleResponse> {
  return parse(
    await fetch("/api/style", {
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
    await fetch("/api/style/revise", {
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
    details?: Record<string, string>;
  };
  image?: string;
}
export interface CardRequest {
  look: { title: string; mood?: string; rationale?: string; heroItemId?: string | null; slots: Record<string, string | null> };
  items: CardItem[];
  palette?: string[];
}

const post = (url: string, body: unknown, signal?: AbortSignal) =>
  fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });

interface CardResult {
  image: string;
  meta?: { passedChecks?: number; photoLayouts?: number };
}

/** Make a card with the actual garment photos and the approved editorial notes. */
export async function editorialCard(req: CardRequest, signal?: AbortSignal): Promise<CardResult> {
  const response = await parse<{ creativeDirection: string; publicOccasionLabel: string | null;
    annotations: { itemId: string; text: string }[] }>(await post("/api/editorial/brief", req, signal));
  const { creativeDirection, annotations, publicOccasionLabel } = response;
  const brief = { creativeDirection, annotations, publicOccasionLabel };
  let layoutGuide: string | undefined;
  if (import.meta.env.MODE === "sites") {
    const { photoLayout } = await import("../features/share/photoLayout");
    layoutGuide = await photoLayout(req, annotations).catch(() => undefined);
  }
  return parse<CardResult>(await post("/api/editorial/card", { ...req, brief, layoutGuide, count: 1 }, signal));
}
