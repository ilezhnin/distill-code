// Resolve media and container decisions before detaching any artwork.
export function prepare(boxes) {
  const all = (s) => [...document.querySelectorAll(s)];
  const css = (e) => getComputedStyle(e);
  const tint = document.querySelector(".kit-tint");
  function color(name) {
    const match =
      /^oklch\(([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)$/.exec(
        css(tint).getPropertyValue(name).trim(),
      );
    if (!match) throw Error(`Unsupported card ink ${name}`);
    return [+match[1], +match[2], +match[3], Number(match[4] ?? 1)];
  }
  const card = { tint: color("--tint"), line: color("--line") };
  tint.closest("[data-seasonal-slot]").remove();
  for (const { id, side } of boxes) {
    if (!side) continue;
    const root = document.getElementById(id);
    for (const stand of root.querySelectorAll(
      ".kit-stand,.harvest-low-moon,.perseids-meteor",
    )) {
      if (stand.matches(".kit-answer") !== (side === "right")) stand.remove();
    }
  }
  for (const wing of all(".kit-ledge-wing")) wing.remove();
  for (const e of all(
    "#strip .kit-margin,#strip .kit-particles,#home .kit-particles,#home .kit-corner,.kit-lamp-edge",
  )) {
    if (
      !e.matches(
        "#chat .kit-lamp-edge,#home .lunar-town,#home .programmers-corner",
      )
    )
      e.remove();
  }
  for (const e of all(".perseids-house,.perseids-boulders")) {
    if (css(e).display === "none") e.remove();
    else e.style.display = "inline";
  }
  for (const e of all(".kit-mat > svg")) {
    e.style.setProperty("--kit-edge", css(e).getPropertyValue("--kit-edge"));
    e.style.overflow = "hidden";
  }
  const style = document.createElement("style");
  style.textContent = `
 .kit-piece{display:block!important;--kit-unit:1px;width:var(--kit-width);height:var(--kit-height)}
 .perseids-reach{display:block!important}
 #chat .kit-wind{--kit-push:1px;--kit-swing:1px}
 #chat .kit-path{width:10px;height:10px}
 .kit-ledge{zoom:1;scale:none}
 .kit-lamp-edge{mask:none}
 `;
  style.id = "export-layout";
  document.head.append(style);
  const targets = [
    ...new Set(
      document
        .getAnimations()
        .filter((a) => a.animationName !== "seasonal-scene")
        .map((a) => a.effect.target),
    ),
  ];
  targets.forEach((e, i) => {
    e.dataset.motion = i;
  });
  return {
    card,
    targets: targets.map((e) => [
      e.getAttribute("class"),
      e.closest(".seasonal-scene")?.id,
    ]),
  };
}

// Capture the actual palette cascade, including the non-SVG leaves of the kit.
export function measure({ motions, boxes, scenes }) {
  const all = (s) => [...document.querySelectorAll(s)];
  const css = (e) => getComputedStyle(e);
  const num = (e, k) => {
    const n = parseFloat(css(e).getPropertyValue(`--${k}`));
    if (!Number.isFinite(n)) throw Error(`Missing ${k} on ${e.className}`);
    return n;
  };
  const used = new Set();
  function motion(e) {
    if (!e.hasAttribute("data-motion")) return [];
    const i = +e.dataset.motion;
    used.add(i);
    return motions[i];
  }
  for (const e of all("[data-motion],.seasonal-scene"))
    e.style.animation = "none";
  const leaves = new Map(),
    unique = new Map(),
    tiles = [];
  const rect = (e) => e.getBoundingClientRect();
  function tile(e, x, y) {
    const r = rect(e);
    const w = r.width,
      h = r.height;
    const svg = e instanceof SVGSVGElement;
    const mat = !!e.closest(".kit-mat");
    let units = 1;
    let left = 0,
      top = 0,
      width = w,
      height = h;
    // The groves include zero-length paths to set their gradient bounds.
    // Only the trees inside the declared paper box need atlas space.
    if (svg && !mat && !e.matches(".perseids-grove")) {
      const box = e.getBBox(),
        m = e.getScreenCTM();
      units = Math.max(1, m.a, m.d);
      left = box.x * m.a + m.e - r.left;
      top = box.y * m.d + m.f - r.top;
      width = box.width * m.a;
      height = box.height * m.d;
    }
    // A straight stroke has zero fill extent on one axis. The padding
    // below supplies room for its round caps and stroke width.
    if (!width && !height) {
      e.style.visibility = "hidden";
      return [];
    }
    const light = e.matches(
      ".kit-glow,.kit-lamp-still,.kit-lamp-heart,.kit-lamp-edge",
    );

    // getBBox omits drop shadows. Allow three blur radii plus the
    // down-right offset of the deepest Cast (paper/material.css).
    const step = mat
      ? 0
      : Math.max(
          0,
          ...Array.from(e.querySelectorAll(".kit-cast"), (g) =>
            Number(g.dataset.step),
          ),
        );
    const pad = light ? 1 : svg ? (e.hasAttribute("data-grain") ? 9 : 5) : 2;
    // Particle viewBoxes can be smaller than their CSS size.
    const blur = Math.max(pad, Math.ceil(units * [0, 2, 8, 15, 33][step]));
    left = Math.floor(left) - blur;
    top = Math.floor(top) - blur;
    width =
      Math.ceil(width) +
      2 * blur +
      1 +
      Math.ceil(units * [0, 0, 1, 3, 10][step]);
    height =
      Math.ceil(height) +
      2 * blur +
      1 +
      Math.ceil(units * [0, 0, 2, 5, 15][step]);
    if (width > 1300 && e.closest(".harvest-paper")) {
      left = -12;
      width = w + 24;
    }
    // Lay the Milky Way along its flight axis (118 degrees from up).
    // Each view has its own continuous masked river, including the bank.
    const river = e.querySelector("g[data-reach]");
    if (river) {
      river.setAttribute("transform", "rotate(-28 132 150)");
      // Visible extent of the torn paper and dust in flight coordinates.
      left = 132 - 200;
      top = 150 - 100;
      width = 200 + Number(river.dataset.reach) + 2;
      height = 206;
    }
    const key = JSON.stringify([
      river && e.closest("section").id,
      w,
      h,
      width,
      height,
      css(e).backgroundColor,
      css(e).backgroundImage,
      css(e).getPropertyValue("--kit-edge"),
      css(e).getPropertyValue("--near"),
      css(e).getPropertyValue("--reach"),
      css(e).getPropertyValue("--color"),
      e.closest(".harvest-wheat,.perseids-house")?.className,
      e.outerHTML
        .replaceAll(/ data-motion="\d+"/g, "")
        .replaceAll(/_r_[0-9a-z]+_/g, "_id_"),
    ]);
    let index = unique.get(key);
    if (index === undefined) {
      index = tiles.length;
      unique.set(key, index);
      // Capture a complete wash at one texel per CSS pixel. The atlas
      // and all the sharp paper above it remain at three texels per px.
      const factor = light ? 3 : 1;
      // At 1x Painter halves 3x paper to 1.5x. Odd dimensions round
      // above that limit and cause a second reduction, losing hairlines.
      const span = (size) =>
        light ? Math.ceil(size / factor) : 2 * Math.ceil(size / 2);
      tiles.push({ width: span(width), height: span(height), factor });
      leaves.set(e, { index, w, h, left, top });
    } else e.style.visibility = "hidden";
    const tile = tiles[index];
    const image = {
      kind: "image",
      x: x + left,
      y: y + top,
      width: tile.width * tile.factor,
      height: tile.height * tile.factor,
      tile: index,
    };
    return river
      ? [group([image], { pivot: [132, 150], base: { angle: 28 } })]
      : [image];
  }
  const group = (children, extra = {}) => ({
    kind: "group",
    x: 0,
    y: 0,
    children,
    ...extra,
  });
  function read(e, parent) {
    const style = css(e);
    if (style.display === "none") {
      e.remove();
      return [];
    }
    const groups = motion(e);
    const base = {};
    if (style.opacity !== "1") base.opacity = Number(style.opacity);
    if (style.rotate !== "none")
      base.angle = CSSNumericValue.parse(style.rotate).to("deg").value;
    if (style.scale !== "none") {
      const [sx, sy = sx] = style.scale.split(" ").map(Number);
      base.sx = sx;
      base.sy = sy;
    }
    if (style.transform !== "none") {
      const m = new DOMMatrix(style.transform);
      if (!m.is2D || m.b || m.c)
        throw Error(`Unsupported matrix ${e.className}`);
      Object.assign(base, { tx: m.e, ty: m.f, sx: m.a, sy: m.d });
    }
    const pivot = style.transformOrigin.split(" ").map(parseFloat);
    if (groups.some((g) => g.tracks.some((t) => t.fields.includes("tx")))) {
      const [tx, ty = "0"] = style.translate.split(" ");
      const len = (s, dim) =>
        s.endsWith("%")
          ? (parseFloat(s) * parseFloat(dim)) / 100
          : parseFloat(s);
      if (tx !== "none")
        Object.assign(base, {
          tx: len(tx, style.width),
          ty: len(ty, style.height),
        });
      e.style.translate = "none";
    }
    Object.assign(e.style, {
      transform: "none",
      rotate: "none",
      scale: "none",
      opacity: "1",
    });
    const r = rect(e);
    const x = r.left - parent.left,
      y = r.top - parent.top;
    const lamp = e.matches(
      ".kit-lamp-still,.kit-lamp-heart,.kit-lamp-edge,.kit-glow",
    );
    const response = lamp
      ? "quadratic"
      : e.matches(".kit-ledge")
        ? "saturate"
        : e.matches(".kit-piece,.kit-corner-piece")
          ? "offset"
          : undefined;
    const leaf =
      lamp ||
      e instanceof SVGSVGElement ||
      e.matches(".kit-thread,.kit-dot,.perseids-meteor,.lunar-flash");
    let children = leaf
      ? tile(e, 0, 0)
      : [...e.children].flatMap((c) => read(c, r));
    if (!children.length) return [];
    const when = e.matches(".harvest-low-moon")
      ? { maxWidth: 1187 }
      : e.matches(".perseids-meteor[data-line=rim]")
        ? { maxWidth: 1238 }
        : undefined;
    if (
      !groups.length &&
      !Object.keys(base).length &&
      !response &&
      !when &&
      !e.matches(".perseids-reach")
    ) {
      for (const c of children) {
        c.x += x;
        c.y += y;
      }
      return children;
    }
    for (const g of groups.slice(1).reverse())
      children = [group(children, { pivot, ...g })];
    const first = groups[0] ?? {};
    Object.assign(base, first.base);
    const node = group(children, {
      x,
      y,
      response,
      when,
      pivot,
      ...first,
      base,
    });
    if (!Object.keys(base).length) delete node.base;
    if (e.matches(".kit-lamp-edge")) node.type = "edge";
    if (e.matches(".kit-lamp-still")) node.type = "halo";
    if (e.matches(".perseids-reach")) node.type = "reach";
    return [node];
  }
  const ornaments = boxes
    .filter((b) => b.slot && b.slot !== "toast-card")
    .map((b) => {
      const e = document.getElementById(b.id);
      const children = read(e, rect(e));
      if (!children.length) throw Error(`Missing ${b.id}`);
      return { ...b, root: group(children) };
    });
  const puppets = scenes.map(({ id }) => {
    const el = document.getElementById(id);
    const nodes = read(el, rect(el));
    if (nodes.length !== 1) throw Error(`Unexpected stage ${id}`);
    return nodes[0];
  });
  const pieces = all(".kit-piece,.kit-corner-piece").map((e) => {
    const container = e.closest(".kit-margin");
    const { side, anchor } = container?.dataset ?? {};
    const view = e.closest("section").id;
    const tight = !!e.closest(".programmers-tight,.lunar-single");
    const lunar = !!e.closest(".lunar-paper");
    const radiant = !!e.closest(".perseids-radiant");
    const rail = !!e.closest(".harvest-beside");
    const ground = !!e.closest(".harvest-dusk");
    const { width, height } = rect(e);
    const lamp = e.querySelector(".kit-lamp");
    const center = lamp ? [num(lamp, "x"), num(lamp, "y")] : undefined;
    const least = container ? num(container, "kit-least") : 1;
    const [root] = read(e, rect(e));
    if (!root) throw Error("Empty piece");
    return {
      view,
      side,
      anchor,
      width,
      height,
      least,
      tight,
      lunar,
      radiant,
      rail,
      ground,
      center,
      root,
    };
  });
  for (const e of all(".kit-path,.kit-face"))
    Object.assign(e.style, {
      rotate: "none",
      transform: "none",
      translate: "none",
      scale: "none",
      opacity: "1",
    });
  const winds = all(".kit-wind").map((e) => ({
    tracks: motion(e).map((g) => g.tracks),
    kind: e.parentElement.dataset.motion,
    lean: num(e, "lean"),
    depth: num(e, "depth"),
    gust: num(e, "gust"),
    sway: num(e, "sway"),
    quiet: !!e.closest(".lunar-quiet"),
    paths: [...e.children].map((p) => {
      const { zone, wide, tall, turn } = p.dataset;
      const f = p.firstElementChild;
      const size = num(p, "size");
      const opacity = num(f, "opacity"),
        rank = num(f, "rank");
      const faces = [...p.children].map((face) => {
        const children = [...face.children].flatMap((c) => read(c, rect(face)));
        return group(children, {
          pivot: [size / 2, size / 2],
          base: { angle: num(face, "tilt") },
        });
      });
      return {
        zone,
        wide: +wide,
        tall: +tall,
        turn,
        size,
        x: num(p, "x"),
        y: num(p, "y"),
        vary: num(p, "vary"),
        rank,
        face: num(p, "face"),
        opacity,
        tracks: motion(p).flatMap((g) => g.tracks),
        faces,
      };
    }),
  }));
  if (used.size !== motions.length)
    throw Error(
      "Unbound targets " +
        all("[data-motion]")
          .filter((e) => !used.has(+e.dataset.motion))
          .map((e) => e.className),
    );
  for (const e of all("section,div,span,svg")) {
    if (e.style.visibility === "hidden") {
      e.style.display = "none";
      continue;
    }
    if (
      leaves.has(e) ||
      e.closest(".kit-glow,.kit-lamp-heart,.kit-lamp-still,.perseids-meteor")
    )
      continue;
    e.style.zoom = "1";
    e.style.display = e instanceof SVGSVGElement ? "none" : "contents";
  }
  document.getElementById("export-layout").textContent =
    ".kit-piece{--kit-unit:1px}.kit-lamp-edge{mask:none}";
  window.tiles = [...leaves].map(([e, { index, w, h, left, top }]) => {
    Object.assign(e.style, {
      display: "none",
      position: "absolute",
      width: `${w}px`,
      height: `${h}px`,
      right: "auto",
      bottom: "auto",
      translate: "none",
      boxSizing: "border-box",
    });
    return { e, index, left, top };
  });
  return { tiles, ornaments, puppets, pieces, winds };
}
