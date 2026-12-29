import assert from "node:assert/strict";
import { condition } from "../../winter/F/particles/layout.mjs";

const coord = [-8192, 8192],
  distance = [0, 8192],
  positive = [0, 16384],
  unit = [0, 1];
const group = (children, props = {}) => ({
  kind: "group",
  x: 0,
  y: 0,
  children,
  ...props,
});
function table() {
  const layout = [],
    ids = new Map();
  function row(terms, range = positive, bias = 0, when) {
    const entry = {
      terms,
      range,
      ...(bias && { bias }),
      ...(when && { when }),
    };
    const key = JSON.stringify(entry);
    if (!ids.has(key)) ids.set(key, layout.push(entry) - 1);
    return ids.get(key);
  }
  return { layout, row };
}

// Typed CSS lengths reduce to clamped affine rows. Mirror the field before
// placement, then turn the paper back about its centre, as kit-face does.
function field(wind, view, scheme) {
  const { row, layout } = table();
  const { motion, mirror, depth, paths } = wind;
  const home = view === "home",
    strip = view === "strip",
    full = strip || view === "page";
  const fall = motion === "fall" || motion === "rise",
    rise = motion === "rise",
    drift = motion === "drift",
    hover = motion === "hover";
  const fixed = !fall && !drift && !hover;
  const side = paths[0].zone !== "column";
  if (full && side) return null;
  const sign = mirror ? -1 : 1;
  const column = full ? "width" : row([["width", 1]], [0, home ? 664 : 860]);
  const margin = (s) =>
    row([
      ["width", 0.5],
      ["insetLeft", s * 0.5],
      [column, -0.5],
    ]);
  const before = margin(sign),
    after = margin(-sign);
  const room = full
    ? row([["width", 0.4]])
    : row([
        [row([["width", 0.4]], positive, 0, { maxWidth: 960 }), 1],
        [row([[margin(-1), 1]], positive, 0, { minWidth: 960 }), 1],
      ]);
  const push = row(
    [[room, side && fall ? 0.08 : 0.16]],
    [0, fixed ? 0 : wind.gust * depth],
  );
  const swing = row(
    [[room, side && fall ? 0.04 : 0.07]],
    [0, fixed ? 0 : wind.sway * depth],
  );
  const span = side
    ? row([
        [room, 0.14],
        [row([[room, 0.06]], positive, 0, { minWidth: 1580 }), 1],
      ])
    : row([[room, 0.36]]);
  const lane = fall
    ? row(
        [
          [span, 1],
          [
            row([
              [span, 1],
              ["height", -1.2 * wind.lean],
            ]),
            -1,
          ],
        ],
        distance,
      )
    : row([], unit);
  const children = paths.map((p) => {
    const { size: d, x: q, y, turn, rank } = p;
    const when = condition(wind, p, view);
    if (fixed || hover) when.minHeight = Math.max(300, when.minHeight);
    const hinge = turn === "rock" || turn === "flutter",
      reach = hinge ? 2.5 : 1;
    const range = hover
      ? row([[room, 0.3]], [0, wind.sway * depth * (3 + 2 * p.vary)])
      : row([], unit);
    let x, travel;
    let fixedY = 0;
    if (fixed) {
      fixedY = -y * d;
      const pad = 14 + d * 0.2;
      if (p.zone === "left") {
        const from = home ? "insetLeft" : row([], unit);
        const over = row(
          [
            [before, 1],
            [from, -1],
          ],
          positive,
          -pad - d,
        );
        x = row(
          [
            [before, 1],
            [over, q - 1],
            ["width", -0.5],
          ],
          coord,
          -pad - d,
        );
      } else if (p.zone === "right") {
        x = row(
          [
            ["width", 0.5],
            [after, q - 1],
          ],
          coord,
          pad * (1 - q),
        );
      } else {
        const bleed = row([[room, 0.15]], [0, 90]);
        x = row(
          [
            ["insetLeft", 0.5],
            [column, q - 0.5],
            [bleed, 2 * q - 1],
          ],
          coord,
        );
      }
    } else if (p.zone === "column") {
      const bleed = row([[room, 0.15]], [0, 90]);
      const width = row(
        [
          [column, 1],
          [bleed, 2],
        ],
        distance,
      );
      x = row(
        [
          ["insetLeft", 0.5 * sign],
          [width, drift ? -0.5 : q - 0.5],
          [lane, -0.5],
        ],
        coord,
      );
      travel = drift ? width : lane;
    } else if (p.zone === "left") {
      const last = row(
        [
          [before, 1],
          [swing, -reach],
          [push, -1],
          [range, -0.3],
        ],
        [-16384, 16384],
        -1.2 * d - 14,
      );
      const start = home && !mirror ? "insetLeft" : null;
      const first =
        fall && !start
          ? row([[swing, reach]])
          : row(
              [
                [last, 1],
                [row([[last, 1], ...(start ? [[start, -1]] : [])]), -1],
              ],
              coord,
            );
      const width = row(
        [
          [last, 1],
          [first, -1],
          [lane, -0.25],
        ],
        coord,
      );
      x = row(
        [
          [first, 1],
          [width, drift ? 0 : q],
          ["width", -0.5],
        ],
        coord,
      );
      travel = drift ? width : row([[lane, 1 - 0.75 * q]], distance);
    } else {
      assert.equal(p.zone, "right");
      const near = row(
        [
          [swing, reach],
          [range, 0.5],
        ],
        positive,
        14 + 0.2 * d,
      );
      const roomAfter = row(
        [
          [after, 1],
          [near, -1],
        ],
        coord,
      );
      const blown = row(
        [
          [push, 1],
          [swing, reach],
        ],
        distance,
        0,
        { maxWidth: 1580 },
      );
      const width =
        home && mirror
          ? row(
              [
                [roomAfter, 1],
                ["insetLeft", -1],
                [lane, -1],
                [push, -1],
              ],
              coord,
            )
          : fall
            ? row(
                [
                  [roomAfter, 1],
                  [lane, -1],
                  [blown, -1],
                ],
                distance,
                -d - 14,
              )
            : roomAfter;
      x = row(
        [
          ["width", 0.5],
          [roomAfter, -1],
          [width, drift ? 0 : q],
        ],
        coord,
      );
      travel = drift ? width : row([[lane, 0.25 + 0.75 * q]], distance);
    }
    const base = { ux: 0.5 },
      bind = { x };
    const pivot = [d / 2, d / 2];
    if (hinge)
      bind.pivotY = row(
        [[swing, (rise ? 1 : -1) * (1.4 + 1.2 * p.vary)]],
        coord,
        d / 2,
      );
    if (fall) {
      Object.assign(base, { tx: 0.8 * y, uy: y, ty: y });
      Object.assign(bind, {
        txGain: travel,
        y: row(
          [
            [push, -0.5],
            [swing, -1],
          ],
          coord,
          -1.25 * d - 8,
        ),
        tyGain: row(
          [
            [push, 1],
            [swing, 2],
          ],
          distance,
          1.5 * d + 16,
        ),
      });
    } else if (drift) {
      base.tx = q;
      base.uy = 0.92 * y + 0.054 * q;
      bind.txGain = travel;
    } else {
      base.uy = y;
      if (hover) bind.y = row([[range, -y]], coord, -d * y);
      if (hover) bind.txGain = bind.tyGain = range;
    }
    const opts = {
      when,
      bind,
      base,
      pivot,
      y: fixedY,
      response: "quadratic",
      appear: [(rank - 0.5) / 0.7, (rank - 0.5 + 1 / 60) / 0.7],
    };
    const faces = turn === "flutter" ? p.faces : p.faces.slice(0, 1);
    const tracks = [],
      flip = [];
    for (const t of p.tracks) {
      if (t.fields.includes("tx")) {
        assert.deepEqual(t.fields, ["tx", "ty"]);
        tracks.push({
          ...t,
          fields: hover
            ? ["tx", "ty"]
            : drift
              ? ["tx", "uy"]
              : ["tx", "uy", "ty"],
          keys: t.keys.map(([u, c, a, b]) => [
            u,
            c,
            ...(hover
              ? [a / 10, b * 0.08]
              : drift
                ? [a / 100, 0.92 * y + b * 0.0009]
                : [a / 100, b / 100, b / 100]),
          ]),
        });
      } else if (t.fields.includes("turnY") && faces.length > 1) flip.push(t);
      else tracks.push(t);
    }
    if (tracks.length) opts.tracks = tracks;
    if (turn === "flutter" && !flip.length) base.turnY = p.face;
    const drawings = faces.map((face, i) => {
      const art = group([face], {
        base: {
          angle: p.tilt,
          opacity: p.opacity,
          sx: sign,
          sy: rise ? -1 : 1,
        },
        pivot,
      });
      if (!flip.length) return art;
      assert.equal(flip.length, 1);
      return group([art], {
        face: i ? "back" : "front",
        tracks: flip,
        pivot,
        bind: { pivotY: bind.pivotY },
        base: { turnY: p.face },
      });
    });
    if (!tracks.length && fixed && drawings.length === 1) {
      Object.assign(base, drawings[0].base);
      return group(drawings[0].children, opts);
    }
    return group(drawings, opts);
  });
  let root = group(children);
  if (!strip)
    root = wind.tracks.reduceRight((child, tracks, i) => {
      const gain = i ? swing : push;
      return group([child], { tracks, bind: { txGain: gain, tyGain: gain } });
    }, root);
  root = group([root], {
    base: {
      sx: sign,
      sy: rise ? -1 : 1,
      ux: mirror ? 1 : 0,
      uy: (rise ? 1 : 0) - (strip ? 1 : 0),
      ty: strip ? 27 : 0,
    },
  });
  const when = {
    scheme,
    minHeight: Math.min(...children.map((c) => c.when.minHeight)),
  };
  if (side) when.minWidth = Math.min(...children.map((c) => c.when.minWidth));
  if (view !== "chat") when.view = strip ? "chat" : view;
  const compact = table(),
    mapped = new Map();
  function map(index) {
    if (typeof index === "string") return index;
    if (!mapped.has(index)) {
      const r = layout[index];
      mapped.set(
        index,
        compact.row(
          r.terms.map(([i, c]) => [map(i), c]),
          r.range,
          r.bias,
          r.when,
        ),
      );
    }
    return mapped.get(index);
  }
  function bind(node) {
    if (node.bind) for (const k in node.bind) node.bind[k] = map(node.bind[k]);
    node.children?.forEach(bind);
  }
  bind(root);
  return {
    width: 1,
    height: strip ? 27 : 1,
    anchor: [0, strip ? 1 : 0],
    fit: "fixed",
    root,
    when,
    layout: compact.layout,
  };
}

