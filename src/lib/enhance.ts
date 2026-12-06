import { blobToJpeg } from "./image";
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
  const res = await fetch("/api/intake/enhance", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...item, sourceImage }),
  });
  if (!res.ok) throw new Error("enhance failed");
  const body = (await res.json()) as EnhanceResult;
  return { image: body.image, thumb: body.thumb };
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
