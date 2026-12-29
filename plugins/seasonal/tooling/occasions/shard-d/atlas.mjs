// Measure unanimated layout before moving any leaves. Keep palette ancestors
// and local SVG references in the offline document during rasterization.
export function arrange({ boxes, motions, prefix }) {
  const all = (s) => [...document.querySelectorAll(s)];
  const css = (el) => getComputedStyle(el);
  function number(el, key) {
    const n = parseFloat(css(el).getPropertyValue(`--${key}`));
    if (!Number.isFinite(n)) throw Error(`Missing ${key} on ${el.className}`);
    return n;
  }
  const group = (children, x = 0, y = 0) => ({ kind: "group", x, y, children });
  const tiles = new Map(),
    cache = new Map();
  function tile(el, rect) {
    const svg = el instanceof SVGSVGElement;
    const edge = el.matches(".kit-lamp-edge");
    const density =
      edge ||
      el.matches(
        ".kit-lamp-still,.kit-lamp-heart,.kit-glow,.solstice-gate-glow",
      )
        ? 1
        : 3;
    const mat = el.matches(".kit-mat>svg");
    const pad = el.hasAttribute("data-grain") ? 13 : svg ? 5 : 1;
    let left = 0,
      top = 0,
      w = rect.width,
      h = rect.height;
    if (svg && !mat) {
      const box = el.getBBox(),
        m = el.getScreenCTM();
      left = Math.floor(box.x * m.a + m.e - rect.left);
      top = Math.floor(box.y * m.d + m.f - rect.top);
      w = box.width * m.a + 1;
      h = box.height * m.d + 1;
      // Long projected shadows in the summer meadow are clipped by the SVG land.
      if (el.querySelector(".solstice-dusk")) {
        left = top = 0;
        w = rect.width;
        h = rect.height;
        el.style.overflow = "hidden";
      }
    }
    if (mat) {
      el.style.setProperty(
        "--kit-edge",
        css(el).getPropertyValue("--kit-edge"),
      );
      el.style.overflow = "hidden";
    }
    if (edge) {
      el.style.mask = "none";
      el.style.padding = "0";
      el.style.backgroundPosition = "0 0";
      el.style.backgroundImage = css(el).backgroundImage.replace(
        /at [^,]+,/,
        "at 400px 400px,",
      );
      w = h = 800;
    }
    // Bake the Home fade in the original coordinate system before the
    // lamp leaves its masked parent. Chat uses the same lamp unmasked.
    const mask = el.closest("#home .patrick-light");
    if (mask) {
      const box = mask.getBoundingClientRect();
      Object.assign(el.style, {
        maskImage: css(mask).maskImage,
        maskPosition: `${box.left - rect.left}px ${box.top - rect.top}px`,
        maskSize: `${box.width}px ${box.height}px`,
        maskRepeat: "no-repeat",
      });
    }
    if (!(w > 0 && h > 0))
      throw Error(`Empty tile ${el.getAttribute("class")}`);
    const width = Math.ceil(w) + 2 * pad,
      height = Math.ceil(h) + 2 * pad;
    const key = [
      rect.width,
      rect.height,
      left,
      top,
      width,
      height,
      el.closest(".kit-wind")?.dataset.zone,
      css(el).backgroundImage,
      css(el).backgroundColor,
      css(el).getPropertyValue("--ink"),
      el.outerHTML
        .replace(/_r_[a-z0-9]+_/g, "_id_")
        .replace(/data-index="\d+"/g, ""),
    ].join("|");
    const leaf = {
      kind: "image",
      width,
      height,
      x: left - pad - (edge ? 400 : 0),
      y: top - pad - (edge ? 400 : 0),
      source: [],
    };
    let item = cache.get(key);
    if (!item) {
      item = {
        leaves: [],
        left,
        top,
        width,
        height,
        pad,
        w: edge ? w : rect.width,
        h: edge ? h : rect.height,
        density,
      };
      tiles.set(el, item);
      cache.set(key, item);
    } else el.dataset.duplicate = "yes";
    item.leaves.push(leaf);
    return leaf;
  }
  for (const el of all("[data-index]")) el.style.animation = "none";
  if (document.getAnimations().length) throw Error("Unbound animation");
  function motion(el) {
    return motions[el.dataset.index] ?? [];
  }
  function read(el, parent) {
    const style = css(el);
    if (style.display === "none") return [];
    if (style.display === "contents")
      return [...el.children].flatMap((c) => read(c, parent));
    const base = {};
    const edge = el.matches(".kit-lamp-edge");
    const layers = motion(el);
    if (style.opacity !== "1") base.opacity = Number(style.opacity);
    if (!edge && style.scale !== "none") {
      const [sx, sy = sx] = style.scale.split(" ").map(Number);
      Object.assign(base, { sx, sy });
    }
    if (style.rotate !== "none") base.angle = parseFloat(style.rotate);
    if (style.transform !== "none") {
      const m = new DOMMatrix(style.transform);
      if (!m.is2D || m.b || m.c)
        throw Error(`Unknown transform ${el.className}`);
      Object.assign(base, { tx: m.e, ty: m.f, sx: m.a, sy: m.d });
    }
    Object.assign(el.style, {
      scale: "none",
      rotate: "none",
      transform: "none",
      opacity: "1",
    });
    const rect = el.getBoundingClientRect();
    const x = rect.left - parent.left,
      y = rect.top - parent.top;
    const pivot = style.transformOrigin.split(" ").map(parseFloat);
    const light = el.matches(".kit-glow,.kit-lamp-still,.kit-lamp-heart");
    const leaf =
      light ||
      edge ||
      el instanceof SVGSVGElement ||
      el.matches(".kit-dot,.kit-thread,.kit-run,.solstice-gate-glow");
    let children = leaf
      ? [tile(el, rect)]
      : [...el.children].flatMap((c) => read(c, rect));
    if (!children.length) return [];
    for (const nested of layers.slice(1).reverse())
      children = [{ ...group(children), pivot, tracks: nested }];
    const node = group(children, x, y);
    if (layers.length) node.tracks = layers[0];
    if (Object.keys(base).length) node.base = base;
    if (node.base || node.tracks) node.pivot = pivot;
    if (light) node.response = "quadratic";
    if (edge) node.response = "gentle";
    if (el.matches(".solstice-gate-sky"))
      node.clip = [0, 0, rect.width, rect.height];
    if (el.matches(".kit-lamp-still")) {
      node.outer = true;
      node.pivot = pivot;
    }
    if (el.matches(".spring-lift")) {
      node.lift = {
        extra: el.hasAttribute("data-extra"),
        height: rect.height,
        viewport: innerHeight,
      };
    }
    if (
      !node.base &&
      !node.tracks &&
      !node.clip &&
      !node.response &&
      !node.outer
    ) {
      for (const child of children) {
        child.x += x;
        child.y += y;
      }
      return children;
    }
    return [node];
  }
  const ornaments = boxes
    .filter((b) => b.slot !== "toast-card")
    .map((box) => {
      const el = document.getElementById(box.id);
      const root = group(read(el, el.getBoundingClientRect()));
      if (!root.children.length) throw Error(`Empty ${box.slot} ${box.side}`);
      return { ...box, root };
    });
  const pieces = all(".kit-piece,.kit-corner-piece").map((el) => {
    const container = el.closest(".kit-margin");
    const view = el.closest("section").id;
    const rect = el.getBoundingClientRect();
    const edge = el.querySelector(".kit-lamp-edge");
    let wash;
    if (edge && view === "chat") {
      const lamp = el.querySelector(".kit-lamp").getBoundingClientRect();
      const [sprite] = read(edge, rect);
      wash = { x: lamp.left - rect.left, y: lamp.top - rect.top, sprite };
      edge.style.display = "none";
    }
    if (el.querySelector(".patrick-shower"))
      el.querySelector(".patrick-shower").style.translate = "none";
    const root = group(read(el, rect));
    root.response = "offset";
    return {
      view,
      root,
      wash,
      width: rect.width,
      height: rect.height,
      side: container?.dataset.side,
      anchor: container?.dataset.anchor,
      least: container ? number(container, "kit-least") : 1,
      small: !!el.closest(".sakura-small"),
      lone: !!el.closest(".sakura-lone"),
      shower: !!el.querySelector(".patrick-shower"),
      drop: el.closest("#home .sakura-bough") ? 24 : 0,
    };
  });
  for (const el of all(".kit-path,.kit-face,.kit-particles")) {
    Object.assign(el.style, {
      scale: "none",
      rotate: "none",
      transform: "none",
    });
  }
  const winds = all(".kit-wind").map((el) => {
    const surface = el.parentElement;
    if (surface.hasAttribute("data-blow"))
      throw Error("Unexpected reversed field");
    return {
      tracks: motion(el),
      kind: surface.dataset.motion,
      quiet: !!el.closest(".spring-quiet"),
      depth: number(el, "depth"),
      gust: number(el, "gust"),
      sway: number(el, "sway"),
      lean: number(el, "lean"),
      life: number(el, "life"),
      paths: [...el.children].map((p) => {
        const { zone, wide, tall, turn } = p.dataset;
        const faces = [...p.children].map((face) => {
          const rect = face.getBoundingClientRect();
          const node = group(read(face.firstElementChild, rect));
          node.pivot = [rect.width / 2, rect.height / 2];
          node.base = {
            angle: number(face, "tilt"),
            sy: surface.dataset.motion === "rise" ? -1 : 1,
          };
          return node;
        });
        const face = p.firstElementChild;
        return {
          zone,
          wide: +wide,
          tall: +tall,
          turn,
          x: number(p, "x"),
          y: number(p, "y"),
          vary: number(p, "vary"),
          size: number(p, "size"),
          face: number(p, "face"),
          opacity: number(face, "opacity"),
          rank: number(face, "rank"),
          tracks: motion(p).flat(),
          faces,
        };
      }),
    };
  });
  for (const el of all("section,div,span,svg")) {
    if (
      tiles.has(el) ||
      el.parentElement.closest(".kit-glow,.kit-lamp-still,.kit-lamp-heart,svg")
    )
      continue;
    el.style.display =
      el.dataset.duplicate ||
      el instanceof SVGSVGElement ||
      el.matches(".kit-glow,.kit-lamp-still,.kit-lamp-heart")
        ? "none"
        : "contents";
  }
  const frozen = document.createElement("style");
  frozen.textContent = "body.seasonal-layer *{animation:none!important}";
  document.head.append(frozen);
  // Temporary DOM sheets only. The largest paper cast reaches 52 CSS px
  // (both offsets plus three blur radii). Leave room for strokes as well.
  const clearance = 64;
  const sheets = [];
  for (const [el, t] of [...tiles].sort((a, b) => b[1].height - a[1].height)) {
    if (t.width > 960 || t.height > 960)
      throw Error(`Oversized ${t.width}x${t.height}`);
    let sheet = sheets.find(
      (s) =>
        s.density === t.density &&
        (s.rows.some((r) => r.x + t.width <= 960) ||
          s.height + clearance + t.height <= 960),
    );
    if (!sheet) {
      sheet = {
        id: `${prefix}-${sheets.length}`,
        density: t.density,
        width: 960,
        height: 0,
        rows: [],
      };
      sheets.push(sheet);
    }
    let row = sheet.rows.find((r) => r.x + t.width <= 960);
    if (!row) {
      row = { x: 0, y: sheet.height ? sheet.height + clearance : 0 };
      sheet.height = row.y + t.height;
      sheet.rows.push(row);
    }
    for (const leaf of t.leaves) {
      leaf.image = sheet.id;
      leaf.source = [row.x, row.y, t.width, t.height].map((n) => n * t.density);
    }
    el.dataset.sheet = sheet.id;
    Object.assign(el.style, {
      display: "none",
      position: "absolute",
      left: `${row.x + t.pad - t.left}px`,
      top: `${row.y + t.pad - t.top}px`,
      right: "auto",
      bottom: "auto",
      width: `${t.w}px`,
      height: `${t.h}px`,
      translate: "none",
      boxSizing: "border-box",
    });
    row.x += t.width + clearance;
  }
  return { pieces, winds, ornaments, sheets };
}
