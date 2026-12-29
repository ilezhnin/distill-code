import assert from "node:assert/strict";
import { condition, layout } from "./particles/layout.mjs";

const group = (children, attrs = {}) => ({
  kind: "group",
  x: 0,
  y: 0,
  children,
  ...attrs,
});
const round = (n) => Number(n.toFixed(6));

function particle(p, g) {
  const { push, swing } = g;
  const {
    size,
    y,
    rank,
    turn,
    faces,
    tracks: [fall, spin],
  } = p;
  assert.deepEqual(fall.fields, ["tx", "ty"]);
  assert(
    p.tracks.length === (turn ? 2 : 1) &&
      faces.length === (turn === "flutter" ? 2 : 1),
    "Unexpected particle motion",
  );
  const over = size * 1.25 + push * 0.5 + swing + 8;
  const origin = size / 2;
  const pivot = [
    origin,
    round(origin - (turn ? swing * (1.4 + p.vary * 1.2) : 0)),
  ];
  // The independent turn belongs on the parent of the permanent tilt.
  // The reverse cutting already contains the CSS double mirror.
  const children = faces.map((sprite, i) => {
    const face = {
      ...sprite,
      x: origin - sprite.pivot[0],
      y: origin - sprite.pivot[1],
    };
    if (faces.length === 1) return face;
    return group([face], {
      face: i ? "back" : "front",
      pivot,
      tracks: [spin],
      base: { turnY: p.face },
    });
  });
  const appear = [(rank - 0.5) / 0.7, (rank - 0.5 + 1 / 60) / 0.7];
  const fixed = { opacity: p.opacity };
  const [ux, tx, relative, absolute] = g.path(p);
  const coords = (a, b) => [
    round(ux + a * relative),
    round(tx + a * absolute),
    b,
    round(b * (2 * over - size) - over),
  ];
  const fields = ["ux", "tx", "uy", "ty"];
  const travel = {
    ...fall,
    fields,
    keys: fall.keys.map(([offset, curve, a, b]) => [
      offset,
      curve,
      ...coords(a / 100, b / 100),
    ]),
  };
  const rest = coords(0.8 * y, y);
  fields.forEach((field, i) => {
    fixed[field] = rest[i];
  });
  return group(children, {
    base: fixed,
    appear,
    response: "quadratic",
    pivot,
    tracks: spin && faces.length === 1 ? [travel, spin] : [travel],
  });
}

function moving(wind, paths, g) {
  const children = paths.map((p) => particle(p, g));
  if (g.strip) return group(children); // The chat sidebar has no wind.
  assert(wind.tracks.length === 2, "Expected gust and sway");
  return wind.tracks.reduceRight((body, tracks, i) => {
    assert(
      tracks.length === 1 && tracks[0].fields.join() === "tx,ty",
      "Unexpected wind",
    );
    const amplitude = i ? g.swing : g.push;
    return group([body], {
      tracks: [
        {
          ...tracks[0],
          keys: tracks[0].keys.map(([t, c, x, y]) => [
            t,
            c,
            round(x * amplitude),
            round(y * amplitude),
          ]),
        },
      ],
    });
  }, group(children));
}

function layer(view, when, children) {
  const strip = view === "strip";
  return {
    when,
    width: 1,
    height: strip ? 27 : 1,
    fit: "fixed",
    anchor: strip ? [0, 1] : [0, 0],
    root: group(children, strip ? { base: { uy: -1, ty: 27 } } : {}),
  };
}

// Compile one measured kit container into ordinary, composable layers.
// The caller must resolve again if width, height or Home sidebar changes.
// Independent oracle for the responsive wire tables.
export function fieldAt(winds, view, scheme, box) {
  const { width, height, sidebarWidth } = box;
  assert(["chat", "home", "page", "strip"].includes(view));
  assert(["dark", "light"].includes(scheme));
  assert(
    Number.isFinite(width) &&
      width > 0 &&
      Number.isFinite(height) &&
      height > 0,
  );
  if (view === "home")
    assert(Number.isFinite(sidebarWidth) && sidebarWidth >= 0);
  const children = [];
  for (const wind of winds) {
    const paths = wind.paths.filter((p) => {
      const c = condition(wind, p, view);
      return (
        c &&
        height >= c.minHeight &&
        width >= (c.minWidth ?? 0) &&
        width < (c.maxWidth ?? Infinity)
      );
    });
    if (paths.length)
      children.push(moving(wind, paths, layout(wind, view, box)));
  }
  if (!children.length) return [];
  const when = { scheme };
  if (view !== "chat") when.view = view === "strip" ? "chat" : view;
  return [layer(view, when, children)];
}