const expansion = { clear: true, minHeight: 980, maxWidth: 1600 };
function margin(piece, id, scheme) {
  const { row, layout } = table();
  const { width, height, side, anchor, least, view, root, edge, center } =
    piece;
  const home = view === "home",
    left = side === "left",
    bottom = anchor.startsWith("bottom");
  const column = row([["width", 1]], [0, home ? 664 : 860]);
  const free = row(
    [
      ["availableWidth", 0.5],
      [column, -0.5],
    ],
    left ? coord : positive,
  );
  let room = free,
    high = "height";
  if (home && anchor !== "edge") {
    const extra = row([["width", -0.45]], [0, 720], 720, expansion);
    const cap = row([[column, 0.5]], [0, 122], -210, expansion);
    room = row([
      [free, 1],
      [extra, 1],
      [
        row([
          [extra, 1],
          [cap, -1],
        ]),
        -1,
      ],
    ]);
    high = row([
      ["height", 1],
      [row([["height", 0.5]], positive, 190, expansion), -1],
    ]);
  }
  const strip = row([
    [room, 1],
    [row([[room, 0.065]], [24, 40]), -1],
  ]);
  const across = row([[strip, 1 / width]], unit);
  const down = row([[high, 1 / height]], unit);
  const s = row(
    [
      [across, 1],
      [
        row(
          [
            [across, 1],
            [down, -1],
          ],
          unit,
        ),
        -1,
      ],
    ],
    unit,
  );
  const offset = { above: [s, least] };
  const base = {};
  if (left) {
    if (home && id === "earth-day") offset.x = row([["insetLeft", 1]], coord);
  } else {
    base.ux = 1;
    if (anchor === "top")
      offset.x = row(
        [
          [strip, -0.5],
          [s, -width / 2],
        ],
        coord,
      );
    else if (id === "april-fools") {
      const shift = row(
        [
          [strip, 1],
          [s, -width],
        ],
        [0, 366],
        12,
      );
      offset.x = row(
        [
          [s, -width],
          [shift, -1],
        ],
        coord,
      );
      if (home) base.ty = 62;
    } else offset.x = row([[s, -width]], coord);
  }
  if (bottom || anchor === "edge") {
    base.uy = bottom ? 1 : 0.5;
    offset.y = row([[s, -height * base.uy]], coord);
  } else if (home && anchor === "top")
    offset.y = row(
      [[s, id === "easter" ? -20 : -44]],
      coord,
      id === "easter" ? 46 : 44,
    );
  function halo(node) {
    if (node.station) {
      delete node.station;
      const spare = row([[strip, 1]], positive, -width * least);
      const narrow = row([[spare, -1]], unit, 90);
      const bright = structuredClone(node);
      const [track] = bright.tracks;
      assert.deepEqual(track.fields, ["opacity"]);
      track.keys = piece.awake.map(([time, opacity]) => [
        time,
        track.keys[0][1],
        opacity,
      ]);
      const normal = group(node.children, {
        tracks: node.tracks,
        bind: { above: [spare, 90 - 2 ** -46] },
      });
      delete node.tracks;
      bright.x = bright.y = 0;
      bright.bind = { above: [narrow, 0] };
      node.children = [normal, bright];
    }
    if (node.outer) {
      delete node.outer;
      const scale = row([], unit, 1);
      const reduced = row([], [-0.22, 0], -0.22, expansion);
      const factor = row(
        [
          [scale, 1],
          [reduced, 1],
        ],
        unit,
      );
      node.bind = { sx: factor, sy: factor };
    }
    node.children?.forEach(halo);
  }
  halo(root);
  const art = group([root], { base, bind: { ...offset, sx: s, sy: s } });
  const children = [art];
  if (edge) {
    // Use the continuous 800px diameter on both one-pixel border strips.
    assert(left && bottom && !home);
    const cx = row([[s, center[0]]], coord),
      cy = row([[s, height - center[1]]], coord);
    const wash = { ...edge, x: edge.x - 400, y: -edge.y, base: { sy: -1 } };
    const stripe = (x, y, vertical) =>
      group([group([wash], { bind: { x, y } })], {
        clip: [0, 0, 8192, 1],
        base: vertical ? { angle: 90, sy: -1 } : {},
        y: 0,
      });
    const horizontal = stripe(cx, cy, false),
      vertical = stripe(cy, cx, true);
    vertical.clip[0] = 1;
    vertical.clip[2] = 8191;
    children.unshift(
      group([horizontal, vertical], {
        base: { uy: 1, sy: -1 },
        response: "gentle",
        bind: { above: [s, least] },
      }),
    );
  }
  const when = home ? { view, scheme } : { scheme };
  if (anchor === "edge") {
    when.minHeight = 760;
    const short = row([], unit, 1, {
      maxHeight: 1000,
      minWidth: 1700 + 2 ** -42,
    });
    const visible = row([[short, -1]], unit, 1);
    art.children = [group(art.children, { bind: { above: [visible, 0] } })];
  }
  const wrapper = group(children);
  if (home && left && id !== "earth-day") {
    wrapper.bind = { x: row([["insetLeft", 1]], coord) };
    wrapper.clip = [0, 0, 8192, 8192];
    art.bind.x = row([[s, id === "easter" ? 22 : 0]], coord);
  }
  return {
    when,
    width: 1,
    height: 1,
    fit: "fixed",
    anchor: [0, 0],
    layout,
    root: wrapper,
  };
}

