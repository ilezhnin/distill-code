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
  const s = row(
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
  return { s, strip };
}

const group = (children, props = {}) => ({
  kind: "group",
  x: 0,
  y: 0,
  children,
  ...props,
});
function pieceNode(row, piece, home, id) {
  const winter = id === "winter-wonderland";
  const { s, strip } = pieceScale(row, piece, home);
  const { side, bottom, width, height, least, variant } = piece;
  const right = side === "right";
  const edges = [];
  function paper(node) {
    if (node.edge) {
      if (!home) edges.push(node);
      return [];
    }
    const { outer, ...copy } = node;
    if (node.children) {
      copy.children = node.children.flatMap(paper);
      if (!copy.children.length) return [];
    }
    if (outer && home) {
      const factor = row([], unit, 0.22, expanded);
      const scale = row([[factor, -1]], unit, 1);
      copy.bind = { sx: scale, sy: scale };
      assert(copy.pivot, "Missing lamp center");
    }
    return [copy];
  }
  const art = paper(piece.root);
  const bind = { above: [s, least] };
  if (!right && home) bind.x = row([["insetLeft", 1]], [0, 8192]);
  const base = { ux: right ? 1 : 0, uy: bottom ? 1 : 0 };
  const offset = home && winter && right ? 26 : piece.offset;
  const inner = { sx: s, sy: s };
  if (right) inner.x = row([[s, -width]], coord);
  if (home && id === "valentines" && !right)
    inner.y = row([[s, -26]], coord, 50);
  if (bottom) inner.y = row([[s, -height]], coord);
  assert.equal(art.length, 1);
  const body = { ...art[0], bind: inner, y: offset };
  // kit-spare queries are about excess width, independent of height fit.
  const cutoff = {
    "pirate-lone": 109.2,
    "valentines-narrow": 57,
    "wonderland-small": 105.6,
    "wonderland-middle": 246.4,
  }[variant];
  if (cutoff)
    inner.above = [
      row([[strip, -1]], coord, width * least),
      -cutoff - (winter ? 0 : 2 ** (Math.floor(Math.log2(cutoff)) - 52)),
    ];
  const children = [body];
  for (const node of edges) {
    const { edge, children: lights, response } = node;
    const edgeBind = {
      x: row([[s, right ? width - edge.x : edge.x]], coord),
      y: row([[s, bottom ? height - edge.y : edge.y]], coord),
    };
    if (edge.scale) edgeBind.sx = edgeBind.sy = s;
    if (inner.above) edgeBind.above = inner.above;
    const clips = [
      [0, 0, 1024, 1],
      [0, 1, 1, 1023],
    ].map((clip) =>
      group([group(lights, { response, bind: edgeBind })], { clip }),
    );
    children.unshift(
      group(clips, { base: { sx: right ? -1 : 1, sy: bottom ? -1 : 1 } }),
    );
  }
  return group(children, {
    bind,
    base,
    ...(home && !right && { clip: [0, bottom ? -8192 : 0, 8192, 8192] }),
  });
}

function background(id, data, scheme, view) {
  const strip = view === "strip",
    home = view === "home";
  const when =
    view === "chat" ? { scheme } : { scheme, view: strip ? "chat" : view };
  const layer = { when, width: 1, height: 1, fit: "fixed", anchor: [0, 0] };
  const wind = table();
  const root = field(wind.row, data.winds, view);
  const sky = {
    ...layer,
    layout: wind.layout,
    root,
    when: { ...when, minHeight: 40 },
  };
  if (strip)
    return [
      {
        ...sky,
        height: 27,
        anchor: [0, 1],
        root: { ...root, base: { uy: -1, ty: 27 } },
      },
    ];
  if (view === "page") return [sky];
  const paper = table();
  const pieces = data.pieces.filter(
    (p) =>
      p.home === (home && id === "talk-like-a-pirate-day" && p.side === "left"),
  );
  const children = pieces.map((p) => pieceNode(paper.row, p, home, id));
  if (data.lowLight && !home) children.push(data.lowLight);
  const margins = { ...layer, layout: paper.layout, root: group(children) };
  // Match DOM order. Tanabata alone has a star field behind the art.
  if (id === "tanabata") {
    const stars = table();
    const starsRoot = field(
      stars.row,
      data.winds.filter((w) => w.twinkle),
      view,
    );
    const leaves = table();
    const leavesRoot = field(
      leaves.row,
      data.winds.filter((w) => !w.twinkle),
      view,
    );
    return [
      { ...sky, layout: stars.layout, root: starsRoot },
      margins,
      { ...sky, layout: leaves.layout, root: leavesRoot },
    ];
  }
  if (id === "winter-wonderland") {
    return ["right", "left"]
      .map((side) => ({
        ...margins,
        root: group(children.filter((_, i) => pieces[i].side === side)),
      }))
      .concat(sky);
  }
  return [margins, sky];
}
export function backgrounds(id, data, scheme) {
  const { height, root } = data.corner;
  return [
    {
      slot: "shell-background",
      layers: [
        ...background(id, data, scheme, "home"),
        ...background(id, data, scheme, "page"),
      ],
    },
    {
      slot: "shell-corner",
      layers: [
        {
          when: { scheme, view: "chat" },
          width: 430,
          height,
          root,
          fit: "fixed",
          anchor: [0, 1],
        },
        ...background(id, data, scheme, "strip"),
      ],
    },
    { slot: "chat-background", layers: background(id, data, scheme, "chat") },
  ];
}
