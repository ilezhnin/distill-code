import assert from "node:assert/strict";
import { tallHome } from "../../winter/F/geometry.mjs";
import { field } from "./field.mjs";

const expanded = { ...tallHome, clear: true };
const positive = [0, 16384];
const coord = [-8192, 8192];
const unit = [0, 1];

function table() {
  const layout = [];
  const rows = new Map();
  // Equal rows from different paths (depth, wind or cutting size) share
  // a cell. Append dependencies before use, without changing paint order.
  function row(terms, range = positive, bias = 0, when) {
    const data = { range, terms };
    if (bias) data.bias = bias;
    if (when) data.when = when;
    const key = JSON.stringify(data);
    if (!rows.has(key)) {
      assert(terms.length <= 4 && layout.length < 512, "Layout budget");
      rows.set(key, layout.push(data) - 1);
    }
    return rows.get(key);
  }
  return { layout, row };
}

function pieceScale(row, piece, home) {
  const { width, height, side } = piece;
  const column = row([["width", 1]], [0, home ? 664 : 860]);
  const left = side === "left";
  const free = row(
    [
      ["availableWidth", 0.5],
      [column, -0.5],
    ],
    left ? coord : positive,
  );
  let space = free;
  let high = "availableHeight";
  if (home) {
    const cap = row([[column, 0.5]], [0, 122], -210, expanded);
    const over = row([["width", -0.45]], [0, 720], 720, expanded);
    const excess = row([
      [over, 1],
      [cap, -1],
    ]);
    space = row([
      [free, 1],
      [over, 1],
      [excess, -1],
    ]);
    const reserve = row([["height", 0.5]], positive, 190, expanded);
    high = row([
      ["availableHeight", 1],
      [reserve, -1],
    ]);
  }
  const gap = row([[space, 0.065]], [24, 40]);
  const across = row(
    [
      [space, 1 / width],
      [gap, -1 / width],
    ],
    unit,
  );
  const down = row([[high, 1 / height]], unit);
  const excess = row(
    [
      [down, 1],
      [across, -1],
    ],
    unit,
  );
  const scale = row(
    [
      [down, 1],
      [excess, -1],
    ],
    unit,
  );
  const strip = row([
    [space, 1],
    [gap, -1],
  ]);
  return { scale, strip };
}

const group = (children, props = {}) => ({
  kind: "group",
  x: 0,
  y: 0,
  children,
  ...props,
});

// Keep the radial falloff and both disjoint hairlines in panel pixels.
// Flip the coordinate frame for bottom and right corners.
function border(row, p, s) {
  const {
    wash: { sprite, x, y },
    width,
    height,
  } = p;
  const right = p.side === "right",
    bottom = p.anchor.startsWith("bottom");
  const base = {
    sx: right ? -1 : 1,
    sy: bottom ? -1 : 1,
    ux: +right,
    uy: +bottom,
  };
  const light = {
    ...sprite,
    x: 0,
    y: 0,
    bind: {
      x: row([[s, right ? width - x : x]], coord),
      y: row([[s, bottom ? height - y : y]], coord),
    },
  };
  return group(
    [
      [0, 0, 1100, 1],
      [0, 1, 1, 1099],
    ].map((clip) => group([light], { clip })),
    { base },
  );
}

// A dandelion rises in viewport units, even while the maypole shrinks.
// Separate the scaled pin and sprite from its vertical path.
function seed(row, node, s, strip, p) {
  const { lift, x, y, tracks, children } = node;
  const size = row([[s, 1]], [0.45, 1]);
  const bind = {
    x: row([[s, x]], coord),
    y: row([[s, y + lift.height - p.height]], coord),
    txGain: s,
    tyGain: row([["viewportHeight", 1 / lift.viewport]], [0, 6]),
  };
  if (lift.extra) {
    const missing = row([[strip, -1]], positive, p.width * p.least + 200);
    bind.above = [row([[missing, -1]], [-8192, 0]), -Number.MIN_VALUE];
  }
  return group(
    [
      group(
        children.map((c) => ({ ...c, y: c.y - lift.height })),
        { bind: { sx: size, sy: size } },
      ),
    ],
    { bind, tracks, base: { uy: 1 } },
  );
}

