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

/** Rotate a catalogue image 90° clockwise and contain-fit it back onto the same 3:4 canvas. */
export async function rotateDataUrl(dataUrl: string, bg = "#F2F0ED"): Promise<string> {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const W = img.naturalWidth;
  const H = img.naturalHeight;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  // After rotation the picture is H wide and W tall; scale it to fit inside W x H.
  const scale = Math.min(W / H, H / W);
  ctx.translate(W / 2, H / 2);
  ctx.rotate(Math.PI / 2);
  ctx.scale(scale, scale);
  ctx.drawImage(img, -W / 2, -H / 2);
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
