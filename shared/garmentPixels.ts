/** Bounds and representative colour of a closet piece on its padded RGBA catalogue image. */
export function measureGarment(data: Uint8Array | Uint8ClampedArray, W: number, H: number) {
  // background = average of the four corners
  const corner = (x: number, y: number) => {
    const i = (y * W + x) * 4;
    return [data[i], data[i + 1], data[i + 2]];
  };
  const cs = [corner(3, 3), corner(W - 4, 3), corner(3, H - 4), corner(W - 4, H - 4)];
  const bg = [0, 1, 2].map((k) => cs.reduce((a, c) => a + c[k], 0) / 4);

  let x0 = W,
    y0 = H,
    x1 = 0,
    y1 = 0;
  let r = 0,
    g = 0,
    b = 0,
    n = 0;
  const step = 2;
  for (let y = 0; y < H; y += step) {
    for (let x = 0; x < W; x += step) {
      const i = (y * W + x) * 4;
      const d = Math.abs(data[i] - bg[0]) + Math.abs(data[i + 1] - bg[1]) + Math.abs(data[i + 2] - bg[2]);
      if (d > 42) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        r += data[i];
        g += data[i + 1];
        b += data[i + 2];
        n++;
      }
    }
  }
  if (n < 50) {
    x0 = 0;
    y0 = 0;
    x1 = W - 1;
    y1 = H - 1;
  }
  const pad = Math.round(W * 0.02);
  x0 = Math.max(0, x0 - pad);
  y0 = Math.max(0, y0 - pad);
  x1 = Math.min(W - 1, x1 + pad);
  y1 = Math.min(H - 1, y1 + pad);
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;

  const colour = n ? `rgb(${Math.round(r / n)}, ${Math.round(g / n)}, ${Math.round(b / n)})` : "rgb(200,200,200)";
  return { x: x0, y: y0, width: w, height: h, colour, bg: `rgb(${bg.map(Math.round).join(", ")})` };
}

export function swatchHex(rgb: string) {
  return "#" + (rgb.match(/\d+/g) ?? []).slice(0, 3).map(n => Number(n).toString(16).padStart(2, "0")).join("").toUpperCase();
}
