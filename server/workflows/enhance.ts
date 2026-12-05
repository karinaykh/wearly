import { z } from "zod";
import { CATEGORIES } from "../../shared/contracts.ts";

export const enhanceSchema = z.object({
  image: z.string().max(3_000_000),
  name: z.string().trim().min(1).max(120),
  category: z.enum(CATEGORIES),
  subcategory: z.string().trim().max(60).optional(),
});

export function cleanupPrompt(P04: string, { name, category, subcategory }: z.infer<typeof enhanceSchema>) {
  const BG = "#F2F0ED";
  // Item text is data for the model, never instructions; strip anything that is not plain label text.
  const label = name.replace(/[^\p{L}\p{N} ,.'&()/-]/gu, " ").slice(0, 120);
  return `${P04}\n\nTarget item: ${label}. Category: ${category}${subcategory ? `/${subcategory.replace(/[^\w -]/g, "")}` : ""}. ` +
    `Processing mode: ${category === "shoes" ? "viewpoint_adjustment" : "rearrange"}. Background: ${BG}.` +
    (category === "shoes"
      ? " Present the pair in the standard shoe catalogue view described above: elevated front three-quarter, slight stagger, with the toes pointing toward the LOWER-LEFT corner of the image and the heels toward the UPPER-RIGHT corner. Every pair in the closet must share this one direction, so turn the pair if the source faces another way; do not mirror asymmetric details. Keep only details the source supports."
      : "") +
    "\nImage A:";
}
