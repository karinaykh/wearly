import { blobToJpeg } from "./image";
import { betaFetch } from "./betaFetch";
import { parse } from "./api";
import type { Category } from "../../shared/contracts.ts";

export interface EnhanceInput {
  image: string;
  name: string;
  category: Category;
  subcategory?: string;
  mode?: "repair_strap";
  reference?: Blob;
}
export interface EnhanceResult {
  image: string;
  thumb: string;
}

// At most two clean-ups run at once; the rest wait their turn.
const MAX = 2;
let active = 0;
const waiting: (() => void)[] = [];

async function call(input: EnhanceInput): Promise<EnhanceResult> {
  const { reference, ...item } = input;
  const sourceImage = reference ? await blobToJpeg(reference, 1280) : undefined;
  const headers = new Headers({ "Content-Type": "application/json" });
  if (import.meta.env.MODE === "sites") headers.set("Idempotency-Key", crypto.randomUUID());
  const res = await betaFetch("/api/intake/enhance", {
    method: "POST",
    headers,
    body: JSON.stringify({ ...item, sourceImage }),
  });
  return parse<EnhanceResult>(res);
}

/** Turn a reviewed crop into a clean catalogue image. Rejects if it fails; the crop stays usable. */
export function enhance(input: EnhanceInput): Promise<EnhanceResult> {
  return new Promise((resolve, reject) => {
    const run = async () => {
      active++;
      try {
        resolve(await call(input));
      } catch (e) {
        reject(e);
      } finally {
        active--;
        waiting.shift()?.();
      }
    };
    if (active < MAX) run();
    else waiting.push(run);
  });
}