export function atmosphere(data, id, scheme) {
  const result = [];
  for (const [slot, views] of [
    ["shell-background", ["home", "page"]],
    ["shell-corner", ["strip"]],
    ["chat-background", ["chat"]],
  ]) {
    const layers = [];
    for (const view of views) {
      const pieces = data.pieces.filter((p) => p.view === view);
      const fields = data.winds
        .map((w) => field(w, view, scheme))
        .filter(Boolean);
      // Retain CSS paint order while combining compatible wind groups.
      const merged = [];
      for (const layer of fields) {
        const prior = merged.at(-1);
        const count = (n) =>
          1 + (n.children ?? []).reduce((s, c) => s + count(c), 0);
        if (
          prior &&
          prior.layout.length + layer.layout.length <= 512 &&
          count(prior.root) + count(layer.root) <= 512
        ) {
          const offset = prior.layout.length;
          const rebase = (n) => {
            if (n.bind) for (const k in n.bind) n.bind[k] += offset;
            n.children?.forEach(rebase);
          };
          rebase(layer.root);
          for (const r of layer.layout)
            for (const term of r.terms)
              if (typeof term[0] === "number") term[0] += offset;
          prior.layout.push(...layer.layout);
          layer.root.when = {
            minHeight: layer.when.minHeight,
            ...(layer.when.minWidth && { minWidth: layer.when.minWidth }),
          };
          prior.root.children.push(layer.root);
        } else {
          layer.root.when = {
            minHeight: layer.when.minHeight,
            ...(layer.when.minWidth && { minWidth: layer.when.minWidth }),
          };
          layer.root = group([layer.root]);
          delete layer.when.minWidth;
          delete layer.when.minHeight;
          merged.push(layer);
        }
      }
      if (view === "strip") {
        const [p] = pieces;
        if (id === "earth-day") p.root.base = { ux: 1, tx: -430 };
        layers.push(
          {
            when: { view: "chat", scheme },
            width: p.width,
            height: p.height,
            fit: "fixed",
            anchor: [0, 1],
            root: p.root,
          },
          ...merged,
        );
      } else {
        const paper = pieces.map((p) => margin(p, id, scheme));
        const pos =
          id === "earth-day" ? 1 : id === "cosmonautics-day" ? 0 : paper.length;
        layers.push(...paper.slice(0, pos), ...merged, ...paper.slice(pos));
      }
    }
    result.push({ slot, layers });
  }
  return result;
}
