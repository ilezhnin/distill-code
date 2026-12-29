// Executed only in the isolated authoring page. Keep the score's actual keys,
// including discontinuities, instead of sampling it at the preview frame rate.
export function collect(ids) {
  // Only the original three-drawing probe preserves the unsplit 184-point
  // cycle for byte-for-byte regression checks. New exports pass their ids.
  const probe = ids === undefined;
  if (probe) ids = ["sleigh", "rim", "corner"];
  const curves = ["linear", "hold", "jump"];
  const indexes = new Map();
  function intern(values) {
    const key = JSON.stringify(values);
    if (!indexes.has(key)) indexes.set(key, curves.push(values) - 1);
    return indexes.get(key);
  }
  function curve(text) {
    if (text === "linear") return 0;
    if (text === "steps(1)") return 1;
    if (text === "steps(1, start)") return 2;
    const cubic = text.match(/^cubic-bezier\((.+)\)$/);
    const stops = text.match(/^linear\((.+)\)$/);
    let values;
    if (text === "steps(60)") values = { steps: 60 };
    else if (text === "ease") values = [0.25, 0.1, 0.25, 1];
    else if (text === "ease-in-out") values = [0.42, 0, 0.58, 1];
    else if (cubic) values = cubic[1].split(",").map(Number);
    else if (stops) {
      values = stops[1].split(", ").map((stop) => {
        const [y, x] = stop.split(" ");
        return [Number(x.slice(0, -1)) / 100, Number(y)];
      });
    } else throw Error(`Unknown easing ${text}`);
    return intern(values);
  }

  // CSS linear() can start and end at the same nonzero progress. At an
  // exact key the wire player uses the key itself, skipping its easing.
  // Split closed loops at the farthest authored stop and change the basis
  // of each half. Every original knot survives, including the seam.
  function resolveLoop(keys) {
    if (probe || keys.length !== 2) return keys;
    const [a, b] = keys;
    const points = curves[a[1]];
    if (!Array.isArray(points[0]) || points[0][1] !== points.at(-1)[1])
      return keys;
    const start = points[0][1];
    let peak = 0;
    for (let i = 1; i < points.length; i++)
      if (Math.abs(points[i][1] - start) > Math.abs(points[peak][1] - start))
        peak = i;
    const at = (y) => a.slice(2).map((v, i) => v + (b[i + 2] - v) * y);
    const end = [1, b[1], ...at(start)];
    if (!peak) return [[0, 0, ...at(start)], end];
    function segment(first, last) {
      const [x0, y0] = points[first];
      const [x1, y1] = points[last];
      const curve = points
        .slice(first, last + 1)
        .map(([x, y]) => [(x - x0) / (x1 - x0), (y - y0) / (y1 - y0)]);
      return [x0, intern(curve), ...at(y0)];
    }
    return [segment(0, peak), segment(peak, points.length - 1), end];
  }

  const length = (v, size) =>
    v.endsWith("%")
      ? (parseFloat(v) * parseFloat(size)) / 100
      : CSSNumericValue.parse(v).to("px").value;
  const isTransform = (name) => /^(rotate|scale|translate|skew)/.test(name);
  // Keep the transform list in order, including repeated axes. Projecting
  // between rotations would lose the blade's depth before the last rotation.
  function transform(value, style) {
    const ops = [];
    for (const part of value.split(/(?<=\)) /)) {
      const match = /^(\w+)\(([^()]+)\)$/.exec(part);
      if (!match) throw Error(`Unknown transformation ${part}`);
      const [, op, args] = match;
      const [a, b] = args.split(", ");
      switch (op) {
        case "rotate":
        case "rotateX":
        case "rotateY":
        case "skewX":
          ops.push([op, CSSNumericValue.parse(a).to("deg").value]);
          break;
        case "translate":
          ops.push(["translateX", length(a, style.width)]);
          ops.push(["translateY", b ? length(b, style.height) : 0]);
          break;
        case "translateX":
          ops.push([op, length(a, style.width)]);
          break;
        case "translateY":
          ops.push([op, length(a, style.height)]);
          break;
        case "scale":
          ops.push(["scaleX", Number(a)], ["scaleY", Number(b ?? a)]);
          break;
        case "scaleX":
        case "scaleY":
          ops.push([op, Number(a)]);
          break;
        default:
          throw Error(`Unknown transformation ${part}`);
      }
    }
    return ops;
  }

  function properties({ offset, computedOffset, easing, composite, ...props }) {
    return props;
  }
  function channels(key, style, identity) {
    const out = {};
    let ops = [];
    for (const [name, value] of Object.entries(properties(key))) {
      switch (name) {
        case "opacity":
          out.opacity = Number(value);
          break;
        case "rotate":
          out.turn =
            value === "none" ? 0 : CSSNumericValue.parse(value).to("deg").value;
          break;
        case "translate": {
          const [x, y, z] = value === "none" ? ["0px"] : value.split(" ");
          if (z !== undefined) throw Error("Unsupported 3D translation");
          out.x = length(x, style.width);
          out.y = y ? length(y, style.height) : 0;
          break;
        }
        case "scale": {
          const [x, y = x, z] =
            value === "none" ? [1] : value.split(" ").map(Number);
          if (z !== undefined) throw Error("Unsupported 3D scale");
          out.sx = x;
          out.sy = y;
          break;
        }
        case "transform":
          ops = value === "none" ? identity : transform(value, style);
          break;
        default:
          throw Error(`Unknown motion property ${name}`);
      }
    }
    return Object.entries(out).concat(ops);
  }

  // CSS interpolates each property over its own offsets. Inserting an
  // intermediate key from another property would restart the outgoing ease.
  // Share one track only where the original schedules are identical.
  function schedules(frames, target, style) {
    const names = new Set(frames.flatMap((k) => Object.keys(properties(k))));
    if (!names.size) throw Error("Empty motion");
    const individual = ["rotate", "translate", "scale"].some((p) =>
      names.has(p),
    );
    const groups = Map.groupBy(names, (name) =>
      individual && name === "transform"
        ? "list"
        : frames.map((k) => Number(Object.hasOwn(k, name))).join(""),
    );
    return Array.from(groups.values(), (group) => {
      const keys = frames
        .filter((k) => Object.hasOwn(k, group[0]))
        .map((k) => {
          const key = { computedOffset: k.computedOffset, easing: k.easing };
          for (const name of group) key[name] = k[name];
          return key;
        });
      // WAAPI can omit either endpoint. The effect has been cancelled so
      // these are underlying values, independent of the current playhead.
      function underlying(computedOffset) {
        const key = { computedOffset, easing: "linear" };
        for (const name of group)
          key[name] =
            name === "transform"
              ? target.computedStyleMap().get(name).toString()
              : style[name];
        return key;
      }
      if (keys[0].computedOffset > 0) keys.unshift(underlying(0));
      if (keys.at(-1).computedOffset < 1) keys.push(underlying(1));
      return keys;
    });
  }

  function keyTrack(keys, style) {
    const example = keys.find((k) => k.transform && k.transform !== "none");
    const identity = example
      ? transform(example.transform, style).map(([op]) => [
          op,
          op.startsWith("scale") ? 1 : 0,
        ])
      : [];
    const values = keys.map((key) => channels(key, style, identity));
    const fields = values[0].map(([name]) => name);
    if (
      !fields.length ||
      values.some(
        (v, i) =>
          (i && keys[i].computedOffset <= keys[i - 1].computedOffset) ||
          v.length !== fields.length ||
          v.some(
            ([name, value], j) => fields[j] !== name || !Number.isFinite(value),
          ),
      )
    )
      throw Error("Inconsistent motion channels or offsets");
    return {
      fields,
      keys: resolveLoop(
        keys.map((key, i) => [
          key.computedOffset,
          curve(key.easing),
          ...values[i].map(([, value]) => value),
        ]),
      ),
    };
  }

  const motions = new Map();
  const scenes = new Map();
  for (const animation of document.getAnimations()) {
    const { target } = animation.effect;
    try {
      const {
        duration,
        delay,
        iterations,
        direction,
        fill,
        easing,
        iterationStart,
        endDelay,
      } = animation.effect.getTiming();
      if (
        !(duration > 0) ||
        ![1, Infinity].includes(iterations) ||
        iterationStart ||
        endDelay ||
        easing !== "linear" ||
        animation.playbackRate !== 1 ||
        animation.effect.composite !== "replace" ||
        !["normal", "reverse", "alternate", "alternate-reverse"].includes(
          direction,
        )
      )
        throw Error("Unsupported animation timing");
      const frames = animation.effect.getKeyframes();
      if (frames.some((k) => !["auto", "replace"].includes(k.composite)))
        throw Error("Unsupported key composition");
      // The host owns the scene envelope. Only strip the identified wrapper,
      // never opacity keys from puppets, lights or other authored groups.
      if (
        animation.animationName === "seasonal-scene" &&
        target.matches(".seasonal-scene")
      ) {
        if (
          scenes.has(target) ||
          direction !== "normal" ||
          delay ||
          iterations !== 1 ||
          fill !== "both" ||
          frames.length !== 5 ||
          frames.some(
            (k, i) =>
              k.computedOffset !== [0, 0.04, 0.95, 0.99, 1][i] ||
              k.easing !== "ease-in-out" ||
              Number(k.opacity) !== [0, 1, 1, 0, 0][i] ||
              channels(k).length !== 1,
          )
        )
          throw Error("Unexpected scene envelope");
        scenes.set(target, duration);
        animation.cancel();
        continue;
      }
      animation.cancel();
      const style = getComputedStyle(target);
      const tracks = motions.get(target) ?? [];
      for (const schedule of schedules(frames, target, style)) {
        const { fields, keys } = keyTrack(schedule, style);
        if (
          fields.some(isTransform) &&
          tracks.some((t) => t.fields.some(isTransform))
        )
          throw Error("Overlapping transforms");
        if (fields.some((name) => tracks.some((t) => t.fields.includes(name))))
          throw Error("Overlapping motion channels");
        tracks.push({
          fields,
          duration,
          delay,
          direction,
          fill,
          loop: iterations === Infinity,
          keys,
        });
      }
      motions.set(target, tracks);
    } catch (error) {
      throw Error(
        `${target.id || target.className} / ${animation.animationName || "keyframes"}: ${error.message}`,
      );
    }
  }
  // CSS applies individual properties before the transform list. The wind
  // can have two simultaneous translations with different periods. Give
  // the list a child at the same pivot when the channels would collide.
  function layers(el, tracks, rest) {
    const result = [{ tracks, rest }];
    const list = tracks?.find((t) => t.fields.some(isTransform));
    // The thread stretches up to 20. Factor out a fixed scale at the
    // same pivot, cancelling it in the still. Keep the original easing.
    const scale = tracks?.find((t) => t.fields.includes("sy"));
    if (scale) {
      const factor = {};
      for (const field of ["sx", "sy"]) {
        const i = scale.fields.indexOf(field) + 2;
        const peak = Math.max(...scale.keys.map((k) => Math.abs(k[i])));
        if (peak <= 10) continue;
        if (peak > 64 || list || rest?.matrix)
          throw Error(
            `${el.id || el.className}: unsupported scale composition`,
          );
        factor[field] = Math.ceil(peak / 10);
        for (const key of scale.keys) key[i] /= factor[field];
        result[0].rest = { ...result[0].rest, [field]: 1 / factor[field] };
      }
      if (Object.keys(factor).length) result.push({ rest: factor });
    }
    if (!list) return result;
    const ops = list.fields.filter(isTransform).join(",");
    const has = (f) =>
      Object.hasOwn(rest ?? {}, f) || tracks.some((t) => t.fields.includes(f));
    if (
      (ops !== "translateY" && (has("turn") || has("sx"))) ||
      (ops.startsWith("translateX") && has("x"))
    ) {
      result[0].tracks = tracks.filter((t) => t !== list);
      if (!result[0].tracks.length) delete result[0].tracks;
      result.push({ tracks: [list] });
    }
    // A wing scales along a rotated axis. Keep the final rotation on the
    // right of the scale and out of the unanimated still.
    if (ops === "rotate,scaleX,rotate") {
      list.fields.pop();
      const keys = list.keys.map((key) => [key[0], key[1], key.pop()]);
      result.push({ tracks: [{ ...list, fields: ["turn"], keys }] });
    }
    return result;
  }

  // Inventory tests inspect each target's outer-to-inner track ranges.
  if (ids === null) {
    const tracks = [];
    const groups = [...motions].map(([el, motion]) =>
      layers(el, motion).map(({ tracks: group = [], rest }) => {
        tracks.push(...group);
        return { count: group.length, rest };
      }),
    );
    return { curves, tracks, groups };
  }

  // Measure layout at rest. Keep the kit's compensating zoom and scale here,
  // so all pins, including fractional shin offsets, share the ledge's units.
  for (const el of [...motions.keys(), ...scenes.keys()])
    el.style.animation = "none";
  const fixed = new Map();
  const stills = new Map();
  for (const el of document.querySelectorAll("div,span")) {
    if (el.matches(".kit-ledge")) continue;
    const style = getComputedStyle(el);
    const fields = motions.get(el)?.flatMap((track) => track.fields) ?? [];
    const rest = {};
    // The unanimated smoke is a finished drawing, not the first animation
    // key. Read its underlying CSS after cancelling the loop.
    if (el.matches(".kit-puff")) {
      const m = new DOMMatrix(style.transform);
      if (
        !m.is2D ||
        m.b ||
        m.c ||
        style.rotate !== "none" ||
        style.scale !== "none"
      )
        throw Error("Unsupported still transform on .kit-puff");
      stills.set(el, {
        tx: m.e,
        ty: m.f,
        sx: m.a,
        sy: m.d,
        opacity: Number(style.opacity),
      });
    } else if (fields.includes("opacity")) {
      stills.set(el, { opacity: Number(style.opacity) });
    }
    if (style.rotate !== "none" && !fields.includes("turn"))
      rest.turn = CSSNumericValue.parse(style.rotate).to("deg").value;
    if (style.scale !== "none" && !fields.includes("sx")) {
      const [x, y = x] = style.scale.split(" ").map(Number);
      rest.sx = x;
      rest.sy = y;
    }
    if (
      style.transform !== "none" &&
      !fields.some(isTransform) &&
      !el.matches(".kit-puff")
    ) {
      const { a, b, c, d, e, f } = new DOMMatrix(style.transform);
      rest.matrix = [a, b, c, d, e, f];
    }
    if (Object.keys(rest).length) fixed.set(el, rest);
    Object.assign(el.style, {
      transform: "none",
      rotate: "none",
      scale: "none",
    });
    if (fields.includes("x")) el.style.translate = "none";
  }
  const pieces = [];
  function read(el, parent) {
    const rect = el.getBoundingClientRect();
    const x = rect.left - parent.left;
    const y = rect.top - parent.top;
    if (el instanceof SVGSVGElement) {
      if (motions.has(el) || el.getAnimations({ subtree: true }).length)
        throw Error("Moving drawing must be split at its pins");
      const box = el.getBBox();
      const matrix = el.getScreenCTM();
      const pad = el.hasAttribute("data-grain") ? 16 : 5;
      const left = Math.floor(box.x * matrix.a + matrix.e - rect.left) - pad;
      const top = Math.floor(box.y * matrix.d + matrix.f - rect.top) - pad;
      const w = Math.ceil(box.width * matrix.a) + 2 * pad + 1;
      const h = Math.ceil(box.height * matrix.d) + 2 * pad + 1;
      const sprite = { x: x + left, y: y + top, w, h };
      pieces.push({ el, left, top, sprite });
      return sprite;
    }
    const tracks = motions.get(el);
    const rest = fixed.get(el);
    const response = el.matches(".kit-ledge")
      ? "puppet"
      : el.matches(".kit-corner-piece")
        ? "paper"
        : undefined;
    const faces = el.matches(".kit-path[data-faces]") || undefined;
    motions.delete(el);
    const children = [...el.children].map((child) => read(child, rect));
    if (faces && children.length !== 2) throw Error("Expected two faces");
    if (!tracks && !rest && !response && !faces && children.length === 1) {
      const child = children[0];
      child.x += x;
      child.y += y;
      return child;
    }
    const origin =
      tracks || rest
        ? getComputedStyle(el).transformOrigin.split(" ").map(parseFloat)
        : undefined;
    const [outer, ...inner] = layers(el, tracks, rest);
    return {
      x,
      y,
      ...outer,
      still: stills.get(el),
      origin,
      response,
      faces,
      children: inner.reduceRight(
        (content, group) => [
          { x: 0, y: 0, ...group, origin, children: content },
        ],
        children,
      ),
    };
  }
  const drawings = {};
  for (const id of ids) {
    const el = document.getElementById(id);
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) throw Error(`Empty stage ${id}`);
    const sceneDuration = scenes.get(el);
    if (el.matches(".seasonal-scene") && !sceneDuration)
      throw Error("Missing scene envelope");
    drawings[id] = {
      w: rect.width,
      h: rect.height,
      sceneDuration,
      root: read(el, rect),
    };
    scenes.delete(el);
  }
  if (motions.size || scenes.size) throw Error("Unbound animation");

  // Repack the actual SVG leaves in one transparent screenshot. Keep their
  // ancestors for inherited palette variables, gradients and shadow ink.
  for (const el of document.querySelectorAll("div,span")) {
    Object.assign(el.style, { display: "contents", zoom: "1", scale: "none" });
  }
  let u = 0,
    v = 0,
    row = 0;
  const width = 512;
  for (const { el, left, top, sprite } of pieces.sort(
    (a, b) => b.sprite.h - a.sprite.h,
  )) {
    if (sprite.w > width) throw Error("Paper exceeds atlas width");
    if (u + sprite.w > width) {
      u = 0;
      v += row;
      row = 0;
    }
    Object.assign(el.style, {
      position: "absolute",
      left: `${u - left}px`,
      top: `${v - top}px`,
      bottom: "auto",
      right: "auto",
    });
    Object.assign(sprite, { u, v });
    u += sprite.w;
    row = Math.max(row, sprite.h);
  }
  return { size: { width, height: v + row }, drawings, curves };
}
