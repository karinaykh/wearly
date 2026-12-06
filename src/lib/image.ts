import { measureGarment } from "../../shared/garmentPixels.ts";
/** Downscale a picked photo in the browser before upload (phone photos are often 6 MB+). */
export async function prepareUpload(file: File, maxEdge = 2048): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not read this photo"))), "image/jpeg", 0.88),
  );
}

/**
 * Rotate a catalogue image 90° clockwise. Only the piece itself is turned and fitted back with the same
 * margin, so it keeps its size however many times it is rotated.
 */
export async function rotateDataUrl(dataUrl: string): Promise<string> {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const W = img.naturalWidth;
  const H = img.naturalHeight;
  const source = document.createElement("canvas");
  source.width = W;
  source.height = H;
  const read = source.getContext("2d", { willReadFrequently: true })!;
  read.drawImage(img, 0, 0);
  const piece = measureGarment(read.getImageData(0, 0, W, H).data, W, H);

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = piece.bg;
  ctx.fillRect(0, 0, W, H);
  // Once turned, the piece is piece.height wide and piece.width tall.
  const margin = 0.06;
  const scale = Math.min((W * (1 - margin * 2)) / piece.height, (H * (1 - margin * 2)) / piece.width);
  ctx.translate(W / 2, H / 2);
  ctx.rotate(Math.PI / 2);
  ctx.scale(scale, scale);
  ctx.drawImage(source, piece.x, piece.y, piece.width, piece.height, -piece.width / 2, -piece.height / 2, piece.width, piece.height);
  return canvas.toDataURL("image/jpeg", 0.86);
}

export async function scaleDataUrl(dataUrl: string, w: number, h: number): Promise<string> {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d")!.drawImage(img, 0, 0, w, h);
  return canvas.toDataURL("image/jpeg", 0.84);
}

/** Make a bounded JPEG reference for a model request. */
export async function blobToJpeg(blob: Blob, maxEdge = 1024): Promise<string> {
  const bmp = await createImageBitmap(blob);
  const k = Math.min(1, maxEdge / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * k);
  canvas.height = Math.round(bmp.height * k);
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return canvas.toDataURL("image/jpeg", 0.88);
}