function piece(row, p, home) {
  const { scale: s, strip } = pieceScale(row, p, home);
  const right = p.side === "right",
    bottom = p.anchor.startsWith("bottom");
  const bind = { sx: s, sy: s };
  const base = { ux: +right, uy: +bottom };
  if (right) {
    const terms = [[s, -p.width]];
    if (p.shower)
      terms.push([row([[strip, 1]], [0, 367], -68 - p.width * p.least), -1]);
    bind.x = row(terms, coord);
  }
  if (bottom) bind.y = row([[s, -p.height]], coord);
  if (p.lone)
    bind.x = row(
      [
        [strip, 0.5],
        [s, -p.width / 2],
      ],
      coord,
    );
  const parts = [],
    seeds = [];
  for (const { outer, ...node } of p.root.children) {
    if (node.lift) {
      seeds.push(seed(row, node, s, strip, p));
      continue;
    }
    if (outer && home) {
      const scale = row([[row([], [-0.22, 0], -0.22, expanded), 1]], unit, 1);
      node.bind = { sx: scale, sy: scale };
    }
    parts.push(node);
  }
  const children = [];
  if (p.wash) children.push(border(row, p, s));
  children.push(group(parts, { bind, base }), ...seeds);
  const result = group(children, {
    response: "offset",
    bind: { above: [s, p.least] },
    y: p.drop,
  });
  if (home && !right) {
    result.bind.x = row([["insetLeft", 1]], [0, 8192]);
    result.clip = [0, -p.drop, 8192, 8192];
  }
  if (p.lone) result.when = { maxWidth: 1210 };
  if (p.small) {
    const excess = row([[strip, 1]], positive, -71 - p.width * p.least);
    return group([result], {
      bind: { above: [row([[excess, -1]], [-8192, 0]), -Number.MIN_VALUE] },
    });
  }
  return result;
}
function background(data, view) {
  const { scheme, pieces, winds } = data;
  const strip = view === "strip";
  const home = view === "home";
  const when =
    view === "chat" ? { scheme } : { scheme, view: strip ? "chat" : view };
  const layer = { width: 1, height: 1, fit: "fixed", anchor: [0, 0], when };
  const layers = [];
  const paper = table();
  const art = pieces
    .filter((p) => p.view === view && !strip)
    .map((p) => piece(paper.row, p, home));
  function addArt() {
    if (strip) {
      const corner = pieces.find((p) => p.view === "strip");
      layers.push({
        ...layer,
        width: corner.width,
        height: corner.height,
        anchor: [0, 1],
        root: corner.root,
      });
    }
    if (art.length)
      layers.push({ ...layer, layout: paper.layout, root: group(art) });
  }
  function particles(winds) {
    const { layout, row } = table();
    const root = field(row, winds, view);
    if (!root.children.length) return;
    const entry = { ...layer, layout, root, when: { ...when, minHeight: 40 } };
    if (strip) {
      entry.height = 27;
      entry.anchor = [0, 1];
      root.base = { uy: -1, ty: 27 };
    }
    layers.push(entry);
  }
  // Match Atmosphere's DOM order. Rain goes behind the Irish corner,
  // seeds in front of the maypole, and petals behind the standing stones.
  const foreground = strip
    ? data.id !== "saint-patrick"
    : data.id === "sakura" || data.id === "spring-festival";
  if (foreground) addArt();
  particles(winds.filter((w) => w.kind !== "hover"));
  if (!foreground) addArt();
  particles(winds.filter((w) => w.kind === "hover"));
  return layers;
}

export function slots(data) {
  const { scheme, card, ornaments } = data;
  const entries = new Map([
    [
      "shell-background",
      [...background(data, "home"), ...background(data, "page")],
    ],
    ["chat-background", background(data, "chat")],
    ["shell-corner", background(data, "strip")],
  ]);
  for (const { slot, side, width, height, when, root } of ornaments) {
    const square = slot === "avatar" || slot === "toast-emblem";
    const layer = {
      width,
      height,
      when: { scheme, ...when },
      fit: square ? "contain" : side === "run" ? "stretch" : "fixed",
      anchor: square
        ? [0.5, 0.5]
        : [side === "right" || side === "sky" ? 1 : 0, 1],
      root,
    };
    if (slot === "sidebar-rim" && side === "left")
      layer.edgeFade = { rightPx: 32, belowWidth: 380, mode: "shrink" };
    if (!entries.has(slot)) entries.set(slot, []);
    entries.get(slot).push(layer);
  }
  return [
    ...Array.from(entries, ([slot, layers]) => ({ slot, layers })),
    { slot: "toast-card", [scheme]: card },
  ];
}
