import { z } from "zod";
import { CATEGORIES } from "../../shared/contracts.ts";

const str = (fallback: string) => z.string().trim().min(1).max(120).catch(fallback);
const strOrNull = z.string().trim().max(300).nullable().catch(null);
const strList = z.array(z.string().trim().min(1).max(60)).max(12).catch([]);

export const itemSchema = z.object({
  detectionIndex: z.number().int().min(0).catch(-1),
  name: str("Unnamed item"),
  category: z.enum(CATEGORIES),
  subcategory: str("unknown"),
  box2d: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  visibility: z.enum(["complete", "partial", "unknown"]).catch("unknown"),
  viewpoint: str("unknown"),
  displayRotationDegrees: z
    .union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)])
    .nullable()
    .catch(null),
  visual: z
    .object({
      primaryColor: str("unknown"),
      secondaryColors: strList,
      colorName: strOrNull,
      pattern: str("unknown"),
      silhouette: strOrNull,
      details: z.record(z.string(), z.string().max(80)).catch({}),
    })
    .catch({ primaryColor: "unknown", secondaryColors: [], colorName: null, pattern: "unknown", silhouette: null, details: {} }),
  styling: z
    .object({
      styles: strList,
      formality: str("unknown"),
      occasions: strList,
      description: strOrNull,
    })
    .catch({ styles: [], formality: "unknown", occasions: [], description: null }),
  climate: z
    .object({
      seasons: strList,
      estimatedWarmth: str("unknown"),
      coverage: str("unknown"),
      suitability: strList,
      layeringRole: str("unknown"),
    })
    .catch({ seasons: [], estimatedWarmth: "unknown", coverage: "unknown", suitability: [], layeringRole: "unknown" }),
  requiresReview: z.boolean().catch(true),
  reviewReasons: strList,
});

export const envelopeSchema = z.object({
  status: z.enum(["accepted", "partial", "needs_review", "unsuitable"]).catch("needs_review"),
  imageType: str("unknown"),
  reasonCode: z.string().max(80).nullable().catch(null),
  items: z.array(z.unknown()).catch([]),
});

export type ModelItem = z.infer<typeof itemSchema>;

export function validBox(b: number[]): boolean {
  const [y0, x0, y1, x1] = b;
  return b.every((n) => Number.isFinite(n) && n >= 0 && n <= 1000) && y1 - y0 >= 10 && x1 - x0 >= 10;
}
