export function prepare(boxes) {
  window.Stage.draw(boxes);
  const all = (sel) => [...document.querySelectorAll(sel)];
  for (const wing of all(".kit-ledge-wing")) wing.remove();
  for (const el of all(
    "#corner .kit-margin,#corner .kit-particles,#home .kit-particles,#home .kit-corner,#home [data-side=right]",
  ))
    el.remove();
  const rules = document.createElement("style");
  rules.textContent = `
    #panel .kit-particles{scale:none}
    #panel .kit-wind{display:block;--kit-push:1px;--kit-swing:1px}
    #panel .kit-path{display:block;width:10px;height:10px}
    .kit-margin .kit-spare .kit-piece {display:block;width:var(--kit-width);height:var(--kit-height);--kit-unit:1px}
    .kit-piece .pirate-lone,.pirate-low-lamp{display:block}
    .kit-ledge{zoom:1;scale:none}
  `;
  document.head.append(rules);
  const targets = [
    ...new Set(document.getAnimations().map((a) => a.effect.target)),
  ].filter((el) => !el.matches(".seasonal-scene"));
  return targets.map((el, i) => {
    el.dataset.motionIndex = i;
    return el.getAttribute("class");
  });
}

// Read after collect(null) has resolved the CSS keyframes, before any
// dimensions or palette ancestors change. Keep the DOM for rasterization.
export function inventory({ motions, boxes }) {
  const all = (sel) => [...document.querySelectorAll(sel)];
  const num = (el, key) => {
    const value = parseFloat(getComputedStyle(el).getPropertyValue(`--${key}`));
    if (!Number.isFinite(value)) throw Error(`${el.className} missing ${key}`);
    return value;
  };
  const used = new Set();
  function take(el) {
    const id = el.dataset.motionIndex;
    if (id === undefined) return [];
    if (used.has(id) || !motions[id])
      throw Error(`Unexpected motion ${el.className}`);
    used.add(id);
    return motions[id];
  }
  for (const el of all("[data-motion-index],.seasonal-scene"))
    el.style.animation = "none";
  const tiles = [];
  const shared = new Map();
  const group = (children, props = {}) => ({
    kind: "group",
    x: 0,
    y: 0,
    children,
    ...props,
  });
  function tile(el, rect) {
    const svg = el instanceof SVGSVGElement;
    const light = el.matches(".kit-glow,.kit-lamp-still,.kit-lamp-heart");
    const edge = el.matches(".kit-lamp-edge,.pirate-lit-edge");
    // Only soft washes and the distant field of radial snow dots need
    // one sample per CSS pixel. Keep cut paper and puppets at 3x.
    const diffuse = edge || light || el.matches(".wonderland-flurry:empty");
    // The animated aurora is a pair of translucent light gradients.
    const scale = diffuse ? 1 : el.closest(".wonderland-veil") ? 1.5 : 3;
    let x = 0,
      y = 0,
      w = rect.width,
      h = rect.height;
    let key;
    if (edge) {
      const radius = el.matches(".kit-lamp-edge") ? 400 : num(el, "reach");
      const background = getComputedStyle(el).backgroundImage;
      el.style.backgroundImage = background.replace(
        / at [^,]+,/,
        ` at ${radius}px ${radius}px,`,
      );
      key = el.style.backgroundImage;
      w = h = 2 * radius;
      rect = { width: w, height: h };
    }
    if (el.matches(".wonderland-flurry")) {
      key =
        getComputedStyle(el).getPropertyValue("--wonderland-flake") +
        el.outerHTML.replaceAll(/_r_[a-z0-9]+_/g, "id");
    }
    if (svg) {
      const box = el.getBBox(),
        m = el.getScreenCTM();
      const pad = el.hasAttribute("data-grain") ? 11 : 4;
      x = Math.floor(box.x * m.a + m.e - rect.left) - pad;
      y = Math.floor(box.y * m.d + m.f - rect.top) - pad;
      w = Math.ceil(box.width * m.a) + 2 * pad + 1;
      h = Math.ceil(box.height * m.d) + 2 * pad + 1;
      if (el.closest(".kit-mat")) {
        el.style.setProperty(
          "--kit-edge",
          getComputedStyle(el).getPropertyValue("--kit-edge"),
        );
        el.style.overflow = "hidden";
        x = y = 0;
        w = rect.width;
        h = rect.height;
      }
    }
    if (el.closest(".kit-face")) {
      const filter = getComputedStyle(el.closest(".kit-face")).filter;
      if (filter !== "none") {
        el.style.filter = filter;
        x -= 6;
        y -= 6;
        w += 12;
        h += 12;
      }
    }
    if (!(w > 0 && h > 0))
      throw Error(`Empty tile ${el.getAttribute("class")}`);

    // Even sheet coordinates keep the 1.5x crops on integer source pixels.
    const step = scale === 1.5 ? 2 : 1;
    const width = Math.ceil(w / step) * step,
      height = Math.ceil(h / step) * step;
    if (light) {
      // The same lamp can appear at several sizes. Keep colour, grain
      // strength and projected patterns distinct, even in one palette.
      const css = getComputedStyle(el);
      key = [
        el.className,
        css.getPropertyValue("--kit-level"),
        ...Array.from(
          el.querySelectorAll(".kit-beam"),
          (b) => getComputedStyle(b).backgroundImage,
        ),
        el.querySelector(".kit-lamp-pattern")?.outerHTML,
      ].join("|");
    }
    if (!key)
      key = [
        el.outerHTML.replaceAll(/_r_[a-z0-9]+_/g, "id"),
        width,
        height,
        x,
        y,
        getComputedStyle(el).getPropertyValue("--kit-edge"),
        el.closest("[data-seasonal-slot]")?.dataset.seasonalSlot,
      ].join("|");
    // Colour and shadow variables can differ between visually similar drawings.
    const share =
      light ||
      edge ||
      el.matches(".wonderland-flurry") ||
      (svg && (el.closest(".pirate-rig") || el.matches(".kit-stand")));
    let cell = share && shared.get(key);
    if (!cell) {
      cell = { source: [], width, height, rect };
      tiles.push({ el, cell, x, y, scale });
      if (share) shared.set(key, cell);
    } else if (rect.width > cell.rect.width) {
      const tile = tiles.find((t) => t.cell === cell);
      tile.el.dataset.duplicate = "";
      tile.el = el;
      Object.assign(cell, { width, height, rect });
    } else el.dataset.duplicate = "";
    return {
      kind: "image",
      x: edge ? -w / 2 : x,
      y: edge ? -h / 2 : y,
      width,
      height,
      source: cell.source,
    };
  }

  const pose = new Map();
  for (const el of all("span,div")) {
    if (el.closest(".kit-particles")) continue;
    const css = getComputedStyle(el),
      base = {};
    if (css.opacity !== "1") base.opacity = Number(css.opacity);
    if (css.rotate !== "none")
      base.angle = CSSNumericValue.parse(css.rotate).to("deg").value;
    if (css.scale !== "none") {
      const [sx, sy = sx] = css.scale.split(" ").map(Number);
      Object.assign(base, { sx, sy });
    }
    if (css.transform !== "none" && !el.matches(".tanabata-untied")) {
      const m = new DOMMatrix(css.transform);
      if (!m.is2D || m.b || m.c) throw Error(`Still transform ${el.className}`);
      Object.assign(base, { tx: m.e, ty: m.f, sx: m.a, sy: m.d });
    }
    if (Object.keys(base).length) pose.set(el, base);
    if (
      css.transform !== "none" ||
      css.scale !== "none" ||
      css.rotate !== "none"
    )
      Object.assign(el.style, {
        transform: "none",
        scale: "none",
        rotate: "none",
      });
  }
  const isLeaf = (el) =>
    el instanceof SVGSVGElement ||
    el.matches(
      ".kit-glow,.kit-lamp-still,.kit-lamp-heart,.kit-lamp-edge,.kit-run,.kit-thread,.pirate-lit-edge,.tanabata-halo",
    );
  function read(el, parent, side) {
    if (el.matches("svg.kit-stand") && !el.children.length) return [];
    if (
      side &&
      el.matches(
        ".kit-stand,.wonderland-low-light,.wonderland-wing-light,.kit-run",
      )
    ) {
      if (
        el.matches(".kit-run") ||
        (el.matches(".wonderland-low-light")
          ? "light"
          : el.matches(".kit-answer")
            ? "right"
            : "left") !== side
      )
        return [];
    }
    const css = getComputedStyle(el);
    if (css.display === "none") throw Error(`Hidden ${el.className}`);
    const rect =
      css.display === "contents" ? parent : el.getBoundingClientRect();
    const x = rect.left - parent.left,
      y = rect.top - parent.top;
    const tracks = take(el);
    const base = pose.get(el);
    const pivot = css.transformOrigin.split(" ").map(parseFloat);
    const props = { x, y };
    if (base) props.base = base;
    if (el.matches(".kit-piece,.kit-corner-piece")) props.response = "offset";
    if (el.matches(".kit-ledge")) props.response = "saturate";
    if (el.matches(".kit-glow,.kit-lamp-heart,.kit-lamp-still,.kit-lamp-edge"))
      props.response = "quadratic";
    if (el.matches(".pirate-lit-edge")) {
      props.response = "gentle";
      delete props.base;
    }
    if (el.matches(".pirate-low-lamp"))
      props.when = el.matches(".pirate-low-light")
        ? { maxWidth: 992, minHeight: 360 }
        : { maxWidth: 968 };
    if (el.matches(".kit-lamp-still")) props.outer = true;
    if (el.matches(".kit-lamp-edge,.pirate-lit-edge")) {
      props.edge = {
        x: num(el, "x"),
        y: num(el, "y"),
        scale: el.matches(".pirate-lit-edge"),
      };
      delete props.base?.sx;
      delete props.base?.sy;
      Object.assign(el.style, {
        mask: "none",
        borderRadius: "0",
        padding: "0",
      });
    }
    let children;
    if (isLeaf(el)) {
      el.style.opacity = "1";
      const sprite = tile(el, rect);
      children = [sprite];
    } else {
      children = [...el.children].flatMap((c) => read(c, rect, side));
      if (!children.length) return [];
    }
    if (el.matches(".tanabata-untied")) {
      children = [
        group(children, { base: { angle: -num(el, "tanabata-slope") } }),
      ];
      props.base = { sy: 10 };
    }
    if (tracks.length || props.base || props.outer) props.pivot = pivot;
    for (const sub of tracks.slice(1).reverse())
      children = [group(children, { pivot, ...sub })];
    if (tracks.length) Object.assign(props, tracks[0]);
    if (Object.keys(props).length === 2) {
      for (const child of children) {
        child.x += x;
        child.y += y;
      }
      return children;
    }
    // Cane and hanging rotate around exactly the point named by the
    // parent's transform origin. Translate all its angle keys by the rest
    // angle to remove one otherwise redundant group at each hinge.
    if (el.matches(".tanabata-leaning")) {
      const [child] = children;
      if (
        children.length !== 1 ||
        Math.abs(child.x - pivot[0]) > 0.02 ||
        Math.abs(child.y - pivot[1]) > 0.02
      )
        throw Error("Separated bamboo pivot");
      const angle = base.angle;
      const track = child.tracks.find((t) => t.fields.includes("angle"));
      const index = track.fields.indexOf("angle") + 2;
      for (const key of track.keys) key[index] += angle;
      child.base = { ...child.base, angle };
      child.x += x;
      child.y += y;
      return [child];
    }
    return [group(children, props)];
  }
  const pieces = all(".kit-piece").map((el) => {
    const margin = el.closest(".kit-margin"),
      rect = el.getBoundingClientRect();
    const rig = el.querySelector(".pirate-rig[data-low]");
    // CSS top is fixed even when the yard is scaled to a narrow margin.
    const offset = rig ? parseFloat(getComputedStyle(rig).top) : 0;
    if (rig) rig.style.top = "0";
    const [root] = read(el, rect);
    const variant =
      el.closest(".wonderland-small,.wonderland-middle,.valentines-narrow")
        ?.className ??
      (el.querySelector(".pirate-lone") ? "pirate-lone" : null);
    return {
      root,
      variant,
      offset,
      home: !!el.closest("#home"),
      side: margin.dataset.side,
      bottom: margin.dataset.anchor.startsWith("bottom"),
      width: rect.width,
      height: rect.height,
      least: num(margin, "kit-least"),
    };
  });
  const low = document.querySelector("#panel .pirate-low-light");
  const lowLight = low
    ? read(low, document.getElementById("panel").getBoundingClientRect())[0]
    : null;
  const corner = document.querySelector(".kit-corner-piece");
  const height = num(corner, "kit-height");
  const [cornerRoot] = read(corner, {
    left: 0,
    top:
      document.getElementById("corner").getBoundingClientRect().bottom - height,
  });
  const winds = all(".kit-wind").map((el) => {
    const surface = el.parentElement;
    const mirror = surface.hasAttribute("data-blow");
    return {
      mirror,
      twinkle: surface.dataset.motion === "twinkle",
      lean: num(el, "lean"),
      depth: num(el, "depth"),
      sway: num(el, "sway"),
      gust: num(el, "gust"),
      tracks: take(el).map((g) => g.tracks),
      paths: [...el.children].map((p) => {
        const { zone, wide, tall, turn } = p.dataset;
        const size = num(p, "size");
        p.style.transform = "none";
        const faces = [...p.children].map((face) => {
          Object.assign(face.style, {
            transform: "none",
            rotate: "none",
            scale: "none",
          });
          const art = face.firstElementChild;
          const sprite = tile(art, art.getBoundingClientRect());
          const center = size / 2;
          sprite.pivot = [center - sprite.x, center - sprite.y];
          sprite.base = { angle: num(face, "tilt"), sx: mirror ? -1 : 1 };
          return sprite;
        });
        return {
          zone,
          wide: +wide,
          tall: +tall,
          turn,
          size,
          faces,
          x: num(p, "x"),
          y: num(p, "y"),
          vary: num(p, "vary"),
          face: num(p, "face"),
          rank: num(p.firstElementChild, "rank"),
          opacity: num(p.firstElementChild, "opacity"),
          tracks: take(p).flatMap((g) => g.tracks),
        };
      }),
    };
  });
  const layers = [];
  let card;
  for (const box of boxes) {
    const { slot, name } = box;
    if (!slot) continue;
    const el = document.getElementById(name);
    const rect = el.getBoundingClientRect();
    if (slot === "toast-card") {
      function color(key) {
        const css = getComputedStyle(el.querySelector(".kit-tint"))
          .getPropertyValue(`--${key}`)
          .trim();
        const parts =
          /^oklch\(([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)$/.exec(
            css,
          );
        if (!parts) throw Error(`Unsupported card color ${css}`);
        const [, l, percent, c, h, a = "1"] = parts;
        return [
          Number(l) / (percent ? 100 : 1),
          Number(c),
          Number(h),
          Number(a),
        ];
      }
      card = { tint: color("tint"), line: color("line") };
      continue;
    }
    const run = el.querySelector(".kit-run");
    if (run) layers.push({ ...box, run: true, root: group(read(run, rect)) });
    const sides =
      el.querySelector(".kit-stand") && slot !== "scene"
        ? el.querySelector(".wonderland-low-light")
          ? ["left", "light", "right"]
          : ["left", "right"]
        : [null];
    for (const side of sides) {
      const children = read(el, rect, side);
      if (children.length)
        layers.push({
          ...box,
          side,
          root: children.length === 1 ? children[0] : group(children),
        });
    }
  }
  if (used.size !== motions.length)
    throw Error(
      "Unmapped " +
        all("[data-motion-index]")
          .filter((el) => !used.has(el.dataset.motionIndex))
          .map((el) => el.className),
    );
  window.tiles = tiles;
  window.plan = {
    pieces,
    lowLight,
    winds,
    corner: { height, root: cornerRoot },
    layers,
    card,
  };
}

// Pack descending heights into rows. Reduce the last sheet to its occupied
// bounds. CSS display:contents preserves inherited inks and SVG references.
export function packSheets(prefix) {
  const tiles = window.tiles;
  // Shine sheets reference gradients on their sibling. Give each copy
  // local definitions so it remains paintable on a different atlas.
  for (const shine of document.querySelectorAll(".wonderland-shine svg")) {
    const source = shine.parentElement.previousElementSibling;
    for (const gradient of source.querySelectorAll("linearGradient")) {
      const copy = gradient.cloneNode(true);
      copy.id = `${gradient.id}-shine`;
      for (const path of shine.querySelectorAll("path[fill]"))
        path.setAttribute(
          "fill",
          path.getAttribute("fill").replace(gradient.id, copy.id),
        );
      shine.prepend(copy);
    }
  }
  const leaves = new Set(tiles.map((t) => t.el));
  for (const el of document.querySelectorAll("main,section,div,span,svg")) {
    if (el.hasAttribute("data-duplicate")) {
      el.style.display = "none";
      continue;
    }
    if (
      leaves.has(el) ||
      el.parentElement.closest(
        ".kit-lamp-still,.kit-glow,.kit-lamp-heart,.wonderland-flurry",
      )
    )
      continue;
    if (el.closest("svg") && !(el instanceof SVGSVGElement)) continue;
    el.style.display = el instanceof SVGSVGElement ? "none" : "contents";
  }
  const rows = [],
    sheets = [];
  const sources = new Map();
  for (const { el, cell, x, y, scale } of tiles.sort(
    (a, b) => b.cell.height - a.cell.height,
  )) {
    const { width, height, source, rect } = cell;
    if (width > 960 || height > 960)
      throw Error(`Oversize ${el.getAttribute("class")} ${width}x${height}`);
    let row = rows.find(
      (r) => r.sheet.scale === scale && r.used + width <= 960,
    );
    if (!row) {
      let sheet = sheets.find(
        (s) => s.scale === scale && s.height + height <= 960,
      );
      if (!sheet) {
        sheet = {
          scale,
          width: 0,
          height: 0,
          id: `${prefix}-${sheets.length}`,
        };
        sheets.push(sheet);
      }
      row = { sheet, y: sheet.height, used: 0 };
      rows.push(row);
      sheet.height += height;
    }
    const { sheet, used } = row;
    source.push(used * scale, row.y * scale, width * scale, height * scale);
    sources.set(source, sheet.id);
    row.used += width;
    sheet.width = Math.max(sheet.width, row.used);
    el.dataset.sheet = sheet.id;
    Object.assign(el.style, {
      display: "none",
      position: "absolute",
      left: `${used - x}px`,
      top: `${row.y - y}px`,
      right: "auto",
      bottom: "auto",
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      translate: "none",
      transform: "none",
      scale: "none",
      rotate: "none",
      boxSizing: "border-box",
    });
    if (x || y || cell.width < rect.width || cell.height < rect.height)
      el.style.clipPath =
        "inset(" +
        [y, rect.width - x - cell.width, rect.height - y - cell.height, x]
          .map((v) => `${v}px`)
          .join(" ") +
        ")";
  }
  function link(value) {
    if (!value || typeof value !== "object") return;
    if (value.kind === "image") {
      value.image = sources.get(value.source);
      if (!value.image) throw Error("Unlinked atlas tile");
    } else for (const child of Object.values(value)) link(child);
  }
  link(window.plan);
  return sheets;
}
