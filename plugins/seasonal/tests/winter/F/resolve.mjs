// Test-only consumer. Resolve the serialized wire at one snapshot before
// feeding the ordinary player. No dependency on the measured compiler.
export function resolve(slots, frame) {
  const {
    width,
    height,
    scheme,
    view,
    windowWidth = width,
    sidebarWidth = 212,
    queue = false,
  } = frame;
  const insetLeft = view === "home" ? Math.min(width, sidebarWidth) : 0;
  const inputs = {
    width,
    height,
    viewportWidth: windowWidth,
    viewportHeight: height,
    insetLeft,
    availableWidth: width - insetLeft,
    availableHeight: height,
    clear: view === "home" && !queue,
    scheme,
    view: view === "strip" ? "chat" : view,
  };
  function matches(test = {}) {
    return Object.entries(test).every(([key, value]) => {
      const [prefix, name] = [key.slice(0, 3), key.slice(3)];
      if (prefix !== "min" && prefix !== "max") return inputs[key] === value;
      const actual = inputs[name[0].toLowerCase() + name.slice(1)];
      return prefix === "min" ? actual >= value : actual < value;
    });
  }
  const target =
    view === "strip"
      ? "shell-corner"
      : view === "chat"
        ? "chat-background"
        : "shell-background";
  const layers = [];
  for (const layer of slots.find((s) => s.slot === target).layers) {
    if (
      !matches(layer.when) ||
      (view === "strip" && height <= layer.height + 12)
    )
      continue;
    const values = [];
    for (const {
      range: [lo, hi],
      terms,
      bias = 0,
      when,
    } of layer.layout ?? []) {
      let sum = bias;
      for (const [source, factor] of terms)
        sum +=
          factor *
          (typeof source === "number" ? values[source] : inputs[source]);
      if (!Number.isFinite(sum)) throw Error("Invalid layout input");
      values.push(matches(when) ? Math.max(lo, Math.min(hi, sum)) : 0);
    }
    function node({ when, bind = {}, ...n }) {
      if (
        !matches(when) ||
        (bind.above && !(values[bind.above[0]] > bind.above[1]))
      )
        return null;
      if (n.children) {
        n.children = n.children.map(node).filter(Boolean);
        if (!n.children.length) return null;
      }
      if (n.base) n.base = { ...n.base };
      for (const [key, index] of Object.entries(bind)) {
        if (key === "above") continue;
        const v = values[index];
        if (key === "x" || key === "y") n[key] = v;
        else if (key === "pivotX" || key === "pivotY") {
          n.pivot = [...(n.pivot ?? [0, 0])];
          n.pivot[Number(key === "pivotY")] = v;
        } else if (key === "sx" || key === "sy") {
          n.base ??= {};
          n.base[key] = v;
        } else {
          // All winter translations stay in range; a constant gain commutes
          // with interpolation. Include base values for the still.
          const field = key.slice(0, 2);
          if (n.base?.[field] !== undefined) n.base[field] *= v;
          if (n.tracks)
            n.tracks = n.tracks.map((t) => {
              const at = t.fields.indexOf(field);
              if (at < 0) return t;
              return {
                ...t,
                keys: t.keys.map((k) => {
                  const copy = [...k];
                  copy[at + 2] *= v;
                  return copy;
                }),
              };
            });
        }
      }
      return n;
    }
    const root = node(layer.root);
    if (root) {
      const { layout, ...output } = layer;
      layers.push({ ...output, root });
    }
  }
  return [{ slot: target, layers }];
}
