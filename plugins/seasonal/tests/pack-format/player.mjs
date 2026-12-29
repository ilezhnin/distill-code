// Test-only consumer for the fixed layers in the winter slice. The only
// inputs in this offline page are the pack and its referenced PNG bytes.
export async function player({ pack, images, palette }) {
  const bitmaps = new Map();
  for (const { id, width, height } of pack.images) {
    const image = new Image();
    image.src = images[id];
    await image.decode();
    if (image.naturalWidth !== width || image.naturalHeight !== height)
      throw Error("Decode mismatch");
    bitmaps.set(id, image);
  }
  const canvas = (width, height) =>
    Object.assign(document.createElement("canvas"), { width, height });
  function ease(c, p) {
    if (c === "linear") return p;
    if (c === "jump") return 1;
    if (c === "hold") return 0;
    if (c.steps) return Math.floor(c.steps * p) / c.steps;
    if (Array.isArray(c[0])) {
      const i = c.findIndex(([x]) => x > p);
      const [x, y] = c[i - 1],
        [u, v] = c[i];
      return y + ((v - y) * (p - x)) / (u - x);
    }
    const bez = (t, a, b) => 3 * t * (1 - t) * ((1 - t) * a + t * b) + t ** 3;
    let a = 0,
      b = 1;
    for (let i = 0; i < 28; i++) {
      const t = (a + b) / 2;
      if (bez(t, c[0], c[2]) < p) a = t;
      else b = t;
    }
    return bez((a + b) / 2, c[1], c[3]);
  }
  function pose(node, ms) {
    const values = { sx: 1, sy: 1, opacity: 1, ...node.base };
    if (ms === null) return values;
    for (const {
      fields,
      keys,
      durationMs,
      delayMs,
      loop,
      direction,
    } of node.tracks ?? []) {
      const t = Math.max(0, (ms - delayMs) / durationMs);
      const odd = loop && Math.floor(t) % 2 === 1;
      const reverse =
        direction === "reverse" ||
        (direction === "alternate" && odd) ||
        (direction === "alternate-reverse" && !odd);
      const f = loop ? t % 1 : Math.min(1, t),
        u = reverse ? 1 - f : f;
      const i = keys.findIndex((row) => row[0] >= u);
      const b = keys[i],
        a = b[0] === u ? b : keys[i - 1];
      const weight =
        a === b ? 0 : ease(pack.curves[a[1]], (u - a[0]) / (b[0] - a[0]));
      fields.forEach((field, j) => {
        values[field] = a[j + 2] + weight * (b[j + 2] - a[j + 2]);
      });
    }
    return values;
  }
  function draw(ctx, node, ms, intensity) {
    const {
      tx = 0,
      ty = 0,
      dy = 0,
      angle = 0,
      sx,
      sy,
      skewX = 0,
      opacity,
    } = pose(node, ms);
    const [ox, oy] = node.pivot ?? [0, 0];
    const strength = {
      constant: 1,
      offset: Math.min(1, 0.3 + 1.4 * intensity),
      saturate: Math.min(1, 2 * intensity),
    }[node.response ?? "constant"];
    const alpha = Math.min(1, Math.max(0, opacity)) * strength;
    if (!alpha) return;
    if (node.kind === "image") {
      ctx.drawImage(
        bitmaps.get(node.image),
        ...node.source,
        node.x,
        node.y,
        node.width,
        node.height,
      );
      return;
    }
    ctx.save();
    ctx.translate(node.x + tx + ox, node.y + ty + oy);
    ctx.rotate((angle * Math.PI) / 180);
    ctx.transform(sx, 0, sy * Math.tan((skewX * Math.PI) / 180), sy, 0, 0);
    ctx.translate(-ox, dy - oy);
    if (alpha < 1 && node.children.length > 1) {
      const layer = canvas(ctx.canvas.width, ctx.canvas.height).getContext(
        "2d",
      );
      layer.setTransform(ctx.getTransform());
      for (const child of node.children) draw(layer, child, ms, intensity);
      ctx.resetTransform();
      ctx.globalAlpha *= alpha;
      ctx.drawImage(layer.canvas, 0, 0);
    } else {
      ctx.globalAlpha *= alpha;
      for (const child of node.children) draw(ctx, child, ms, intensity);
    }
    ctx.restore();
  }
  window.frame = (name, ms, zoom, intensity) => {
    const scene = name === "sleigh";
    const item = scene
      ? pack.scenes[0]
      : pack.slots.find(
          (o) => o.slot === (name === "corner" ? "shell-corner" : "toast-rim"),
        );
    const layers = item.layers.filter((l) => l.when.scheme === palette);
    if (layers.length !== 1) throw Error("Palette selection");
    const { width, height, root } = layers[0];
    const c = canvas(width * 3, height * 3);
    const ctx = c.getContext("2d");
    ctx.scale(3, 3);
    if (intensity > 0 && (!scene || ms !== null))
      draw(ctx, root, ms, intensity);
    if (scene && window.fault !== "no-fade") {
      const t = ms / item.durationMs;
      const ramp = Math.min(t / 0.04, (0.99 - t) / 0.04);
      const alpha =
        ramp <= 0 ? 0 : ramp >= 1 ? 1 : ease([0.42, 0, 0.58, 1], ramp);
      ctx.globalCompositeOperation = "destination-in";
      ctx.globalAlpha = window.fault === "double-fade" ? alpha * alpha : alpha;
      ctx.fillRect(0, 0, width, height);
    }
    if (zoom === 3) return c;
    const small = canvas(width * zoom, height * zoom),
      out = small.getContext("2d");
    out.imageSmoothingQuality = "high";
    out.drawImage(c, 0, 0, small.width, small.height);
    return small;
  };
}
