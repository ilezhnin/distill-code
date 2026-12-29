// Small independent canvas consumer for the channels in winter atmosphere.
export async function replay({ slots: defaultSlots, curves, images }) {
  const bitmaps = new Map();
  async function decode(data) {
    const image = new Image();
    image.src = data;
    await image.decode();
    return image;
  }
  for (const [name, data] of images) bitmaps.set(name, await decode(data));
  function easing(index, t) {
    const c = curves[index];
    if (c === "linear") return t;
    if (c === "jump") return 1;
    if (c === "hold") return 0;
    if (c.steps) return Math.floor(t * c.steps) / c.steps;
    if (Array.isArray(c[0])) {
      const i = c.findIndex(([x]) => x >= t);
      const [x0, y0] = c[i - 1],
        [x1, y1] = c[i];
      return y0 + ((y1 - y0) * (t - x0)) / (x1 - x0);
    }
    const bez = (u, a, b) => 3 * u * (1 - u) * (a * (1 - u) + b * u) + u ** 3;
    let l = 0,
      h = 1;
    for (let i = 0; i < 30; i++) {
      const m = (l + h) / 2;
      if (bez(m, c[0], c[2]) < t) l = m;
      else h = m;
    }
    return bez(h, c[1], c[3]);
  }
  function pose(node, ms) {
    const p = {
      opacity: 1,
      sx: 1,
      sy: 1,
      tx: 0,
      ty: 0,
      ux: 0,
      uy: 0,
      angle: 0,
      turnY: 0,
      skewX: 0,
      ...node.base,
    };
    if (ms !== null)
      for (const {
        keys,
        direction,
        fields,
        durationMs,
        delayMs,
      } of node.tracks ?? []) {
        const f = Math.max(0, (ms - delayMs) / durationMs) % 1;
        const u = direction === "reverse" ? 1 - f : f;
        const i = keys.findIndex((k) => k[0] >= u);
        const b = keys[i],
          a = b[0] === u ? b : keys[i - 1];
        const s = a === b ? 0 : easing(a[1], (u - a[0]) / (b[0] - a[0]));
        fields.forEach((field, j) => {
          p[field] = a[j + 2] + s * (b[j + 2] - a[j + 2]);
        });
      }
    return p;
  }
  const canvas = (width, height) =>
    Object.assign(document.createElement("canvas"), {
      width,
      height,
    }).getContext("2d", { willReadFrequently: true });
  window.compare = async ({
    slots = defaultSlots,
    scheme,
    view,
    width,
    height,
    ms,
    intensity,
    ref,
    baseline,
    scale,
    savePair = true,
    windowWidth,
  }) => {
    const rad = Math.PI / 180;
    const W = width * scale,
      H = height * scale;
    const out = canvas(W, H),
      original = canvas(W, H);
    const bg =
      view === "chat"
        ? scheme === "dark"
          ? "#152b38"
          : "#ffffff"
        : scheme === "dark"
          ? "#0d1b26"
          : "#eef7fd";
    for (const c of [out, original]) {
      c.fillStyle = bg;
      c.fillRect(0, 0, W, H);
    }
    const background = out.getImageData(0, 0, 1, 1).data;
    const reference = await decode(ref);
    if (reference.width !== W || reference.height !== H)
      throw Error("Reference and replay sizes differ");
    original.drawImage(reference, 0, 0);
    const paths = [];
    let layerLeft;
    function draw(ctx, n, w, h, fall) {
      const p = pose(n, ms);
      const [lo, hi] = n.appear ?? [0, 0];
      const alpha =
        p.opacity *
        (lo === hi
          ? Number(intensity >= lo)
          : Math.max(0, Math.min(1, (intensity - lo) / (hi - lo)))) *
        {
          constant: 1,
          linear: intensity,
          saturate: Math.min(1, 2 * intensity),
          gentle: 0.2 + 0.6 * intensity,
          offset: Math.min(1, 0.3 + 1.4 * intensity),
          quadratic: 1 - 0.9 * (1 - intensity) ** 2,
        }[n.response ?? "constant"];
      const turn = Math.cos(p.turnY * rad);
      if (
        !alpha ||
        (n.face === "front" && turn <= 0) ||
        (n.face === "back" && turn >= 0)
      )
        return;
      const [ox, oy] = n.pivot ?? [0, 0];
      ctx.save();
      ctx.translate(n.x + p.tx + p.ux * w + ox, n.y + p.ty + p.uy * h + oy);
      ctx.rotate(p.angle * rad);
      ctx.scale(turn, 1);
      ctx.transform(1, 0, Math.tan(p.skewX * rad), 1, 0, 0);
      ctx.scale(p.sx, p.sy);
      ctx.translate(-ox, -oy);
      if (n.clip) {
        ctx.beginPath();
        ctx.rect(...n.clip);
        ctx.clip();
      }
      // Follow the travel identity through both face groups. The active
      // cutting's pivot includes the independent flutter and rock motion.
      const travel = n.tracks?.find(
        (t) => t.fields.includes("uy") && t.fields.includes("ux"),
      );
      if (travel) fall = `${travel.durationMs}/${travel.delayMs}`;
      if (fall && n.kind === "image") {
        const center = ctx.getTransform().transformPoint({ x: ox, y: oy });
        paths.push({
          key: fall,
          x: layerLeft + center.x / scale,
          y: center.y / scale,
        });
      }
      ctx.globalAlpha *= alpha;
      if (n.kind === "image")
        ctx.drawImage(
          bitmaps.get(n.image),
          ...n.source,
          0,
          0,
          n.width,
          n.height,
        );
      else if (alpha < 1 && n.children.length > 1) {
        const layer = canvas(ctx.canvas.width, ctx.canvas.height);
        layer.setTransform(ctx.getTransform());
        for (const child of n.children) draw(layer, child, w, h, fall);
        ctx.resetTransform();
        ctx.drawImage(layer.canvas, 0, 0);
      } else for (const child of n.children) draw(ctx, child, w, h, fall);
      ctx.restore();
    }
    const sidebar = view === "home" ? 212 : 0;
    const free = (width - sidebar - (view === "home" ? 664 : 860)) / 2;
    const strip = free - Math.max(24, Math.min(40, free * 0.065));
    for (const { slot, layers } of slots) {
      const corner = slot === "shell-corner";
      if (
        corner
          ? view !== "strip"
          : view === "strip" || slot.startsWith("chat") !== (view === "chat")
      )
        continue;
      const margin = !slot.endsWith("background") && !corner;
      if (margin && view === "page") continue;
      const box = margin ? strip : width;
      layerLeft = margin ? (slot.endsWith("right") ? width - box : sidebar) : 0;
      for (const l of layers) {
        const { when: c, edgeFade } = l;
        if (
          !intensity ||
          (c.scheme && c.scheme !== scheme) ||
          (c.view && c.view !== (corner ? "chat" : view)) ||
          box <= 0 ||
          box < c.minWidth ||
          box >= c.maxWidth ||
          height < c.minHeight ||
          height >= c.maxHeight ||
          (corner && height <= l.height + 12)
        )
          continue;
        const ctx = canvas(Math.ceil(box * scale), H);
        let a = box / l.width;
        let b = height / l.height;
        if (l.fit === "fixed") a = b = 1;
        if (l.fit === "contain") a = b = Math.min(a, b);
        if (l.fit === "cover") a = b = Math.max(a, b);
        ctx.scale(scale, scale);
        if (corner) {
          ctx.beginPath();
          ctx.rect(0, 12, box, height - 12);
          ctx.clip();
        }
        ctx.translate(
          (box - a * l.width) * l.anchor[0],
          (height - b * l.height) * l.anchor[1],
        );
        ctx.scale(a, b);
        draw(ctx, l.root, box / a, height / b);
        if (edgeFade && box < edgeFade.belowWidth) {
          ctx.resetTransform();
          const fade =
            edgeFade.mode === "shrink"
              ? Math.min(edgeFade.rightPx, edgeFade.belowWidth - box)
              : edgeFade.rightPx;
          const mask = ctx.createLinearGradient(
            (box - fade) * scale,
            0,
            box * scale,
            0,
          );
          mask.addColorStop(0, "black");
          mask.addColorStop(1, "transparent");
          ctx.globalCompositeOperation = "destination-in";
          ctx.fillStyle = mask;
          ctx.fillRect(0, 0, W, H);
        }
        out.drawImage(ctx.canvas, layerLeft * scale, 0);
      }
    }
    const pixels = (c) =>
      c.getImageData(0, 0, c.canvas.width, c.canvas.height).data;
    const src = pixels(original);
    const dst = pixels(out);
    const round = (n) => +n.toFixed(5);
    function error(a, b, stride, x, y, w, h) {
      let sum = 0;
      let ink = 0;
      for (let row = y; row < y + h; row++) {
        let i = (row * stride + x) * 4;
        for (let col = 0; col < w; col++, i += 4)
          for (let j = 0; j < 3; j++) {
            sum += Math.abs(a[i + j] - b[i + j]);
            ink += Math.abs(a[i + j] - background[j]);
          }
      }
      const channels = w * h * 3;
      return {
        mae: round(sum / channels),
        ink: round(ink / channels),
        rel: ink ? round(sum / ink) : Number(sum > 0),
      };
    }
    const result = error(src, dst, W, 0, 0, W, H);
    if (savePair) {
      const pair = canvas(W * 2, H);
      pair.drawImage(original.canvas, 0, 0);
      pair.drawImage(out.canvas, W, 0);
      result.pair = pair.canvas.toDataURL();
    }
    const both = (read) => ({ original: read(src), pack: read(dst) });
    function step(data, x, y, dx, dy) {
      const i = (y * W + x) * 4;
      const k = i + (dy * W + dx) * 4;
      return Math.max(
        Math.abs(data[i] - data[k]),
        Math.abs(data[i + 1] - data[k + 1]),
        Math.abs(data[i + 2] - data[k + 2]),
      );
    }
    if ((view === "chat" || view === "home") && strip > 2) {
      // A paper detail can cross the boundary for a few rows. A clipped
      // lamp leaves a sustained vertical step across the strip's inside edge.
      const x = Math.floor((sidebar + strip) * scale) - 2 * scale;
      result.seam = both((data) => {
        let peak = 0;
        let rows = 0;
        for (let y = 2 * scale; y < H; y += scale) {
          const jump = step(data, x, y, 4 * scale, 0);
          peak = Math.max(peak, jump);
          if (jump > 16) rows++;
        }
        return { peak, rows };
      });
    }
    if (view === "chat" && width === 1204 && height === 796) {
      // A one CSS pixel rim. Median over 25 samples excludes isolated flakes.
      function rim(data, top) {
        const values = [];
        for (let offset = -12; offset <= 12; offset++) {
          const pos = ((top ? 300 : 200) + offset) * scale;
          values.push(
            top
              ? step(data, pos, 0, 0, 2 * scale)
              : step(data, 0, pos, 2 * scale, 0),
          );
        }
        return values.sort((a, b) => a - b)[12];
      }
      result.top = both((data) => rim(data, true));
      result.left = both((data) => rim(data, false));
    }
    if (view === "home" && width >= 1440 && height >= 900) {
      // Measure each piece independently. Light from the opposite corner
      // must not cover a wrongly scaled village in the frame average.
      const size = 380 * scale;
      result.lamp = error(src, dst, W, sidebar * scale, 0, size, size);
      result.village = error(src, dst, W, W - size, H - size, size, size);
    }
    if (view === "strip" && windowWidth) {
      result.moon = error(
        src,
        dst,
        W,
        190 * scale,
        31 * scale,
        92 * scale,
        92 * scale,
      );
    }
    // Compare the multiset of active paths, including those temporarily
    // outside the panel. Report on-screen counts separately from density.
    const expected = [];
    for (const el of document.querySelectorAll(".kit-path")) {
      if (
        !el.checkVisibility() ||
        !(getComputedStyle(el.firstElementChild).opacity > 0)
      )
        continue;
      const timing = el
        .getAnimations()
        .find((a) => a.animationName === "kit-fall")
        ?.effect.getTiming();
      const css = getComputedStyle(el);
      const seconds = (name) => parseFloat(css.getPropertyValue(name)) * 1000;
      const duration = timing?.duration ?? seconds("--path-time");
      const delay = timing?.delay ?? seconds("--path-delay");
      if (!Number.isFinite(duration + delay))
        throw Error("Missing particle timing");
      const rect = el.firstElementChild.getBoundingClientRect();
      expected.push({
        key: `${Math.round(duration)}/${Math.round(delay)}`,
        x: rect.x + rect.width / 2,
        y: rect.y + rect.height / 2,
      });
    }
    const inside = ({ x, y }) =>
      x > 0 && x < width && y > (view === "strip" ? 12 : 0) && y < height;
    const extra = [...paths];
    const distances = [];
    const missing = expected.filter(({ key, x, y }) => {
      let i = -1;
      let nearest = Infinity;
      for (const [j, p] of extra.entries()) {
        if (p.key !== key) continue;
        const distance = Math.hypot(x - p.x, y - p.y);
        if (distance < nearest) {
          nearest = distance;
          i = j;
        }
      }
      if (i < 0) return true;
      distances.push(nearest);
      extra.splice(i, 1);
      return false;
    });
    result.particles = {
      original: expected.length,
      pack: paths.length,
      missing: missing.length,
      extra: extra.length,
      maxDistance: round(Math.max(0, ...distances)),
      originalInside: expected.filter(inside).length,
      packInside: paths.filter(inside).length,
      missingInside: missing.filter(inside).length,
      extraInside: extra.filter(inside).length,
    };
    if (baseline) {
      const old = canvas(W, H);
      const capture = await decode(baseline);
      if (view === "chat") {
        // 1440 by 900 app capture. Compare the two exposed strips only,
        // excluding controls, toast, panel corners and the rim at the top.
        old.drawImage(capture, -224, -64);
        const crop = (ctx) => {
          const c = canvas(140, 750);
          c.drawImage(ctx.canvas, 0, 32, 140, 220, 0, 0, 140, 220);
          c.drawImage(ctx.canvas, W - 140, 260, 140, 530, 0, 220, 140, 530);
          return c;
        };
        result.baseline = error(
          pixels(crop(old)),
          pixels(crop(out)),
          140,
          0,
          0,
          140,
          750,
        ).mae;
      } else {
        old.drawImage(capture, 0, 0);
        result.baseline = error(pixels(old), dst, W, 0, 0, W, H).mae;
      }
    }
    return result;
  };
}
