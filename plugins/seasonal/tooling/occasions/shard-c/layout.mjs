import assert from "node:assert/strict";
import { tallHome } from "../../winter/F/geometry.mjs";
import { field } from "./particles.mjs";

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

const group = (children, props = {}) => ({
  kind: "group",
  x: 0,
  y: 0,
  children,
  ...props,
});

// Resolve the original spare strip, including Home's queue and the space
// next to a toast. Keep the constant parts of large coordinates in ux/uy.
function place(p, row) {
  const { side, anchor, width: w, height: h, least, root, center } = p;
  const home = p.view === "home",
    right = side === "right",
    bottom = anchor.startsWith("bottom");
  const normal = row([["width", 1]], [0, home ? 664 : 860]);
  let column = normal,
    high = "height",
    aside,
    outer = "width";
  if (home && p.ground) {
    const cut = row([[normal, 1]], [0, 244], -420, { clear: true });
    column = row([
      [normal, 1],
      [cut, -1],
    ]);
  }
  if (p.rail) {
    aside = row([["availableWidth", 0.5]], [0, 327], home ? -602 : -700);
    outer = row([
      ["width", 1],
      [aside, -1],
    ]);
  }
  let space = row(
    [
      ["availableWidth", 0.5],
      [column, -0.5],
      ...(p.rail ? [[aside, -0.5]] : []),
    ],
    coord,
  );
  if (p.rail) {
    const shift = row([[space, 1]], [0, 163], -270);
    space = row([
      [space, 1],
      [shift, -1],
    ]);
  }
  const branch = p.rail ? { ...expanded, maxWidth: 1927 } : expanded;
  if (home) {
    const cap = row([[column, 0.5]], [0, 122], -210, branch);
    const over = row([[outer, -0.45]], [0, 720], 720, branch);
    const extra = row([
      [over, 1],
      [cap, -1],
    ]);
    space = row([
      [space, 1],
      [over, 1],
      [extra, -1],
    ]);
    const reserve = row([["height", 0.5]], positive, 190, branch);
    high = row([
      ["height", 1],
      [reserve, -1],
    ]);
  }
  const gap = row([[space, 0.065]], [24, 40]);
  const strip = row([
    [space, 1],
    [gap, -1],
  ]);
  const across = row([[strip, 1 / w]], unit),
    down = row([[high, 1 / h]], unit);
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
  const bind = { sx: s, sy: s, above: [s, least] };
  const base = {};
  if (right) {
    base.ux = 1;
    if (p.rail)
      bind.x = row(
        [
          [aside, -1],
          [s, -w],
        ],
        coord,
      );
    else if (anchor === "top")
      bind.x = row(
        [
          [strip, -0.5],
          [s, -w / 2],
        ],
        coord,
      );
    else if (p.lunar && !home) bind.x = row([[strip, -1]], coord);
    else bind.x = row([[s, -w]], coord);
  } else if (home) bind.x = row([["insetLeft", 1]], [0, 8192]);
  if (bottom) {
    base.uy = 1;
    bind.y = row([[s, -h]], coord);
  } else if (p.radiant && home) base.ty = 30;
  else if (p.lunar && !p.tight)
    bind.y = row([[s, home ? 20 : -60]], coord, home ? 34 : 0);
  const edges = [];
  for (const child of root.children) {
    const kind = child.type;
    delete child.type;
    if (kind === "reach") {
      const gap = row([[strip, -1]], coord, 438 + w * least);
      child.bind = { above: [gap, 0] };
    }
    if (kind === "halo" && home) {
      const k = row([], unit, 0.22, expanded);
      const factor = row([[k, -1]], unit, 1);
      child.bind = { sx: factor, sy: factor };
    }
    if (kind !== "edge") continue;
    // Mirror the unmasked wash into its corner. Move its center at paper
    // scale but keep the two one-pixel clips fixed in panel coordinates.
    const dx = right ? w - center[0] : center[0],
      dy = bottom ? h - center[1] : center[1];
    delete child.base;
    child.response = "gentle";
    child.bind = {
      x: row([[s, dx]], coord, -dx),
      y: row([[s, dy]], coord, -dy),
    };
    const clips = [
      [0, 0, dx + 400, 1],
      [0, 1, 1, dy + 399],
    ];
    edges.push(
      group(
        clips.map((clip) => group([child], { clip })),
        {
          base: {
            sx: right ? -1 : 1,
            sy: bottom ? -1 : 1,
            ux: right ? 1 : 0,
            uy: bottom ? 1 : 0,
          },
          bind: { above: [s, least] },
        },
      ),
    );
    root.children = root.children.filter((c) => c !== child);
  }
  let result = group([...edges, group([root], { base, bind })]);
  if (p.tight) {
    const limit = p.lunar ? 114 + least * w : 236;
    const room = row([[strip, -1]], coord, limit);
    result.bind = { above: [room, -Number.EPSILON] };
  }
  if (home && !right && center && !p.ground) {
    delete bind.x;
    result = group([result], {
      bind: { x: row([["insetLeft", 1]], [0, 8192]) },
      clip: [0, 0, 8192, 8192],
    });
  }
  return result;
}

