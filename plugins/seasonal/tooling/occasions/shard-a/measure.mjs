// The authoring page keeps SVG paint servers and palette variables in scope.
// Measure CSS geometry at rest before moving any artwork to the atlas.
export function prepare({ boxes, mode }) {
  const all = (q) => [...document.querySelectorAll(q)];
  const css = document.createElement("style");
  document.head.append(css);
  let card;
  if (mode === "art") {
    all(
      "#home .kit-particles,#home .kit-corner,#strip .kit-margin,#strip .kit-particles,.earth-land-mound",
    ).forEach((e) => {
      e.remove();
    });
    css.textContent = `
    #chat .kit-wind {display:block;--kit-push:1px;--kit-swing:1px}
    #chat .kit-path {display:block;width:10px;height:10px}
    #home .fools-ceiling[data-low],#chat .fools-ceiling,.earth-tree-shell,.kit-piece,#home .easter-nest .kit-piece,#home .easter-far .kit-piece {translate:none}
    .earth-hillside-meets {display:flex}
    .earth-hillside {position:absolute;bottom:0;left:0}
    .earth-corner .kit-corner-piece {width:430px;height:164px}
    .kit-lamp-edge {mask:none;scale:none;width:800px;height:400px;padding:0}
    #chat .kit-margin .kit-lamp-edge {--from-side:400px;--from-end:0px}
  `;
    const tint = getComputedStyle(document.querySelector(".kit-tint"));
    function color(prop) {
      const value = tint.getPropertyValue(prop).trim();
      const m =
        /^oklch\(([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)$/.exec(
          value,
        );
      if (!m) throw Error(value);
      return [+m[1] / (m[2] ? 100 : 1), +m[3], +m[4], Number(m[5] ?? 1)];
    }
    card = { tint: color("--tint"), line: color("--line") };
    for (const { id, side, slot } of boxes) {
      const el = document.getElementById(id);
      if (slot === "toast-card") {
        el.remove();
        continue;
      }
      if (side)
        for (const stand of el.querySelectorAll(
          ".kit-stand,.cosmos-dayspring,.fools-little,.easter-lamplight",
        )) {
          if (
            stand.matches(".kit-answer,.cosmos-dayspring,.fools-little") !==
              (side === "right") ||
            getComputedStyle(stand).display === "none"
          )
            stand.remove();
        }
      if (slot === "avatar") {
        const mat = el.querySelector(".kit-mat > svg");
        mat.style.setProperty(
          "--kit-edge",
          getComputedStyle(mat).getPropertyValue("--kit-edge"),
        );
        mat.style.overflow = "hidden";
      }
    }
  } else {
    css.textContent = ".kit-ledge{zoom:1;scale:none}";
  }
  const targets = [
    ...new Set(
      document
        .getAnimations()
        .filter((a) => a.animationName !== "seasonal-scene")
        .map((a) => a.effect.target),
    ),
  ];
  targets.forEach((el, i) => {
    el.dataset.motion = i;
  });
  return { names: targets.map((el) => el.getAttribute("class")), card };
}

export function measure({ boxes, mode, motions, scenes }) {
  const all = (q) => [...document.querySelectorAll(q)];
  const css = (e) => getComputedStyle(e);
  const number = (e, k) => {
    const v = parseFloat(css(e).getPropertyValue(`--${k}`));
    if (!Number.isFinite(v)) throw Error(`Missing ${k} on ${e.className}`);
    return v;
  };
  for (const e of all("[data-motion],.seasonal-scene"))
    e.style.animation = "none";
  if (document.getAnimations().length) throw Error("Unbound motion");
  const used = new Set();
  function motion(e) {
    const id = e.dataset.motion;
    if (id === undefined) return [];
    if (used.has(id)) throw Error("Duplicate target");
    used.add(id);
    return motions[id];
  }
  const tiles = [];
  const leaves = [];
  const shared = new Map();
  const pieces = [],
    winds = [],
    drawings = {};
  const leafSelector =
    "svg,.kit-dot,.kit-glow,.kit-lamp-still,.kit-lamp-heart,.kit-lamp-edge,.kit-thread,.fools-thread,.fools-spot,.kit-run";
  const group = (children, extra = {}) => ({
    kind: "group",
    x: 0,
    y: 0,
    children,
    ...extra,
  });
  function tile(e, r) {
    let x = 0,
      y = 0,
      w = r.width,
      h = r.height;
    const edge = e.matches(".kit-lamp-edge");
    const lamp = e.matches(".kit-lamp-still,.kit-lamp-heart");
    const diffuse = edge || lamp || e.matches(".kit-glow,.fools-spot");
    const pad = diffuse
      ? 0
      : e.hasAttribute("data-grain")
        ? 15
        : e.matches(".fools-whale,.fools-beam")
          ? 11
          : 5;
    if (e instanceof SVGSVGElement && !e.closest(".kit-mat")) {
      const b = e.getBBox(),
        m = e.getScreenCTM();
      x = Math.floor(b.x * m.a + m.e - r.left);
      y = Math.floor(b.y * m.d + m.f - r.top);
      w = Math.ceil(b.width * m.a) + 1;
      h = Math.ceil(b.height * m.d) + 1;
    }
    // Exclude parts of the globe/shore that are permanently behind a panel edge.
    if (
      e.matches(".kit-piece > svg") &&
      e.closest(".kit-margin[data-anchor=bottom-corner]")
    ) {
      const dx = Math.max(0, -x);
      x += dx;
      w -= dx;
      h = Math.min(h, r.height - y);
    }
    if (e.matches(".earth-ground > svg")) {
      const lo = e.closest(".earth-hillside") ? -12 : 0;
      const hi = e.closest(".earth-hillside") ? r.width + 4 : r.width + 12;
      const start = Math.max(lo, x);
      w = Math.min(hi, x + w) - start;
      x = start;
    }
    if (edge)
      h =
        Math.ceil(
          Math.max(
            number(e, "x"),
            number(e.closest(".kit-margin"), "kit-height") - number(e, "y"),
          ),
        ) + 6;
    const width = Math.ceil(w) + 2 * pad,
      height = Math.ceil(h) + 2 * pad;
    const sprite = {
      kind: "image",
      image: tiles.length,
      x: x - pad,
      y: y - pad,
      width,
      height,
    };
    // A repeated margin cutting can have different React paint-server ids.
    // Reuse the original raster, keeping the local pivot and the box offset.

    const sharedPiece =
      e.closest(".kit-margin") &&
      !edge &&
      (!lamp || !e.closest(".easter-nest"));
    const key =
      e.matches(".earth-tree svg.kit-paper") &&
      e.closest(".kit-hanging") &&
      w > 300
        ? `leaves-${w}-${h}`
        : sharedPiece
          ? JSON.stringify([
              w,
              h,
              e.getAttribute("class"),
              e.innerHTML.replaceAll(/_r_[a-z0-9]+_/g, "_local_"),
              css(e).filter,
              css(e).getPropertyValue("--color"),
              e instanceof SVGSVGElement ? e.getScreenCTM().a : 1,
            ])
          : null;
    if (key && shared.has(key)) {
      sprite.image = shared.get(key);
      e.dataset.shared = "true";
    } else {
      if (key) shared.set(key, sprite.image);
      if (e.closest(".kit-margin"))
        e.style.setProperty(
          "--kit-unit",
          e.closest(".fools-wall") ? "0.88px" : "1px",
        );
      tiles.push({
        width,
        height,
        name: e.getAttribute("class"),
        density: diffuse ? 1 : 3,
      });
      leaves.push({ e, r, x: x - pad, y: y - pad });
    }
    return sprite;
  }
  function read(e, parent, piece) {
    const s = css(e);
    if (s.display === "none" || e.matches("svg.kit-stand:empty")) return null;
    if (e instanceof SVGSVGElement && !e.getBBox().width && !e.getBBox().height)
      return null;
    const tracks = motion(e);
    const base = {};
    if (s.opacity !== "1") base.opacity = Number(s.opacity);
    if (s.rotate !== "none")
      base.angle = CSSNumericValue.parse(s.rotate).to("deg").value;
    if (s.scale !== "none") {
      const [sx, sy = sx] = s.scale.split(" ").map(Number);
      Object.assign(base, { sx, sy });
    }
    if (s.transform !== "none") {
      const m = new DOMMatrix(s.transform);
      if (e.matches(".earth-blade"))
        Object.assign(base, { tiltX: -36, turnY: -24, innerX: 62 });
      else if (m.is2D && !m.b && !m.c)
        Object.assign(base, { tx: m.e, ty: m.f, sx: m.a, sy: m.d });
      else if (e.matches(".cosmos-hop,.cosmos-pass,.cosmos-ball"))
        base.angle = e.matches(".cosmos-ball") ? -15 : 15;
      else
        throw Error(`Unknown still ${e.getAttribute("class")} ${s.transform}`);
    }
    Object.assign(e.style, {
      scale: "none",
      rotate: "none",
      transform: "none",
    });
    if (
      tracks.some((t) => t.tracks?.some((track) => track.fields.includes("tx")))
    )
      e.style.translate = "none";
    const rect = e.getBoundingClientRect();
    const x = rect.left - parent.left,
      y = rect.top - parent.top;
    const pivot = s.transformOrigin.split(" ").map(parseFloat);
    if (e.matches(".kit-lamp-edge")) {
      piece.edge = tile(e, rect);
      return null;
    }
    const leaf = e.matches(leafSelector);
    let children;
    if (leaf) {
      e.style.opacity = "1";
      children = [tile(e, rect)];
    } else {
      if (e.matches(".kit-lamp")) {
        piece.center = [rect.left - piece.left, rect.top - piece.top];
      }
      children = [...e.children]
        .map((child) => read(child, rect, piece))
        .filter(Boolean);
      if (!children.length) return null;
    }
    const opts = {};
    if (e.matches(".kit-piece,.kit-corner-piece")) opts.response = "offset";
    if (e.matches(".kit-ledge")) opts.response = "saturate";
    if (
      e.matches(".easter-lamplight") &&
      e.closest('[data-seasonal-slot="composer"]')
    )
      opts.when = { maxPanelWidth: 1210 };
    if (e.matches(".kit-lamp-heart,.kit-lamp-still,.kit-glow"))
      opts.response = "quadratic";
    if (e.matches(".cosmos-station > .kit-firelight")) opts.station = true;
    if (e.matches(".earth-hillside-meets"))
      opts.when = { minViewportWidth: 2340 };
    if (e.matches(".earth-hillside-ends"))
      opts.when = { maxViewportWidth: 2340 };

    for (const inner of tracks.slice(1).reverse())
      children = [group(children, { pivot, ...inner })];
    const outer = tracks[0] ?? {};
    Object.assign(base, outer.base);
    if (Object.keys(base).length) opts.base = base;
    if (outer.tracks) opts.tracks = outer.tracks;
    if (opts.base || tracks.length) opts.pivot = pivot;
    const special = e.matches(".kit-lamp-still") && e.closest("#home");
    if (special) {
      opts.outer = true;
      opts.pivot = pivot;
    }
    if (children.length === 1 && !Object.keys(opts).length) {
      const child = children[0];
      child.x += x;
      child.y += y;
      return child;
    }
    return group(children, { x, y, ...opts });
  }
  const art = mode === "art";
  if (art) {
    for (const e of all(".kit-piece,.kit-corner-piece")) {
      const r = e.getBoundingClientRect();
      const margin = e.closest(".kit-margin");
      const piece = {
        left: r.left,
        top: r.top,
        width: r.width,
        height: r.height,
        view: e.closest("section").id,
        side: margin?.dataset.side,
        anchor: margin?.dataset.anchor,
        least: margin ? number(margin, "kit-least") : 1,
      };
      if (e.querySelector(".cosmos-station")) {
        const awake = [...document.styleSheets]
          .flatMap((sheet) => [...sheet.cssRules])
          .find((rule) => rule.name === "cosmos-awake");
        piece.awake = [...awake.cssRules].map((rule) => [
          parseFloat(rule.keyText) / 100,
          Number(rule.style.opacity),
        ]);
      }
      piece.root = read(e, r, piece);
      if (!piece.root) throw Error("Missing piece");
      pieces.push(piece);
    }
    for (const e of all(".kit-path,.kit-face,.kit-particles")) {
      Object.assign(e.style, {
        scale: "none",
        rotate: "none",
        transform: "none",
        translate: "none",
      });
    }
    for (const e of all(".kit-wind")) {
      const surface = e.parentElement;
      const paths = [...e.children].map((p) => {
        const { zone, wide, tall, turn } = p.dataset;
        const f = p.firstElementChild;
        const faces = [...p.children].map((face) => {
          const art = face.firstElementChild;
          if (css(face).filter !== "none") art.style.filter = css(face).filter;
          return read(art, face.getBoundingClientRect());
        });
        return {
          zone,
          wide: +wide,
          tall: +tall,
          turn,
          faces,
          x: number(p, "x"),
          y: number(p, "y"),
          size: number(p, "size"),
          vary: number(p, "vary"),
          tilt: number(f, "tilt"),
          face: number(p, "face"),
          opacity: number(f, "opacity"),
          rank: number(f, "rank"),
          tracks: motion(p).flatMap((m) => m.tracks),
        };
      });
      winds.push({
        paths,
        tracks: motion(e).map((m) => m.tracks),
        depth: number(e, "depth"),
        gust: number(e, "gust"),
        sway: number(e, "sway"),
        lean: number(e, "lean"),
        mirror: !!surface.dataset.blow,
        motion: surface.dataset.motion,
      });
    }
  }
  for (const { id } of art
    ? boxes.filter((b) => b.slot !== "toast-card")
    : scenes) {
    const e = document.getElementById(id);
    drawings[id] = read(e, e.getBoundingClientRect());
    if (!drawings[id]) throw Error(`Empty ${id}`);
  }
  if (used.size !== motions.length)
    throw Error(
      `Unused motions ${all("[data-motion]")
        .filter((e) => !used.has(e.dataset.motion))
        .map((e) => e.className)
        .join(",")}`,
    );
  const keep = new Set(leaves.map((l) => l.e));
  for (const e of all("div,section,span")) {
    if (
      keep.has(e) ||
      e.closest(".kit-lamp-still,.kit-lamp-heart,.kit-glow,svg")
    )
      continue;
    Object.assign(e.style, {
      display: "contents",
      opacity: "1",
      filter: "none",
      mask: "none",
      clipPath: "none",
      translate: "none",
    });
  }
  for (const e of all("svg"))
    if (!keep.has(e) && !e.closest(".kit-lamp-still,.kit-lamp-heart"))
      e.style.display = "none";
  for (const e of all("[data-shared]")) e.style.display = "none";
  window.placeTiles = (placements) => {
    for (const { e } of leaves) e.style.display = "none";
    for (const { index, u, v } of placements) {
      const { e, r, x, y } = leaves[index];
      Object.assign(e.style, {
        display: "block",
        position: "absolute",
        left: `${u - x}px`,
        top: `${v - y}px`,
        width: `${r.width}px`,
        height: `${r.height}px`,
        insetInlineEnd: "auto",
        bottom: "auto",
        translate: "none",
        boxSizing: "border-box",
        clipPath: `inset(${[y, r.width - x - tiles[index].width, r.height - y - tiles[index].height, x].map((t) => `${t}px`).join(" ")})`,
      });
    }
  };
  return { drawings, pieces, winds, tiles };
}
