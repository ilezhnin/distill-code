// These functions run in the isolated authoring document. Capture one motion
// inventory before moving any drawing, including the hidden size variants.
export function prepare(boxes) {
  const all = (s) => [...document.querySelectorAll(s)];
  const cornerIndex = all(
    "#strip .kit-particles,#strip .kit-piece,#strip .kit-corner",
  ).findIndex((el) => el.matches(".kit-corner"));
  if (cornerIndex < 0) throw Error("Missing sidebar corner");
  for (const el of all(
    "#home .kit-particles,#home .kit-corner,#strip .kit-particles,#strip .kit-margin",
  ))
    el.remove();
  for (const wing of all(".kit-ledge-wing")) wing.remove();
  // The host reserves the middle 18 x 18 of the 36-unit mat. Keep the border
  // full size and refit only the corner silhouettes, in both edge weights.
  for (const mat of all(".kit-mat > svg")) {
    const [, ground, ornament, lantern] =
      mat.querySelectorAll(":scope > .kit-cast");
    if (mat.closest(".anniversary-paper")) {
      ground.setAttribute("transform", "translate(0 0.7)");
      ornament.setAttribute("transform", "translate(5.4 -0.9) scale(.77)");
    } else if (mat.closest(".halloween-paper")) {
      ornament.setAttribute("transform", "translate(10.1 10.6) scale(.71)");
    } else if (mat.closest(".lantern-paper")) {
      lantern.setAttribute("transform", "translate(1 .6)");
    } else if (mat.closest(".friday-paper")) {
      // Keep the post, hood, beam and bulb aligned. The three soft washes
      // fade across a narrower span than the light on the ground.
      for (const part of mat.children) {
        if (part.matches(".kit-cast ~ .kit-cast ~ :is(path,ellipse,g)"))
          part.setAttribute("transform", "translate(0 8.4) scale(.63 .74)");
        else if (part.matches("ellipse"))
          part.setAttribute("transform", "translate(2.4 8.4) scale(.35 .74)");
      }
    }
  }
  const style = document.createElement("style");
  style.textContent = `
 #chat .kit-wind { --kit-push:1px;--kit-swing:1px }
 #chat .kit-path { width:10px;height:10px }
 .kit-ledge{zoom:1;scale:none}
 .kit-piece{--kit-unit:1px}
 .kit-piece .anniversary-small,.kit-piece .friday-close,.kit-piece .friday-wide {display:block}
 `;
  document.head.append(style);
  const tint = document.querySelector(".kit-tint");
  function color(name) {
    const value = getComputedStyle(tint).getPropertyValue(name).trim();
    const parts =
      /^oklch\(([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)$/.exec(
        value,
      );
    if (!parts) throw Error(value);
    const [, l, unit, c, h, a = "1"] = parts;
    return [Number(l) / (unit ? 100 : 1), +c, +h, +a];
  }
  const card = { tint: color("--tint"), line: color("--line") };
  tint.closest("[data-seasonal-slot]").remove();
  for (const { slot, id, side } of boxes) {
    if (!side || slot === "composer-hang") continue;
    const mount = document.getElementById(id);
    for (const el of mount.querySelectorAll(".kit-rim > *")) {
      const end = el.matches(".kit-run")
        ? "run"
        : el.matches(".kit-answer,.anniversary-wick,.lantern-pool") ||
            (slot === "composer" &&
              el.querySelector(":scope > .halloween-halo"))
          ? "right"
          : "left";
      if (end !== side) el.remove();
    }
  }
  const targets = [
    ...new Set(document.getAnimations().map((a) => a.effect.target)),
  ].filter((el) => !el.matches(".seasonal-scene"));
  targets.forEach((el, i) => {
    el.dataset.motionId = i;
  });
  return {
    card,
    cornerIndex,
    targets: targets.map((el) => el.getAttribute("class")),
  };
}

export function arrange({ motions, boxes, scenes, prefix }) {
  const css = (el) => getComputedStyle(el);
  const all = (s) => [...document.querySelectorAll(s)];
  const num = (el, key) => {
    const value = parseFloat(css(el).getPropertyValue(`--${key}`));
    if (!Number.isFinite(value)) throw Error(`${el.className} missing ${key}`);
    return value;
  };
  const used = new Set();
  function motion(el) {
    const id = el.dataset.motionId;
    if (id === undefined) return [];
    if (used.has(id)) throw Error(`Duplicate target ${id}`);
    used.add(id);
    return motions[id];
  }
  for (const el of all("[data-motion-id],.seasonal-scene"))
    el.style.animation = "none";
  if (document.getAnimations().length) throw Error("Moving atlas");
  const leaves = new Map(),
    tiles = new Map();
  const group = (children, props = {}) => ({
    kind: "group",
    x: 0,
    y: 0,
    children,
    ...props,
  });
  function tile(el, x, y, particle = false) {
    const rect = el.getBoundingClientRect();
    const svg = el instanceof SVGSVGElement;
    const edge = el.matches(".kit-lamp-edge");
    // A full diffuse wash at 1x fits one third of the 3x atlas grid.
    // Keep the SVG cutouts and the lamp's paper pattern at native density.
    const step =
      edge || el.matches(".kit-lamp-still,.kit-lamp-heart,.kit-glow") ? 3 : 1;
    const mat = el.closest(".kit-mat");
    if (el.matches(".halloween-air > .kit-glow")) {
      const air = el.parentElement,
        box = air.getBoundingClientRect();
      const points = css(air)
        .clipPath.slice(8, -1)
        .split(",")
        .map((pair) => {
          const [x, y] = pair.trim().split(" ").map(parseFloat);
          return (
            (x * box.width) / 100 +
            box.left -
            rect.left +
            "px " +
            ((y * box.height) / 100 + box.top - rect.top) +
            "px"
          );
        });
      el.style.clipPath = `polygon(${points.join(",")})`;
    }
    const pad = svg ? (el.hasAttribute("data-grain") ? 12 : 4) : step;
    let left = -pad,
      top = -pad,
      width = rect.width,
      height = rect.height;
    if (svg && !mat && !particle) {
      const b = el.getBBox(),
        m = el.getScreenCTM();
      left += Math.floor(b.x * m.a + m.e - rect.left);
      top += Math.floor(b.y * m.d + m.f - rect.top);
      width = b.width * m.a + 1;
      height = b.height * m.d + 1;
    }
    if (!width || !height) throw Error(`Empty ${el.getAttribute("class")}`);
    if (mat) {
      el.style.setProperty(
        "--kit-edge",
        css(el).getPropertyValue("--kit-edge"),
      );
      el.style.overflow = "hidden";
    }
    if (edge) {
      // The mask is applied in the panel's own coordinates by layout.mjs.
      el.style.mask = "none";
      el.style.padding = "0";
      el.style.backgroundImage =
        "radial-gradient(circle 400px at center,var(--near) 25%,var(--far) 55%,transparent)";
      width = height = 800;
    }
    const w = Math.ceil((width + pad * 2) / step);
    const h = Math.ceil((height + pad * 2) / step);
    // The two moons have the same paper coordinates under different
    // viewBoxes. Their vertical offsets already live on the parent pivots.
    const moon =
      svg && el.closest(".halloween-paper") && el.viewBox.baseVal.width === 270;
    const key = moon
      ? "moon"
      : JSON.stringify([
          el.outerHTML
            .replace(/data-motion-id="\d+"/g, "")
            .replace(/_r_[a-z0-9]+_/g, "_local_"),
          edge ? 0 : rect.width,
          edge ? 0 : rect.height,
          left,
          top,
          w,
          h,
          css(el).filter,
          css(el).getPropertyValue("--ink"),
          css(el).getPropertyValue("--color"),
          css(el).getPropertyValue("--core"),
          css(el).getPropertyValue("--tone"),
        ]);
    if (!tiles.has(key)) {
      const tile = { el, w, h, left, top, step, edge, rect, refs: [] };
      tiles.set(key, tile);
      leaves.set(el, tile);
    }
    const item = tiles.get(key);
    const leaf = {
      kind: "image",
      x: x + left,
      y: y + top,
      width: w * step,
      height: h * step,
    };
    item.refs.push(leaf);
    return leaf;
  }
  function read(el, parent) {
    const style = css(el);
    if (style.display === "none") throw Error(`Hidden ${el.className}`);
    const layers = motion(el);
    const base = {};
    const light = el.matches(".kit-glow,.kit-lamp-still,.kit-lamp-heart");
    const edge = el.matches(".kit-lamp-edge");
    if (style.opacity !== "1") base.opacity = +style.opacity;
    if (!edge && style.scale !== "none") {
      const [sx, sy = sx] = style.scale.split(" ").map(Number);
      Object.assign(base, { sx, sy });
    }
    if (style.rotate !== "none") base.angle = parseFloat(style.rotate);
    if (style.transform !== "none") {
      const m = new DOMMatrix(style.transform);
      if (!m.is2D || m.b || m.c)
        throw Error(`Unexpected transform ${el.className}`);
      Object.assign(base, { tx: m.e, ty: m.f, sx: m.a, sy: m.d });
    }
    if (
      style.translate !== "none" &&
      layers.some((l) => l.tracks?.some((t) => t.fields.includes("tx")))
    ) {
      const [tx, ty = "0px"] = style.translate.split(" ");
      const length = (s, k) =>
        s.endsWith("%")
          ? (parseFloat(s) * parseFloat(style[k])) / 100
          : parseFloat(s);
      base.tx = length(tx, "width");
      base.ty = length(ty, "height");
      el.style.translate = "none";
    }
    const pivot = style.transformOrigin.split(" ").map(parseFloat);
    Object.assign(el.style, {
      animation: "none",
      transform: "none",
      scale: "none",
      rotate: "none",
      opacity: "1",
    });
    const rect = el.getBoundingClientRect();
    const x = rect.left - parent.left,
      y = rect.top - parent.top;
    let response;
    if (el.matches(".kit-piece,.kit-corner-piece")) response = "offset";
    if (el.matches(".kit-ledge")) response = "saturate";
    if (light) response = "quadratic";
    if (edge) response = "gentle";
    let gate;
    if (el.matches(".friday-wide")) gate = 453;
    if (el.matches(".friday-close")) gate = -453;
    if (el.matches(".anniversary-small")) gate = -185;
    if (el.matches("#chat [data-side=right] .lantern-placed[data-kind=swarm]"))
      gate = 210;
    if (el.matches("#chat .lantern-home > .kit-firelight")) gate = 560;
    let children;
    let clip;
    if (edge) {
      const dx = rect.width - 401,
        dy = rect.height - 401;
      return [
        group([tile(el, -400, -400)], {
          response,
          edge: [dx, dy],
          base: Object.keys(base).length ? base : undefined,
        }),
      ];
    }
    if (
      el instanceof SVGSVGElement ||
      light ||
      el.matches(".kit-thread,.kit-run,.kit-dot")
    ) {
      children = [tile(el, 0, 0)];
      if (el.matches(".kit-lamp-still"))
        children.push(
          ...[...el.querySelectorAll(".kit-lamp-pattern")].flatMap((p) =>
            read(p, rect),
          ),
        );
    } else {
      children = [...el.children].flatMap((child) =>
        child.matches("#home .kit-lamp-edge") ? [] : read(child, rect),
      );
      if (style.clipPath.startsWith("ellipse(")) {
        // The mirror's silver lip covers the corners of two intersecting
        // tangent squares. Undo the aspect and rotation before animating.
        const [rx, ry] = style.clipPath.match(/[\d.]+px/g).map(parseFloat);
        clip = [-rx, -rx, 2 * rx, 2 * rx];
        base.sy = ry / rx;
        const glass = group(children, { base: { angle: -45, sy: rx / ry } });
        children = [group([glass], { clip, base: { angle: 45 } })];
      }
    }
    if (el.matches(".friday-cone")) {
      // Intersect two stationary half planes. Undo each shear inside its
      // clip so the bank drifts intact behind both sides of the beam.
      const [ax, ay, bx, by, cx, cy, dx, dy] = style.clipPath
        .match(/-?[\d.]+px/g)
        .map(parseFloat);
      const left = (dx - ax) / (dy - ay);
      const right = (cx - bx) / (cy - by);
      const degrees = (slope) => (Math.atan(slope) * 180) / Math.PI;
      const bank = group(children, { base: { skewX: degrees(-right) } });
      const east = group([bank], {
        base: { skewX: degrees(right - left) },
        clip: [bx - right * by - 1024, 0, 1024, cy],
      });
      children = [
        group([east], {
          base: { skewX: degrees(left) },
          clip: [ax - left * ay, 0, 1024, dy],
        }),
      ];
    }
    if (!children.length) {
      if (layers.length) throw Error(`Empty animation ${el.className}`);
      return [];
    }
    const outer = layers[0] ?? {};
    for (const inner of layers.slice(1).reverse())
      children = [group(children, { pivot, ...inner })];
    Object.assign(base, outer.base);
    if (
      !outer.tracks &&
      !response &&
      !gate &&
      !clip &&
      !Object.keys(base).length
    ) {
      for (const c of children) {
        c.x += x;
        c.y += y;
      }
      return children;
    }
    const node = group(children, {
      x,
      y,
      gate,
      clip,
      response,
      tracks: outer.tracks,
    });
    if (Object.keys(base).length) node.base = base;
    if ((layers.length || node.base) && pivot.some(Boolean)) node.pivot = pivot;
    if (el.matches(".kit-lamp-still")) {
      node.outer = true;
      node.pivot = pivot;
    }
    return [node];
  }
  const items = [];
  for (const el of all("#home .kit-piece,#chat .kit-piece")) {
    const { side, anchor } = el.closest(".kit-margin").dataset;
    const rect = el.getBoundingClientRect();
    const [root] = read(el, rect);
    items.push({
      view: el.closest("section").id,
      side,
      anchor,
      width: rect.width,
      height: rect.height,
      least: num(el, "kit-least"),
      mirror: !!el.closest(".friday-mirror"),
      root,
    });
  }
  const corner = document.querySelector("#strip .kit-corner-piece");
  const cornerBox = corner.getBoundingClientRect();
  const [cornerRoot] = read(corner, cornerBox);
  const room = num(corner, "kit-height");
  cornerRoot.y += room - cornerBox.height;
  const trim = [...boxes.filter((b) => b.slot !== "toast-card"), ...scenes].map(
    (box) => {
      const el = document.getElementById(box.id);
      const nodes = read(el, el.getBoundingClientRect());
      if (!box.durationMs) return { ...box, root: group(nodes) };
      const [stage] = nodes;
      if (
        nodes.length !== 1 ||
        stage.response !== "saturate" ||
        stage.x ||
        stage.y
      )
        throw Error(`Unexpected scene origin ${box.id}`);
      return { ...box, root: stage };
    },
  );
  for (const el of all(".kit-path,.kit-face,.kit-particles"))
    Object.assign(el.style, {
      rotate: "none",
      transform: "none",
      scale: "none",
    });
  const winds = all(".kit-wind").map((el) => {
    const surface = el.parentElement;
    if (surface.dataset.motion !== "fall" || surface.hasAttribute("data-blow"))
      throw Error("Unexpected wind");
    const mirror = num(surface, "mirror-y");
    return {
      index: all("#chat .kit-piece,#chat .kit-particles").indexOf(surface),
      mirror,
      tracks: motion(el).map((l) => l.tracks),
      depth: num(el, "depth"),
      gust: num(el, "gust"),
      sway: num(el, "sway"),
      lean: num(el, "lean"),
      paths: [...el.children].map((p) => {
        const { zone, wide, tall, turn } = p.dataset;
        const face = p.firstElementChild;
        const size = num(p, "size");
        const faces = [...p.children].map((f) => {
          const art = f.firstElementChild;
          if (css(f).filter !== "none") art.style.filter = css(f).filter;
          const sprite = tile(art, 0, 0, true);
          sprite.pivot = [size / 2 - sprite.x, size / 2 - sprite.y];
          sprite.base = { angle: num(f, "tilt"), sy: mirror };
          return sprite;
        });
        return {
          zone,
          wide: +wide,
          tall: +tall,
          turn,
          x: num(p, "x"),
          y: num(p, "y"),
          vary: num(p, "vary"),
          size,
          face: num(p, "face"),
          opacity: num(face, "opacity"),
          rank: num(face, "rank"),
          tracks: motion(p).flatMap((l) => l.tracks),
          faces,
        };
      }),
    };
  });
  if (used.size !== motions.length)
    throw Error(
      "Unmapped motion " +
        [...motions.keys()].filter((i) => !used.has(String(i))),
    );
  // Flatten only positioning ancestors. Leave SVG filters and inherited inks in place.
  for (const el of all("section,div,span,svg")) {
    if (
      el.ownerSVGElement ||
      leaves.has(el) ||
      el.matches(".kit-beam,.kit-grain")
    )
      continue;
    el.style.display = el.matches(
      "svg,.kit-glow,.kit-lamp-heart,.kit-lamp-still,.kit-dot,.kit-thread,.kit-run,.kit-lamp-edge",
    )
      ? "none"
      : "contents";
  }
  for (const pattern of all(".kit-lamp-pattern"))
    pattern.closest(".kit-lamp").append(pattern);
  // SVG bounds exclude filters. Leave more than the deepest paper cast
  // (15px offset + three times the combined 1.2px and 11px blur) between
  // crops on the capture sheet only. Repacking never copies this gutter.
  const gutter = 64;
  const sheets = [];
  for (const t of [...tiles.values()].sort((a, b) => b.h - a.h || b.w - a.w)) {
    const { el, w, h, left, top, step, edge, rect } = t;
    if (el.matches(".kit-lamp-still,.kit-lamp-heart"))
      el.style.filter = "blur(0.45px)";
    if (el.matches(".kit-paper") && el.parentElement.dataset.kind === "river")
      el.style.maskImage = css(el.parentElement).maskImage;
    if (w > 950 || h > 965)
      throw Error(`Oversized ${w}x${h} ${el.getAttribute("class")}`);
    let shelf;
    for (const sheet of sheets) {
      shelf = sheet.rows.find((r) => r.h >= h && r.x + w <= 950);
      if (shelf) break;
    }
    if (!shelf) {
      let sheet = sheets.find((s) => s.height + gutter + h <= 965);
      if (!sheet) {
        sheet = {
          id: `${prefix}-${sheets.length}`,
          width: 0,
          height: 0,
          rows: [],
        };
        sheets.push(sheet);
      }
      const y = sheet.height ? sheet.height + gutter : 0;
      shelf = { x: 0, y, h, sheet };
      sheet.height = y + h;
      sheet.rows.push(shelf);
    }
    const { x, y, sheet } = shelf;
    for (const leaf of t.refs) {
      leaf.image = sheet.id;
      leaf.source = [x * 3, y * 3, w * 3, h * 3];
    }
    shelf.x = x + w + gutter;
    sheet.width = Math.max(sheet.width, x + w);
    el.dataset.sheet = sheet.id;
    Object.assign(el.style, {
      position: "absolute",
      top: `${y - top / step}px`,
      left: `${x - left / step}px`,
      right: "auto",
      bottom: "auto",
      width: `${edge ? 800 : rect.width}px`,
      height: `${edge ? 800 : rect.height}px`,
      translate: "none",
      scale: "none",
      transform: "none",
      rotate: "none",
      boxSizing: "border-box",
    });
    if (step > 1) {
      el.style.transformOrigin = "0 0";
      el.style.scale = String(1 / step);
    }
  }
  // Discard paint layers from measurement before the viewport changes.
  // Otherwise a sheet may reuse a partially rasterized SVG from the stage.
  document.body.style.display = "none";
  return {
    items,
    winds,
    corner: { width: cornerBox.width, height: room, root: cornerRoot },
    trim,
    sheets: sheets.map(({ id, width, height }) => ({ id, width, height })),
  };
}
export function show(id) {
  const sheet = document.body.cloneNode(true);
  for (const el of sheet.querySelectorAll("[data-sheet]"))
    el.style.display = el.dataset.sheet === id ? "block" : "none";
  sheet.style.display = "block";
  document.body.replaceWith(sheet);
}
