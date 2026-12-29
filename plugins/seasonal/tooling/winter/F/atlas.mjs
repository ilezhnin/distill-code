// Runs only inside the offline studio. Each wind and fall gets a unit box
// so paper.collect can resolve percentages without baking one panel size.
export function prepare() {
  document
    .querySelectorAll(
      "#home .kit-corner,#home .kit-particles,#home [data-side=right],#strip .kit-particles,#strip .kit-margin",
    )
    .forEach((el) => {
      el.remove();
    });
  const style = document.createElement("style");
  style.textContent = `
    #chat .kit-wind { display:block; --kit-push:1px; --kit-swing:1px }
    #chat .kit-path { display:block; width:10px; height:10px }
    .kit-piece { --kit-unit:1px }
  `;
  document.head.append(style);
  const targets = [
    ...new Set(document.getAnimations().map((a) => a.effect.target)),
  ];
  targets.forEach((el, i) => {
    el.dataset.motionIndex = i;
  });
  return targets.map((el) => el.className);
}

// Atlas leaves include CSS-painted lamps, masked gradients, dots and threads.
// Preserve their palette ancestors (and SVG fragment references) in place.
// Give the corner 3x paper, the larger set pieces 2x and diffuse lights 1x.
export function arrange({ motions, paper, lights, corner }) {
  const all = (selector) => [...document.querySelectorAll(selector)];
  const css = (el) => getComputedStyle(el);
  const number = (el, key) => {
    const v = parseFloat(css(el).getPropertyValue(`--${key}`));
    if (!Number.isFinite(v)) throw Error(`${el.className} missing ${key}`);
    return v;
  };
  const used = new Set();
  function motion(el) {
    const id = el.dataset.motionIndex;
    if (id === undefined) return [];
    if (!motions[id] || used.has(id))
      throw Error(`Unexpected motion on ${el.className}`);
    used.add(id);
    return motions[id];
  }
  for (const el of all("[data-motion-index]")) el.style.animation = "none";
  if (document.getAnimations().length) throw Error("Unbound animation");
  const leaves = new Map();
  const sheets = { [paper]: [], [lights]: [], [corner]: [] };
  const lamp = new Map();
  function tile(el, x, y, image = paper) {
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height)
      throw Error(`Empty tile ${el.getAttribute("class")}`);
    const pad = image === lights ? 1 : el.hasAttribute("data-grain") ? 16 : 6;
    const width = Math.ceil(rect.width) + 2 * pad,
      height = Math.ceil(rect.height) + 2 * pad;
    const leaf = {
      kind: "image",
      image,
      x: x - pad,
      y: y - pad,
      width,
      height,
      source: [],
    };
    if (el.matches(".kit-lamp-still,.kit-lamp-heart")) {
      const previous = lamp.get(el.className);
      if (previous) {
        if (previous.width !== width || previous.height !== height)
          throw Error("Lamp size changed");
        el.style.display = "none";
        leaf.source = previous.source;
        return leaf;
      }
      lamp.set(el.className, leaf);
    }
    leaves.set(el, { width: rect.width, height: rect.height, pad, leaf });
    sheets[image].push(el);
    return leaf;
  }

  function read(el, parent) {
    const style = css(el);
    if (style.display === "none")
      throw Error(`Hidden winter art: ${el.className}`);
    const base = {};
    const light = el.matches(
      ".kit-glow,.kit-lamp-heart,.kit-lamp-still,.kit-lamp-edge",
    );
    if (style.opacity !== "1") base.opacity = Number(style.opacity);
    if (el.matches(".kit-puff")) {
      const m = new DOMMatrix(style.transform);
      if (!m.is2D || m.b || m.c) throw Error("Unsupported smoke transform");
      Object.assign(base, { tx: m.e, ty: m.f, sx: m.a, sy: m.d });
      el.style.transform = "none";
    }
    if (style.scale !== "none") {
      const [sx, sy = sx] = style.scale.split(" ").map(Number);
      Object.assign(base, { sx, sy });
      el.style.scale = "none";
    }
    if (style.rotate !== "none" || style.transform !== "none")
      throw Error(`Unexpected still: ${el.getAttribute("class")}`);
    const rect = el.getBoundingClientRect();
    const x = rect.left - parent.left,
      y = rect.top - parent.top;
    const tracks = motion(el);
    const node = { kind: "group", x, y };
    if (el.matches(".kit-piece,.kit-corner-piece")) node.response = "offset";
    if (tracks.length) node.tracks = tracks[0];
    if (Object.keys(base).length) node.base = base;
    if (el instanceof SVGSVGElement || el.matches(".kit-thread") || light) {
      el.style.opacity = "1";
      const sprite = tile(
        el,
        x,
        y,
        light ? lights : el.closest(".kit-corner-piece") ? corner : paper,
      );
      if (light) sprite.response = "quadratic";
      if (node.base) sprite.base = node.base;
      if (tracks.length > 1) throw Error("Unsupported leaf motion");
      if (node.tracks) sprite.tracks = node.tracks;
      return [sprite];
    }
    if (
      !el.matches(
        ".kit-piece,.kit-corner-piece,.kit-smoke,.kit-puff,.kit-firelight,.kit-lamp,.kit-hanging,.kit-hung,.kit-pivot,.christmas-burst-heart,.christmas-burst-rim",
      )
    )
      throw Error(`Unsupported group ${el.className}`);
    let children = [...el.children].flatMap((c) => {
      // Home has no panel border. Only this authored variant hides the edge.
      if (c.matches("#home[data-seasonal-shell=home] .kit-lamp-edge")) {
        if (css(c).display !== "none") throw Error("Unexpected Home lamp edge");
        return [];
      }
      return read(c, rect);
    });
    // Individual rotate and transform:rotate are independent on each thread.
    for (const nested of tracks.slice(1).reverse())
      children = [{ kind: "group", x: 0, y: 0, tracks: nested, children }];
    if (!node.response && !node.base && !node.tracks) {
      for (const child of children) {
        child.x += x;
        child.y += y;
      }
      return children;
    }
    return [{ ...node, children }];
  }
  const pieces = all(".kit-piece,.kit-corner-piece").map((el) => {
    const corner = el.matches(".kit-corner-piece");
    const container = el.closest(".kit-margin");
    const slot = corner
      ? "shell-corner"
      : el.closest("section").id.replace("home", "shell") +
        "-" +
        container.dataset.side;
    const rect = el.getBoundingClientRect();
    const lamp = el.querySelector(":scope > .kit-lamp");
    let center;
    if (lamp) {
      const edge = el.querySelector(":scope > .kit-lamp-edge");
      if (
        !edge ||
        container.dataset.anchor !== "top-corner" ||
        container.dataset.side !== "left"
      )
        throw Error(`Unsupported lamp in ${slot}`);
      center = [number(lamp, "x"), number(lamp, "y")];
      if (slot === "chat-left") {
        // Capture the whole radial wash. The one-pixel mask belongs in
        // panel space: neither it nor the 400px falloff scales with paper.
        if (
          css(edge).maskImage === "none" ||
          css(edge).padding !== "1px 0px 0px 1px"
        )
          throw Error("Unexpected chat lamp mask");
        edge.style.mask = "none";
      }
    }
    const [root] = read(el, rect);
    // Keep the unmasked gradient out of the paper drawing.
    const edge =
      center && slot === "chat-left" ? root.children.shift() : undefined;
    return {
      slot,
      root,
      center,
      edge,
      width: rect.width,
      height: rect.height,
      least: corner ? 1 : number(container, "kit-least"),
    };
  });

  // The kit tiles grain in panel pixels, independently of lamp scale.
  // Filter it before baking into a scalable disc so full-strength grain
  // cannot turn into sharp vertical steps in the pale outer falloff.
  const strength = number(document.querySelector(".kit-lamp"), "strength");
  const dark = document.documentElement.dataset.theme === "dark";
  // Soften the 3x paper relief before the corner shrinks to sidebar size.
  for (const flood of all(".kit-corner-piece .kit-paper-even"))
    flood.style.floodOpacity = dark ? "0.78" : "0.95";
  for (const disc of all(".kit-lamp-still,.kit-lamp-heart")) {
    const grain = disc.querySelector(".kit-grain");
    if (strength < 0.5) {
      // At low energy the two masks alias after 8-bit premultiplication.
      // Integrate the light grain to its neutral mean before resampling.
      disc.style.filter = "blur(1.5px)";
      if (!dark)
        grain.style.background =
          "radial-gradient(closest-side,rgb(128 128 128 / 0.14) 40%,transparent 70%)";
    } else if (strength === 1 && !dark) {
      grain.style.filter = "blur(1px)";
    }
  }
  if (dark && strength < 0.5) {
    // Grain in light.css cancels the lamp level. Retain the low-frequency
    // component lost when the two faint discs are quantized separately.
    // It shares the outer disc's fit, never its quadratic attenuation.
    const mask = document.createElement("span");
    mask.style.cssText =
      "position:absolute;width:96px;height:96px;background:radial-gradient(closest-side,white 40%,#fff8 70%,transparent 85%)";
    document.body.append(mask);
    const leaf = tile(mask, 0, 0, lights);
    for (const piece of pieces.filter((p) => p.center)) {
      const { x, y, width, height } = piece.root.children[0];
      piece.grain = {
        ...leaf,
        x,
        y,
        width,
        height,
        base: { opacity: 2.5 / 255 },
      };
    }
  }

  // Measure each cutting in its own unrotated box. The per-face tilt and
  // the path's resting Y rotation are restored separately on the wire.
  for (const el of all(".kit-path,.kit-face")) {
    el.style.rotate = "none";
    el.style.transform = "none";
  }
  const winds = all(".kit-wind").map((el) => {
    const surface = el.parentElement;
    if (surface.dataset.motion !== "fall" || surface.hasAttribute("data-blow"))
      throw Error("Expected rightward snowfall");
    return {
      tracks: motion(el),
      depth: number(el, "depth"),
      gust: number(el, "gust"),
      sway: number(el, "sway"),
      quiet: !!el.closest(".christmas-quiet"),
      paths: [...el.children].map((p) => {
        const { zone, wide, tall, turn } = p.dataset;
        if (
          !["left", "right", "column"].includes(zone) ||
          !["rock", "flutter", undefined].includes(turn)
        )
          throw Error(`Unexpected path ${zone}/${turn}`);
        const faces = [...p.children].map((face) => {
          const art = face.firstElementChild;
          if (!(art instanceof SVGSVGElement) && !art.matches(".kit-dot"))
            throw Error("Unexpected particle art");
          const sprite = tile(art, 0, 0);
          const center = number(p, "size") / 2;
          sprite.pivot = [center - sprite.x, center - sprite.y];
          sprite.base = { angle: number(face, "tilt") };
          return sprite;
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
  if (used.size !== motions.length) throw Error("Unmapped motion target");
  for (const el of all("section,span")) {
    if (
      leaves.has(el) ||
      el.closest(".kit-glow,.kit-lamp-still,.kit-lamp-heart")
    )
      continue;
    el.style.display = "contents";
  }
  // Pack in height order. Keep a pixel of free space around every texture.
  const result = {};
  for (const [name, items] of Object.entries(sheets)) {
    const density = name === corner ? 3 : name === paper ? 2 : 1;
    let v = 0;
    const width = density === 3 ? 512 : density === 2 ? 950 : 1400;
    const rows = [];
    items.sort((a, b) => leaves.get(b).leaf.height - leaves.get(a).leaf.height);
    for (const el of items) {
      const { leaf, pad, width: w, height } = leaves.get(el);
      if (leaf.width > width) throw Error("Oversized tile");
      let row = rows.find((r) => r.u + leaf.width <= width);
      if (!row) {
        row = { u: 0, v };
        rows.push(row);
        v += leaf.height;
      }
      const { u, v: h } = row;
      leaf.source.push(
        ...[u, h, leaf.width, leaf.height].map((value) => value * density),
      );
      row.u += leaf.width;
      el.dataset.sheet = name;
      Object.assign(el.style, {
        position: "absolute",
        top: `${h + pad}px`,
        left: `${u + pad}px`,
        right: "auto",
        bottom: "auto",
        width: `${w}px`,
        height: `${height}px`,
        translate: "none",
        transform: "none",
        scale: "none",
        rotate: "none",
        boxSizing: "border-box",
      });
    }
    result[name] = { width, height: v, density };
  }
  return { winds, pieces, sheets: result };
}

export async function showSheet(name) {
  for (const el of document.querySelectorAll("[data-sheet]"))
    el.style.display = el.dataset.sheet === name ? "block" : "none";
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
  if (document.getAnimations().length) throw Error("Moving tile");
}
