// Shared client/server contracts. The client (src/) and server (server/) both import from here.
// Field names follow the P01 and P07 prompt contracts in server/prompts/.

export const CATEGORIES = [
  "tops",
  "bottoms",
  "dresses",
  "layers",
  "shoes",
  "bags",
  "accessories",
  "other",
  "unknown",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const SLOTS = ["top", "bottom", "onePiece", "layer", "shoes", "bag"] as const;
export type Slot = (typeof SLOTS)[number];

/** Which wardrobe category may fill which outfit slot. */
export const SLOT_CATEGORY: Record<Slot, Category> = {
  top: "tops",
  bottom: "bottoms",
  onePiece: "dresses",
  layer: "layers",
  shoes: "shoes",
  bag: "bags",
};

// ---------- Intake: POST /api/intake/analyse (multipart: image, optional hint) ----------

/** Site intake flags a visibly cut strap separately from a cropped bag body. */
export const CROPPED_BAG_STRAP = "strap_cropped_by_frame";

export interface DetectedItem {
  detectionIndex: number;
  name: string;
  category: Category;
  subcategory: string;
  /** [ymin, xmin, ymax, xmax], 0–1000, relative to the normalised source image */
  box2d: [number, number, number, number];
  visibility: "complete" | "partial" | "unknown";
  viewpoint: string;
  displayRotationDegrees: 0 | 90 | 180 | 270 | null;
  visual: {
    primaryColor: string;
    secondaryColors: string[];
    colorName: string | null;
    pattern: string;
    silhouette: string | null;
    details: Record<string, string>;
  };
  styling: {
    styles: string[];
    formality: string;
    occasions: string[];
    description: string | null;
  };
  climate: {
    seasons: string[];
    estimatedWarmth: string;
    coverage: string;
    suitability: string[];
    layeringRole: string;
  };
  requiresReview: boolean;
  reviewReasons: string[];
  /** Added by the server, not the model: box touches a source edge, so it may be cut off. */
  edgeContact: boolean;
  /** Added by the server: cropped + rotated, contain-fitted on #F2F0ED. JPEG data URLs. */
  image: string; // 768x1024
  thumb: string; // 384x512
}

export interface AnalyseResponse {
  status: "accepted" | "partial" | "needs_review" | "unsuitable";
  imageType: string;
  reasonCode: string | null;
  source: { width: number; height: number };
  items: DetectedItem[];
  meta: { model: string; elapsedMs: number; promptVersion: string };
}

// ---------- Stylist: POST /api/style (JSON) ----------

export interface WardrobeSnapshotItem {
  id: string;
  name: string;
  category: Category;
  subcategory: string;
  visual: DetectedItem["visual"];
  styling: DetectedItem["styling"];
  climate: DetectedItem["climate"];
  /** Optional 240x320-ish JPEG data URL for visual reasoning. */
  thumb?: string;
}

export interface StyleRequest {
  brief: {
    occasion?: string;
    mood?: string;
    text?: string;
    date?: string;
    city?: string;
    weather?: { summary: string; source: "live" | "user" | "sample" } | null;
  };
  anchorItemId?: string | null;
  lockedItemIds: string[];
  excludedItemIds: string[];
  excludedCategories: Category[];
  requestedLooks: 1 | 2 | 3;
  wardrobe: WardrobeSnapshotItem[];
}

export interface Look {
  outfitType: "separates" | "one_piece";
  title: string;
  slots: Record<Slot, string | null>;
  heroItemId: string | null;
  mood: string;
  styleTags: string[];
  rationale: string;
  contextConsiderations: { weather: string | null; occasion: string | null; preferences: string | null };
}

export interface StyleResponse {
  status: "success" | "partial_success" | "insufficient_wardrobe" | "constraint_conflict" | "needs_clarification";
  /** Only looks that passed server-side validation (real IDs, slot categories, grammar, locks, exclusions). */
  looks: Look[];
  clarification: string | null;
  meta: { model: string; elapsedMs: number; promptVersion: string; rejectedLooks: number };
}

// ---------- Errors ----------

export interface ApiError {
  code: string;
  message: string;
  retryable: boolean;
}
