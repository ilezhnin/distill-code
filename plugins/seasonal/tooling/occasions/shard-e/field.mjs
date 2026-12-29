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
  const beforeLeft = row([
    ["width", 0.5],
    ["insetLeft", 0.5],
    [column, -0.5],
  ]);
  const afterRight = row([
    ["availableWidth", 0.5],
    [column, -0.5],
  ]);
  function windSpace(wind) {
    const before = wind.mirror ? afterRight : beforeLeft;
    const after = wind.mirror ? beforeLeft : afterRight;
    const side = wind.paths[0].zone !== "column";
    // The inset is nonnegative, so after is always the smaller margin.
    const wide = row([["width", 0.4]]);
    let room = wide;
    if (!full) {
      const small = row([[wide, 1]], [0, 384], 0, { maxWidth: 960 });
      const large = row([[afterRight, 1]], gain, 0, { minWidth: 960 });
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
        const first =
          home && !wind.mirror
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
              [first, (1 - q) * (home && !wind.mirror ? 1 : reach)],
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
        const span =
          home && wind.mirror
            ? row(
                [
                  [after, 1],
                  [swing, -reach],
                  ["insetLeft", -1],
                  [
                    row([
                      [lane, 1],
                      [push, 1],
                    ]),
                    -1,
                  ],
                ],
                coord,
                -14 - 0.2 * d,
              )
            : row(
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
            ["insetLeft", wind.mirror ? -0.5 : 0.5],
            [column, q - 0.5],
            [bleed, 2 * q - 1],
            [lane, -0.5],
          ],
          coord,
        ),
        txGain: lane,
      };
    }
    return { push, swing, path };
  }
  return windSpace;
}

function star(row, p, view, when) {
  const home = view === "home";
  const full = view === "page" || view === "strip";
  const column = full ? "width" : row([["width", 1]], [0, home ? 664 : 860]);
  const margin = row([
    ["availableWidth", 0.5],
    [column, -0.5],
  ]);
  const side = 14 + 0.2 * p.size;
  const q = p.x;
  let x;
  if (p.zone === "left") {
    const last = row(
      [
        ["width", 0.5],
        ["insetLeft", 0.5],
        [column, -0.5],
      ],
      coord,
      -side - p.size,
    );
    const first = row(
      [
        [last, 1],
        [
          row([
            [last, 1],
            ["insetLeft", home ? -1 : 0],
          ]),
          -1,
        ],
      ],
      coord,
    );
    x = row(
      [
        [first, 1 - q],
        [last, q],
        ["width", -0.5],
      ],
      coord,
    );
  } else if (p.zone === "right") {
    x = row(
      [
        ["width", 0.5],
        [margin, q - 1],
      ],
      coord,
      side * (1 - q),
    );
  } else {
    const bleed = row(
      [["width", 0.06]],
      [0, 90],
      0,
      full ? undefined : { maxWidth: 960 },
    );
    const outer = full
      ? bleed
      : row([
          [bleed, 1],
          [row([[margin, 0.15]], [0, 90], 0, { minWidth: 960 }), 1],
        ]);
    x = row(
      [
        ["insetLeft", 0.5],
        [column, q - 0.5],
        [outer, 2 * q - 1],
      ],
      coord,
    );
  }
  return group(p.faces, {
    when: { ...when, minHeight: Math.max(300, when.minHeight) },
    bind: { x },
    base: { opacity: p.opacity, ux: 0.5, uy: p.y, ty: -p.y * p.size },
    response: "quadratic",
    appear: [(p.rank - 0.5) / 0.7, (p.rank - 0.5 + 1 / 60) / 0.7],
    tracks: p.tracks.map((t) => ({
      ...t,
      keys: t.keys.map(([at, c, a]) => [at, c, a * p.opacity]),
    })),
  });
}

function particle(row, p, space, when) {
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
  assert(
    p.tracks.length === (turn ? 2 : 1) &&
      faces.length === (turn === "flutter" ? 2 : 1),
  );
  const origin = size / 2;
  const pivot = [origin, origin];
  const hinge = turn
    ? { pivotY: row([[swing, -1.4 - 1.2 * vary]], coord, origin) }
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
  const bind = {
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
  const travel = {
    ...fall,
    fields: ["ux", "tx", "uy", "ty"],
    keys: fall.keys.map(([offset, curve, a, b]) => [
      offset,
      curve,
      0.5,
      a / 100,
      b / 100,
      b / 100,
    ]),
  };
  return group(children, {
    when,
    bind,
    pivot,
    base: { opacity: p.opacity, ux: 0.5, tx: 0.8 * p.y, uy: p.y, ty: p.y },
    response: "quadratic",
    appear: [(rank - 0.5) / 0.7, (rank - 0.5 + 1 / 60) / 0.7],
    tracks: spin && faces.length === 1 ? [travel, spin] : [travel],
  });
}

export function field(row, winds, view) {
  const spaceFor = geometry(row, view);
  const groups = [];
  for (const wind of winds) {
    const active = wind.paths
      .map((p) => [p, condition(wind, p, view)])
      .filter(([, when]) => when);
    if (!active.length) continue;
    if (wind.twinkle) {
      groups.push(group(active.map(([p, when]) => star(row, p, view, when))));
      continue;
    }
    if (wind.depth === 1.6 && wind.paths[0].turn === "rock") {
      for (const [, c] of active) c.minWidth = Math.max(c.minWidth ?? 0, 1160);
    }
    const space = spaceFor(wind);
    let body = group(active.map(([p, when]) => particle(row, p, space, when)));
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

    if (active[0][1].minWidth)
      when.minWidth = Math.min(...active.map(([, c]) => c.minWidth));
    body.when = when;
    groups.push(
      wind.mirror ? group([body], { base: { ux: 1, sx: -1 } }) : body,
    );
  }
  return group(groups);
}
