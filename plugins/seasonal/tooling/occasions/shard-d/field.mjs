import assert from "node:assert/strict";
import { condition } from "../../winter/F/particles/layout.mjs";

const coord = [-8192, 8192];
const gain = [0, 8192];
const group = (children, props = {}) => ({
  kind: "group",
  x: 0,
  y: 0,
  children,
  ...props,
});

function geometry(row, view) {
  const home = view === "home";
  const full = view === "page" || view === "strip";
  const column = full ? "width" : row([["width", 1]], [0, home ? 664 : 860]);
  const before = row([
    ["width", 0.5],
    ["insetLeft", 0.5],
    [column, -0.5],
  ]);
  const after = row([
    ["availableWidth", 0.5],
    [column, -0.5],
  ]);
  function windSpace(wind) {
    const hover = wind.kind === "hover";
    const side = !hover && wind.paths[0].zone !== "column";
    // The inset is nonnegative, so after is always the smaller margin.
    const wide = row([["width", 0.4]]);
    let room = wide;
    if (!full && !wind.quiet) {
      const small = row([[wide, 1]], [0, 384], 0, { maxWidth: 960 });
      const large = row([[after, 1]], gain, 0, { minWidth: 960 });
      room = row([
        [small, 1],
        [large, 1],
      ]);
    }
    const push = row([[room, side ? 0.08 : 0.16]], [0, wind.gust * wind.depth]);
    const swing = row(
      [[room, side ? 0.04 : 0.07]],
      [0, wind.sway * wind.depth],
    );
    const extra = side
      ? row([[room, 0.06]], gain, 0, { minWidth: 1580 })
      : undefined;
    const across = side
      ? row([
          [room, 0.14],
          [extra, 1],
        ])
      : row([[room, 0.36]]);
    const excess = row([
      [across, 1],
      ["height", -1.2 * wind.lean],
    ]);
    const lane = row(
      [
        [across, 1],
        [excess, -1],
      ],
      gain,
    );
    function path({ zone, x: q, size: d, turn }) {
      const reach = turn ? 2.5 : 1;
      const pad = 1.2 * d + 14;
      // Keep half the panel translation in ux, including in the still.
      if (zone === "left") {
        const last = row(
          [
            [before, 1],
            [swing, -reach],
            [push, -1],
          ],
          [-16384, 16384],
          -pad,
        );
        const first = home
          ? row(
              [
                [last, 1],
                [
                  row([
                    [last, 1],
                    ["insetLeft", -1],
                  ]),
                  -1,
                ],
              ],
              coord,
            )
          : swing;
        return {
          x: row(
            [
              [first, (1 - q) * (home ? 1 : reach)],
              [last, q],
              [lane, -q / 4],
              ["width", -0.5],
            ],
            coord,
          ),
          txGain: row([[lane, 1 - 0.75 * q]], gain),
        };
      }
      if (zone === "right") {
        const blown = row(
          [
            [push, 1],
            [swing, reach],
          ],
          gain,
          0,
          { maxWidth: 1580 },
        );
        const span = row(
          [
            [after, 1],
            [swing, -reach],
            [lane, -1],
            [blown, -1],
          ],
          gain,
          -pad - 14,
        );
        return {
          x: row(
            [
              ["width", 0.5],
              [after, -1],
              [swing, reach],
              [span, q],
            ],
            coord,
            14 + 0.2 * d,
          ),
          txGain: row([[lane, 0.25 + 0.75 * q]], gain),
        };
      }
      assert.equal(zone, "column");
      const bleed = row([[room, 0.15]], [0, 90]);
      return {
        x: row(
          [
            ["insetLeft", 0.5],
            [column, q - 0.5],
            [bleed, 2 * q - 1],
            [lane, -0.5],
          ],
          coord,
        ),
        txGain: lane,
      };
    }
    // Hover uses the unsqueezed wind even beside the text. Its box
    // determines both wandering amplitudes and the remaining travel.
    function wander({ zone, x: q, size: d, vary, y }) {
      const range = row(
        [[room, 0.3]],
        [0, wind.sway * wind.depth * (3 + vary * 2)],
      );
      let x;
      if (zone === "left") {
        const last = row(
          [
            [before, 1],
            [swing, -1],
            [push, -1],
            [range, -0.3],
          ],
          coord,
          -1.2 * d - 14,
        );
        const start = home ? "insetLeft" : row([], [0, 0]);
        const spare = row([
          [last, 1],
          [start, -1],
        ]);
        x = row(
          [
            [last, 1],
            [spare, q - 1],
            ["width", -0.5],
          ],
          coord,
        );
      } else if (zone === "right") {
        const span = row(
          [
            [after, 1],
            [swing, -1],
            [range, -0.5],
          ],
          coord,
          -14 - 0.2 * d,
        );
        x = row(
          [
            ["width", 0.5],
            [span, q - 1],
          ],
          coord,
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
      return {
        x,
        y: row([[range, -y]], coord, -d * y),
        txGain: range,
        tyGain: range,
      };
    }
    return { push, swing, path, wander };
  }
  return windSpace;
}

function particle(row, p, space, when, wind) {
  const {
    size,
    turn,
    vary,
    rank,
    faces,
    tracks: [fall, spin],
  } = p;
  const { push, swing, path } = space;
  assert.deepEqual(fall.fields, ["tx", "ty"]);
  const rise = wind.kind === "rise";
  const hover = wind.kind === "hover";
  assert.equal(faces.length, turn === "flutter" ? 2 : 1);
  const origin = size / 2;
  const pivot = [origin, origin];
  const hinge = turn
    ? {
        pivotY: row(
          [[swing, (rise ? 1 : -1) * (1.4 + 1.2 * vary)]],
          coord,
          origin,
        ),
      }
    : {};
  const children = faces.map((sprite, i) => {
    const face = {
      ...sprite,
      x: origin - sprite.pivot[0],
      y: origin - sprite.pivot[1],
    };
    return faces.length === 1
      ? face
      : group([face], {
          face: i ? "back" : "front",
          pivot,
          bind: hinge,
          tracks: [spin],
          base: { turnY: p.face },
        });
  });
  const bind = hover
    ? space.wander(p)
    : {
        ...path(p),
        ...hinge,
        y: row(
          [
            [push, -0.5],
            [swing, -1],
          ],
          coord,
          -1.25 * size - 8,
        ),
        tyGain: row(
          [
            [push, 1],
            [swing, 2],
          ],
          gain,
          1.5 * size + 16,
        ),
      };
  const lift = rise ? wind.life * (0.72 + vary * 0.5) : 1;
  if (rise) delete bind.tyGain;
  const travel = {
    ...fall,
    fields: rise ? ["tx", "uy"] : ["tx", "uy", "ty"],
    keys: fall.keys.map(([offset, curve, a, b]) =>
      hover
        ? [offset, curve, a / 10, p.y, 0.08 * b]
        : rise
          ? [offset, curve, a / 100, (b * lift) / 100]
          : [offset, curve, a / 100, b / 100, b / 100],
    ),
  };
  const extra = p.tracks.slice(faces.length === 1 ? 1 : 2);
  const base = {
    ux: 0.5,
    tx: hover ? 0 : 0.8 * p.y,
    uy: p.y * lift,
    ty: hover || rise ? 0 : p.y,
  };
  // Life keys fade the path, not the ink of an individual face.
  const ink = group(children, { base: { opacity: p.opacity } });
  return group([ink], {
    when,
    bind,
    pivot,
    base,
    response: "quadratic",
    appear: [(rank - 0.5) / 0.7, (rank - 0.5 + 1 / 60) / 0.7],
    tracks: [travel, ...extra],
  });
}

export function field(row, winds, view) {
  const spaceFor = geometry(row, view);
  const groups = [];
  for (const wind of winds) {
    if (wind.quiet && view !== "chat") continue;
    const active = wind.paths
      .map((p) => [p, condition(wind, p, view)])
      .filter(([, when]) => when);
    if (!active.length) continue;
    for (const [, when] of active) {
      if (wind.quiet) when.maxWidth = 960;
      if (wind.kind === "hover") when.minHeight = Math.max(300, when.minHeight);
    }
    const space = spaceFor(wind);
    let body = group(
      active.map(([p, when]) => particle(row, p, space, when, wind)),
    );
    if (view !== "strip") {
      assert.equal(wind.tracks.length, 2);
      body = wind.tracks.reduceRight((child, tracks, i) => {
        assert.equal(tracks.length, 1);
        assert.deepEqual(tracks[0].fields, ["tx", "ty"]);
        const amplitude = i ? space.swing : space.push;
        return group([child], {
          tracks,
          bind: { txGain: amplitude, tyGain: amplitude },
        });
      }, body);
    }
    // Prune both moving parents when no path can be visible.
    const when = { minHeight: Math.min(...active.map(([, c]) => c.minHeight)) };
    if (wind.quiet) when.maxWidth = 960;
    if (active[0][1].minWidth)
      when.minWidth = Math.min(...active.map(([, c]) => c.minWidth));
    if (wind.kind === "rise") body = group([body], { base: { sy: -1, uy: 1 } });
    body.when = when;
    groups.push(body);
  }
  return group(groups);
}
