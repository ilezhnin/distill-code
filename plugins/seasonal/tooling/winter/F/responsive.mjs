import assert from "node:assert/strict";
import { tallHome } from "./geometry.mjs";
import { snowfall } from "./particles/responsive.mjs";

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
  const { width, height, slot } = piece;
  const column = row([["width", 1]], [0, home ? 664 : 860]);
  const left = slot.endsWith("-left");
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
  return row(
    [
      [down, 1],
      [excess, -1],
    ],
    unit,
  );
}

function light(row, lamp, scale, home) {
  const {
    root,
    edge,
    center: [cx, cy],
  } = lamp;
  const children = [];
  if (edge) {
    const wash = {
      ...edge,
      bind: {
        x: row([[scale, cx]], coord, edge.x - cx),
        y: row([[scale, cy]], coord, edge.y - cy),
      },
    };
    for (const clip of [
      [0, 0, edge.width, 1],
      [0, 1, 1, edge.height - 1],
    ])
      children.push({ kind: "group", x: 0, y: 0, clip, children: [wash] });
  }
  // Tighten only the outer halo about the moving center. The stroke
  // and its disjoint clips remain in panel coordinates.
  let outer = scale;
  if (home) {
    const delta = row([[scale, -0.22]], [-0.22, 0], 0, expanded);
    outer = row(
      [
        [scale, 1],
        [delta, 1],
      ],
      unit,
    );
  }
  assert.equal(root.children.length, 2);
  root.children.forEach((sprite, i) => {
    const factor = i ? scale : outer;
    const bind = {
      x: row(
        [
          [scale, cx],
          [factor, sprite.x - cx],
        ],
        coord,
      ),
      y: row(
        [
          [scale, cy],
          [factor, sprite.y - cy],
        ],
        coord,
      ),
      sx: factor,
      sy: factor,
    };
    children.push({ ...sprite, bind });
    if (!i && lamp.grain) children.push({ ...lamp.grain, bind });
  });
  return { ...root, children, ...(home && { clip: [0, 0, 8192, 8192] }) };
}

function pieceNode(row, piece, home) {
  const s = pieceScale(row, piece, home);
  const bind = { above: [s, piece.least] };
  if (piece.slot.endsWith("-left") && home)
    bind.x = row([["insetLeft", 1]], [0, 8192]);
  if (piece.center) return { ...light(row, piece, s, home), bind };
  bind.sx = bind.sy = s;
  const node = { kind: "group", x: 0, y: 0, bind, children: [piece.root] };
  if (piece.slot.endsWith("-right")) {
    node.base = { ux: 1, uy: 1 };
    bind.x = row([[s, -piece.width]], coord);
    bind.y = row([[s, -piece.height]], coord);
  }
  return node;
}

export function background({ pieces, winds, scheme }, view) {
  const home = view === "home";
  const strip = view === "strip";
  const when =
    view === "chat" ? { scheme } : { scheme, view: strip ? "chat" : view };
  const layer = { when, width: 1, height: 1, fit: "fixed", anchor: [0, 0] };
  const field = table();
  const root = snowfall(field.row, winds, view);
  const snow = {
    ...layer,
    layout: field.layout,
    root,
    when: { ...when, minHeight: 40 },
  };
  if (strip)
    return [
      {
        ...snow,
        height: 27,
        anchor: [0, 1],
        root: { ...root, base: { uy: -1, ty: 27 } },
      },
    ];
  if (view === "page") return [snow];
  const left = home ? "shell-left" : "chat-left";
  const lamp = pieces.find((p) => p.center && p.slot === left);
  const art = pieces.filter(
    (p) => !p.center && (p.slot === left || p.slot === "chat-right"),
  );
  assert(lamp && art.length >= 2, "Incomplete winter margins");
  const wash = table(),
    paper = table();
  return [
    { ...layer, layout: wash.layout, root: pieceNode(wash.row, lamp, home) },
    snow,
    {
      ...layer,
      layout: paper.layout,
      root: {
        kind: "group",
        x: 0,
        y: 0,
        children: art.map((p) => pieceNode(paper.row, p, home)),
      },
    },
  ];
}
