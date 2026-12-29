import assert from "node:assert/strict";
import { responsive } from "./responsive.mjs";

const masks = {
  "shell-corner": { rightPx: 22, belowWidth: 370, mode: "fixed" },
  "sidebar-rim": { rightPx: 32, belowWidth: 380, mode: "shrink" },
};

// Inspect the authored layers, including mutually exclusive size variants.
// An outgoing curve on the final key never contributes to interpolation.
function palette(pack, scheme, longIndexes) {
  const images = new Set();
  const curves = new Set();
  const fades = [];
  const lighting = new Set();
  const costs = {};
  let nodes = 0;
  function visit(node, slot, border) {
    nodes++;
    for (const { keys } of node.tracks ?? [])
      for (let i = 0; i < keys.length - 1; i++) curves.add(keys[i][1]);
    if (node.kind === "image") {
      images.add(node.image);
      if (node.image.endsWith("-lit")) lighting.add(border ?? slot);
      return;
    }
    // The panel's two illuminated hairlines have separate one-pixel clips.
    if (slot === "chat-background" && node.clip) {
      if (node.clip[2] === 1) border = "left";
      if (node.clip[3] === 1) border = "top";
    }
    for (const child of node.children) visit(child, slot, border);
  }
  for (const { slot, id, layers } of [...pack.slots, ...pack.scenes]) {
    if (slot === "toast-card") continue;
    const start = nodes;
    for (const { when, root, edgeFade, anchor, fit } of layers) {
      if (when.scheme && when.scheme !== scheme) continue;
      if (edgeFade) {
        fades.push({ slot: slot ?? id, ...edgeFade });
        if (Object.hasOwn(masks, slot)) {
          assert.deepEqual({ mode: "fixed", ...edgeFade }, masks[slot]);
          assert.deepEqual(anchor, [0, 1]);
          assert.equal(fit, "fixed");
          assert.deepEqual(
            when,
            slot === "shell-corner" ? { scheme, view: "chat" } : { scheme },
          );
        }
      }
      const target = slot === "shell-background" ? when.view : slot;
      visit(root, target);
    }
    assert(nodes > start, `Missing ${scheme} layer in ${slot ?? id}`);
    costs[slot ?? id] = nodes - start;
  }
  for (const slot of Object.keys(masks))
    assert(
      fades.some((f) => f.slot === slot),
      `Missing ${scheme} ${slot} mask`,
    );
  for (const target of ["home", "chat-background", "left", "top"])
    assert(lighting.has(target), `Missing ${scheme} lighting on ${target}`);
  for (const index of longIndexes)
    assert(curves.has(index), `Unused ${scheme} long curve ${index}`);
  const pixels = pack.images.reduce(
    (sum, i) => sum + (images.has(i.id) ? i.width * i.height : 0),
    0,
  );
  const bounds = {
    nodes,
    pixels,
    rgbaBytes: pixels * 4,
    extraAvatarNodes: costs.avatar,
    extraToastNodes: costs["toast-rim"] + costs["toast-emblem"],
  };
  return { bounds, fades, lighting: [...lighting] };
}

export function inspect(pack, measured, stats) {
  const longIndexes = pack.curves.flatMap((c, i) =>
    Array.isArray(c[0]) && c.length > 256 ? [i] : [],
  );
  const longCurves = longIndexes.map((i) => pack.curves[i].length);
  assert(longCurves.includes(265) && longCurves.includes(451));
  // The four former side slots now travel with their background layers.
  assert.deepEqual(pack.slots.map(({ slot }) => slot).sort(), [
    "avatar",
    "chat-background",
    "chat-hang",
    "chat-rim",
    "composer",
    "shell-background",
    "shell-corner",
    "sidebar-rim",
    "toast-card",
    "toast-emblem",
    "toast-rim",
  ]);
  for (const item of [...pack.slots, ...pack.scenes]) {
    if (item.slot === "toast-card") continue;
    assert.deepEqual(
      new Set(item.layers.map((layer) => layer.when.scheme)),
      new Set(["dark", "light"]),
    );
  }
  assert.equal(pack.scenes.length, 3);
  const dark = palette(pack, "dark", longIndexes);
  const light = palette(pack, "light", longIndexes);
  dark.layout = responsive(pack, "dark");
  light.layout = responsive(pack, "light");
  assert.equal(dark.layout.rows + light.layout.rows, stats.layoutRows);
  assert.equal(dark.layout.terms + light.layout.terms, stats.layoutTerms);
  assert.deepEqual(dark.layout.fields, light.layout.fields);
  assert.deepEqual(dark.layout.margins, light.layout.margins);
  const expected = {
    ...stats,
    packId: pack.id,
    curves: pack.curves.length,
    maxPoints: Math.max(...longCurves),
    rgbaBytes: stats.pixels * 4,
    scenes: pack.scenes.map((s) => s.id),
    upperBounds: { dark: dark.bounds, light: light.bounds },
  };
  for (const [key, value] of Object.entries(expected))
    assert.deepEqual(value, measured[key], `${pack.id} measurement: ${key}`);
  return {
    longCurves,
    edgeFades: [...pack.slots, ...pack.scenes].reduce(
      (n, item) => n + (item.layers?.filter((l) => l.edgeFade).length ?? 0),
      0,
    ),
    dark,
    light,
    images: pack.images.map((i) => i.id),
  };
}
