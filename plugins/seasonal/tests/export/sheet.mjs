// Compare over the union of visible pixels, excluding empty margins. Use
// premultiplied RGB so colours in nearly transparent shadows contribute little.
export async function sheet({ originals, zoom, palette, intensity, capture }) {
  const grid = document.createElement("canvas");
  const gap = 24;
  const width = 430 * zoom;
  grid.width = width * 2 + gap * 3;
  grid.height = originals.reduce((n, row) => n + row.h * zoom + gap, 50);
  const ctx = grid.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = palette === "dark" ? "#141d2a" : "#f3f4f6";
  ctx.fillRect(0, 0, grid.width, grid.height);
  ctx.fillStyle = palette === "dark" ? "#c7daeb" : "#222b38";
  ctx.font = "bold 14px sans-serif";
  ctx.fillText(`Source  /  ${zoom}×`, gap, 23);
  ctx.fillText(`Export  /  ${zoom}×`, width + gap * 2, 23);
  ctx.font = "12px monospace";
  let y = 50;
  const metrics = [];
  for (const { name, ms, src, h, w } of originals) {
    const image = new Image();
    image.src = src;
    await image.decode();
    const copy = window.frame(name, ms, zoom, intensity);
    if (image.width !== copy.width || image.height !== copy.height)
      throw Error("Size mismatch");
    ctx.fillText(
      `${name}  ${ms === null ? "reduced motion" : `${ms} ms`}`,
      gap,
      y - 5,
    );
    const pixels = [image, copy].map((frame, index) => {
      ctx.drawImage(frame, gap + index * (width + gap), y);
      const temp = document.createElement("canvas");
      temp.width = w * zoom;
      temp.height = h * zoom;
      const raw = temp.getContext("2d");
      raw.drawImage(frame, 0, 0);
      return raw.getImageData(0, 0, temp.width, temp.height).data;
    });
    let painted = 0,
      reference = 0,
      visible = 0,
      rgb = 0,
      alpha = 0,
      large = 0;
    const [a, b] = pixels;
    for (let i = 0; i < a.length; i += 4) {
      const aa = a[i + 3],
        ab = b[i + 3];
      if (aa) reference++;
      if (ab) painted++;
      if (!aa && !ab) continue;
      visible++;
      const da = Math.abs(aa - ab);
      alpha += da;
      let peak = da;
      for (let j = i; j < i + 3; j++) {
        const error = Math.abs(a[j] * aa - b[j] * ab) / 255;
        rgb += error;
        peak = Math.max(peak, error);
      }
      if (peak > 32) large++;
    }
    const avg = (n) => (visible ? n / visible : 0);
    metrics.push({
      palette,
      intensity,
      name,
      ms,
      zoom,
      visible,
      reference,
      painted,
      rgbMAE: avg(rgb / 3),
      alphaMAE: avg(alpha),
      over32Percent: avg(large * 100),
    });
    y += h * zoom + gap;
  }
  return { metrics, image: capture && grid.toDataURL().split(",")[1] };
}
