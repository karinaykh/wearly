// A fabric detail is an enlargement from inside the photographed piece.
export const detailWidth = 136;
export const detailHeight = 65;

export interface FabricDetail {
  photo: HTMLCanvasElement;
  u: number;
  v: number;
}

function interiorContrast(pixels: Uint8ClampedArray, width: number, height: number) {
  let contrast = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (pixels[i + 3] < 248) return 0;
      if (!x || !y) continue;
      let across = 0,
        down = 0;
      for (let c = 0; c < 3; c++) {
        across += Math.abs(pixels[i + c] - pixels[i - 4 + c]);
        down += Math.abs(pixels[i + c] - pixels[i - 4 * width + c]);
      }
      contrast += Math.min(32, across / 3) + Math.min(32, down / 3);
    }
  }
  return contrast / ((width - 1) * (height - 1) * 2);
}

export function fabricDetail(cut: HTMLCanvasElement): FabricDetail | undefined {
  const shortSide = Math.min(cut.width, cut.height);
  if (shortSide < 72) return;
  const w = Math.round(Math.min(125, shortSide * 0.22));
  const h = Math.round((w * detailHeight) / detailWidth);
  const sample = document.createElement("canvas");
  sample.width = 32;
  sample.height = 16;
  const ctx = sample.getContext("2d", { willReadFrequently: true })!;
  let best: { x: number; y: number } | undefined;
  let bestScore = 3.6;

  // Search within the body of the piece, omitting the neckline, hem and edges.
  // Repeated variation across the patch matters more than a single hard edge.
  for (const cy of [0.51, 0.62, 0.42]) {
    for (const cx of [0.5, 0.38, 0.62]) {
      const x = Math.round(cut.width * cx - w / 2);
      const y = Math.round(cut.height * cy - h / 2);
      ctx.clearRect(0, 0, sample.width, sample.height);
      ctx.drawImage(cut, x, y, w, h, 0, 0, sample.width, sample.height);
      const pixels = ctx.getImageData(0, 0, sample.width, sample.height).data;
      const score = interiorContrast(pixels, sample.width, sample.height);
      if (score > bestScore) {
        bestScore = score;
        best = { x, y };
      }
    }
  }
  if (!best) return;
  const crop = document.createElement("canvas");
  crop.width = w;
  crop.height = h;
  crop.getContext("2d")!.drawImage(cut, best.x, best.y, w, h, 0, 0, w, h);
  return { photo: crop, u: (best.x + w / 2) / cut.width, v: (best.y + h / 2) / cut.height };
}

export function drawFabricDetail(ctx: CanvasRenderingContext2D, photo: HTMLCanvasElement, x: number, y: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-0.07);
  const left = -detailWidth / 2,
    right = detailWidth / 2;
  const top = -detailHeight / 2,
    bottom = detailHeight / 2;
  // A pinked cut on the short edges makes the inset read as a textile sample.
  const edge = new Path2D();
  edge.moveTo(left, top);
  edge.lineTo(right, top);
  for (let i = 1; i <= 12; i++) edge.lineTo(right - (i % 2) * 4, top + (i * detailHeight) / 12);
  edge.lineTo(left, bottom);
  for (let i = 1; i <= 12; i++) edge.lineTo(left + (i % 2) * 4, bottom - (i * detailHeight) / 12);
  edge.closePath();
  ctx.shadowColor = "rgba(60,48,32,.16)";
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 3;
  ctx.fillStyle = "#e8e2d8";
  ctx.fill(edge);
  ctx.shadowColor = "transparent";
  ctx.clip(edge);
  ctx.drawImage(photo, left, top, detailWidth, detailHeight);
  ctx.restore();
}
