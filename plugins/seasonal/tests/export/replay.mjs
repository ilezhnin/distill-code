// Test-only Canvas playback. This page gets only the two exported files.
// Coordinates and atlas rectangles use logical px. Times are in milliseconds.
export async function replay({ json, png }) {
  const { drawings, density, curves } = json;
  const atlas = new Image();
  atlas.src = png;
  await atlas.decode();
  const canvas = (w, h) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c;
  };

  // An empty tile or an opaque rim indicates a missing drawing or atlas bleed.
  const pixels = canvas(atlas.width, atlas.height).getContext("2d", {
    willReadFrequently: true,
  });
  pixels.drawImage(atlas, 0, 0);
  function checkTile(node) {
    if (node.children) {
      node.children.forEach(checkTile);
      return;
    }
    const { u, v, w, h } = node;
    const width = w * density,
      height = h * density;
    const { data } = pixels.getImageData(
      u * density,
      v * density,
      width,
      height,
    );
    let painted = false;
    for (let i = 0; i < width * height; i++) {
      if (!data[4 * i + 3]) continue;
      painted = true;
      if (
        i < width ||
        i >= width * (height - 1) ||
        i % width === 0 ||
        i % width === width - 1
      )
        throw Error(`Clipped tile at ${u},${v}`);
    }
    if (!painted) throw Error(`Empty tile at ${u},${v}`);
  }
  for (const drawing of Object.values(drawings)) checkTile(drawing.root);

  // CSS timing comes through a seconds-to-ms conversion. Drop only floating
  // point noise at an iteration boundary, never round authored ms.
  function snap(value) {
    const nearest = Math.round(value);
    return Math.abs(nearest - value) <=
      4 * Number.EPSILON * Math.max(1, Math.abs(value))
      ? nearest
      : value;
  }
  function ease(curve, t) {
    if (curve === "linear") return t;
    if (curve === "hold") return t < 1 ? 0 : 1;
    if (curve === "jump") return 1;
    if (curve.steps) return Math.floor(t * curve.steps) / curve.steps;
    if (Array.isArray(curve[0])) {
      const i = curve.findIndex(([x]) => x > t);
      if (i < 0) return curve.at(-1)[1];
      const [x, y] = curve[i - 1];
      const [nextX, nextY] = curve[i];
      return y + ((nextY - y) * (t - x)) / (nextX - x);
    }
    const bezier = (p, a, b) =>
      3 * p * (1 - p) * ((1 - p) * a + p * b) + p ** 3;
    let lo = 0,
      hi = 1;
    for (let i = 0; i < 22; i++) {
      const mid = (lo + hi) / 2;
      if (bezier(mid, curve[0], curve[2]) < t) lo = mid;
      else hi = mid;
    }
    return bezier((lo + hi) / 2, curve[1], curve[3]);
  }

  function pose(tracks, ms) {
    const values = {};
    for (const {
      fields,
      duration,
      delay,
      loop,
      keys,
      direction,
      fill,
    } of tracks ?? []) {
      if (ms < delay && fill !== "both" && fill !== "backwards") continue;
      if (
        !loop &&
        ms >= delay + duration &&
        fill !== "both" &&
        fill !== "forwards"
      )
        continue;
      const cycles = snap(Math.max(0, ms - delay) / duration);
      const odd = loop && Math.floor(cycles) % 2 === 1;
      const progress = loop ? cycles % 1 : Math.min(cycles, 1);
      const backwards =
        direction === "reverse" ||
        (direction === "alternate" && odd) ||
        (direction === "alternate-reverse" && !odd);
      const t = backwards ? 1 - progress : progress;
      const i = keys.findIndex((k) => k[0] > t);
      const b = keys[i] ?? keys.at(-1);
      const a = keys[i - 1] ?? b;
      const p = a === b ? 0 : ease(curves[a[1]], (t - a[0]) / (b[0] - a[0]));
      fields.forEach((f, j) => {
        const value = a[j + 2] + (b[j + 2] - a[j + 2]) * p;
        if (["x", "y", "turn", "sx", "sy", "opacity"].includes(f)) {
          values[f] = value;
          return;
        }
        values.transform ??= new DOMMatrix();
        const m = values.transform;
        switch (f) {
          case "rotate":
            m.rotateSelf(value);
            break;
          case "rotateX":
            m.rotateSelf(value, 0, 0);
            break;
          case "rotateY":
            m.rotateSelf(0, value, 0);
            break;
          case "skewX":
            m.skewXSelf(value);
            break;
          case "scaleX":
            m.scaleSelf(value, 1);
            break;
          case "scaleY":
            m.scaleSelf(1, value);
            break;
          case "translateX":
            m.translateSelf(value, 0);
            break;
          case "translateY":
            m.translateSelf(0, value);
            break;
          default:
            throw Error(`Unknown motion field ${f}`);
        }
      });
    }
    return values;
  }

  const degree = Math.PI / 180;
  function draw(ctx, node, ms, intensity) {
    const { x, y, w, h, u, v, children, tracks } = node;
    if (!children) {
      ctx.drawImage(
        atlas,
        u * density,
        v * density,
        w * density,
        h * density,
        x,
        y,
        w,
        h,
      );
      return;
    }
    const p = { ...node.rest, ...pose(tracks, ms) };
    const strength =
      node.response === "puppet"
        ? Math.min(1, 2 * intensity)
        : node.response === "paper"
          ? Math.min(1, 0.3 + 1.4 * intensity)
          : 1;
    const opacity = strength * Math.max(0, Math.min(1, p.opacity ?? 1));
    if (!opacity) return;
    const [ox, oy] = node.origin ?? [0, 0];
    ctx.save();
    ctx.translate(x + (p.x ?? 0) + ox, y + (p.y ?? 0) + oy);
    if (p.turn) ctx.rotate(p.turn * degree);
    ctx.scale(p.sx ?? 1, p.sy ?? 1);
    if (p.matrix) ctx.transform(...p.matrix);
    const m = p.transform;
    if (m) ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
    ctx.translate(-ox, -oy);
    // The kit pre-mirrors the back artwork. A negative normal reveals it.
    const visible = node.faces ? [children[m?.m33 < 0 ? 1 : 0]] : children;
    // Fade a composed group once, especially where the wing overlaps the snow.
    if (opacity < 1 && visible.length > 1) {
      const layer = canvas(ctx.canvas.width, ctx.canvas.height);
      const group = layer.getContext("2d");
      group.setTransform(ctx.getTransform());
      for (const child of visible) draw(group, child, ms, intensity);
      ctx.resetTransform();
      ctx.globalAlpha *= opacity;
      ctx.drawImage(layer, 0, 0);
    } else {
      ctx.globalAlpha *= opacity;
      for (const child of visible) draw(ctx, child, ms, intensity);
    }
    ctx.restore();
  }

  window.frame = (name, ms, zoom, intensity = 1) => {
    const { w, h, root, sceneDuration } = drawings[name];
    const c = canvas(w * density, h * density);
    const ctx = c.getContext("2d");
    ctx.scale(density, density);
    draw(ctx, root, ms, intensity);
    // Stand in for the host after the whole scene has been composited.
    if (sceneDuration) {
      const t = ms / sceneDuration;
      const ramp = Math.min(t / 0.04, (0.99 - t) / 0.04);
      if (ramp < 1) {
        ctx.globalCompositeOperation = "destination-in";
        ctx.globalAlpha = ramp <= 0 ? 0 : ease([0.42, 0, 0.58, 1], ramp);
        ctx.fillRect(0, 0, w, h);
      }
    }
    if (zoom === density) return c;
    const smaller = canvas(w * zoom, h * zoom);
    const out = smaller.getContext("2d");
    out.imageSmoothingQuality = "high";
    out.drawImage(c, 0, 0, smaller.width, smaller.height);
    return smaller;
  };
}
