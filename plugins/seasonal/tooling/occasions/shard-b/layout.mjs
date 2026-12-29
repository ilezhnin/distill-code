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
  return {
    scale,
    strip: row(
      [
        [space, 1],
        [gap, -1],
      ],
      coord,
    ),
  };
}

const group = (children, props = {}) => ({
  kind: "group",
  x: 0,
  y: 0,
  children,
  ...props,
});

// The border glow has a fixed 400px radius in panel space. Shift its
// center with the piece, then clip the full wash to the two border strips.
function border(row, node, s, right, bottom) {
  const [dx, dy] = node.edge;
  const wash = group(node.children, {
    bind: { x: row([[s, dx]], coord), y: row([[s, dy]], coord) },
  });
  return group(
    [
      [0, 0, 1600, 1],
      [0, 1, 1, 1599],
    ].map((clip) => group([wash], { clip })),
    {
      base: {
        ux: right ? 1 : 0,
        uy: bottom ? 1 : 0,
        sx: right ? -1 : 1,
        sy: bottom ? -1 : 1,
        ...node.base,
      },
      response: node.response,
    },
  );
}

function margin(row, p, home) {
  const { scale: s, strip } = pieceScale(row, p, home);
  const right = p.side === "right",
    bottom = p.anchor.startsWith("bottom");
  const middle = !p.anchor.endsWith("corner");
  const x = [],
    y = [];
  if (!right && home) x.push(["insetLeft", 1]);
  const share = p.mirror ? 1 : middle ? 0.5 : 0;
  if (share) x.push([strip, right ? -share : share]);
  if (right || middle) x.push([s, -p.width * (right ? 1 - share : share)]);
  if (bottom) y.push([s, -p.height]);
  const bind = { sx: s, sy: s };
  if (x.length) bind.x = row(x, coord);
  if (y.length) bind.y = row(y, coord);
  const lights = [];
  function visit(n) {
    if (n.edge) {
      lights.push(border(row, n, s, right, bottom));
      return false;
    }
    if (n.outer && home) {
      const k = row([], unit, 0.22, expanded);
      const size = row([[k, -1]], unit, 1);
      n.bind = { sx: size, sy: size };
    }
    delete n.outer;
    if (n.gate) {
      const sign = Math.sign(n.gate);
      const at = p.width * p.least + Math.abs(n.gate);
      // The matching branches meet at the exact spare-width boundary.
      // Values immediately below the inclusive threshold stay hidden.
      const test = row([[strip, sign]], coord);
      const previous = at - 2 ** (Math.floor(Math.log2(at)) - 52);
      n.bind = { above: [test, sign > 0 ? previous : -at] };
    }
    delete n.gate;
    if (n.children) n.children = n.children.filter(visit);
    return !n.children || n.children.length > 0;
  }
  visit(p.root);
  const base = { ux: right ? 1 : 0, uy: bottom ? 1 : 0 };
  return group([...lights, group([p.root], { bind, base })], {
    bind: { above: [s, p.least] },
  });
}
export function atmosphere({ winds, corner, cornerIndex, items }, scheme) {
  const shell = [],
    chat = [],
    strip = [];
  for (const view of ["home", "chat", "page", "strip"]) {
    const home = view === "home";
    const target = view === "chat" ? chat : view === "strip" ? strip : shell;
    const when =
      view === "chat"
        ? { scheme }
        : { scheme, view: view === "strip" ? "chat" : view };
    const layer = { when, width: 1, height: 1, fit: "fixed", anchor: [0, 0] };
    const fieldSets = Map.groupBy(winds, (w) => w.index);
    const ordered = [];
    for (const [i, set] of fieldSets) {
      const { row, layout } = table();
      const root = field(row, set, view);
      if (!root) continue;
      const sky = { ...layer, layout, root, when: { ...when, minHeight: 40 } };
      if (view === "strip")
        Object.assign(sky, {
          height: 27,
          anchor: [0, 1],
          root: group([root], { base: { uy: -1, ty: 27 } }),
        });
      ordered.push([i, sky]);
    }
    if (home || view === "chat") {
      // Home uses the same DOM order as chat with the particle elements removed.
      const spaces = new Set(fieldSets.keys());
      let i = 0;
      const { row, layout } = table();
      let batch = [];
      function flush() {
        if (!batch.length) return;
        ordered.push([i - 1, { ...layer, layout, root: group(batch) }]);
        batch = [];
      }
      for (const piece of items.filter((p) => p.view === view)) {
        while (spaces.has(i)) {
          flush();
          i++;
        }
        batch.push(margin(row, piece, home));
        i++;
      }
      flush();
    }
    // The chat indices omit the shell corner. Insert it just before the
    // next field so leaves and confetti stay behind the foreground.
    if (view === "strip")
      ordered.push([
        cornerIndex - 0.5,
        { ...corner, when, fit: "fixed", anchor: [0, 1] },
      ]);
    target.push(...ordered.sort(([a], [b]) => a - b).map(([, l]) => l));
  }
  return {
    "shell-background": shell,
    "shell-corner": strip,
    "chat-background": chat,
  };
}