function surfaces(name, data, view, scheme) {
  const strip = view === "strip";
  const when =
    view === "chat" ? { scheme } : { scheme, view: strip ? "chat" : view };
  const layers = [];
  function add(root, layout, extra = {}) {
    if (!root) return;
    layers.push({
      width: 1,
      height: 1,
      when,
      fit: "fixed",
      anchor: [0, 0],
      root,
      ...(layout?.length && { layout }),
      ...extra,
    });
  }
  const art = data.pieces.filter((p) => p.view === view);
  function paper(parts) {
    if (!parts.length) return;
    const { layout, row } = table();
    add(group(parts.map((p) => place(p, row))), layout);
  }
  function particles(winds) {
    if (!winds.length) return;
    const { layout, row } = table();
    const root = field(row, winds, view);
    if (!root) return;
    if (strip) root.base = { uy: -1, ty: 27 };
    add(root, layout, strip ? { height: 27, anchor: [0, 1] } : {});
  }
  const corner = art.find((p) => !p.side);
  const margins = art.filter((p) => p.side);
  if (corner && name === "programmers-day" && view === "home") {
    // The pixel grove stops at the sidebar edge. Slide the clip with
    // the measured inset and keep the paper fixed to the window.
    const { layout, row } = table();
    const w = corner.width;
    const left = row([["insetLeft", 1]], [-w, 0], -w);
    const offset = row([[left, -1]], [0, w]);
    const root = group([group([corner.root], { bind: { x: offset } })], {
      bind: { x: left, above: [left, -w] },
      clip: [0, 0, w, corner.height],
    });
    add(root, layout, { width: w, height: corner.height, anchor: [0, 1] });
  } else if (corner)
    add(corner.root, null, {
      width: corner.width,
      height: corner.height,
      anchor: [0, 1],
    });
  if (name === "perseids") {
    particles(data.winds.filter((w) => w.kind === "still"));
    paper(margins);
    particles(data.winds.filter((w) => w.kind !== "still"));
  } else if (name === "programmers-day") {
    paper(margins.slice(0, 4));
    particles(data.winds);
    paper(margins.slice(4));
  } else {
    paper(margins);
    particles(data.winds);
  }
  return layers;
}

export function drawingSlots(name, data, scheme, card) {
  const slots = [
    {
      slot: "shell-background",
      layers: ["home", "page"].flatMap((v) => surfaces(name, data, v, scheme)),
    },
    { slot: "shell-corner", layers: surfaces(name, data, "strip", scheme) },
    { slot: "chat-background", layers: surfaces(name, data, "chat", scheme) },
  ];
  for (const [slot, parts] of Map.groupBy(data.ornaments, (o) => o.slot)) {
    const scale = slot === "avatar" || slot === "toast-emblem";
    slots.push({
      slot,
      layers: parts.map(({ width, height, side, when, root }) => ({
        width,
        height,
        root,
        when: { scheme, ...when },
        fit: scale ? "contain" : "fixed",
        anchor: scale ? [0.5, 0.5] : [side === "right" ? 1 : 0, 1],
        ...(slot === "sidebar-rim" &&
          side === "left" && {
            edgeFade: { rightPx: 32, belowWidth: 380, mode: "shrink" },
          }),
      })),
    });
  }
  slots.push({ slot: "toast-card", [scheme]: card });
  return slots;
}
