import { expect, it } from "vitest";
import type { Layer, Picture, Row, Track } from "../contract";
import { type Box, drawing, matches, type Tables } from "./layout";
import { sample } from "./motion";

const canvas = document.createElement("canvas");
const box: Box = {
  width: 1204,
  height: 285,
  rise: 0,
  scheme: "light",
  viewportWidth: 1539.99,
  viewportHeight: 600,
};
const tile: Picture = {
  kind: "image",
  image: "tile",
  source: [0, 0, 1, 1],
  width: 1,
  height: 1,
  x: 0,
  y: 0,
};
const track: Track = {
  fields: ["tx"],
  durationMs: 1000,
  delayMs: 0,
  loop: true,
  keys: [
    [0, 0, 0],
    [1, 0, 1],
  ],
};
const layer: Layer = {
  when: { minWidth: 960 },
  width: 1,
  height: 1,
  fit: "fixed",
  anchor: [0, 0],
  layout: [
    { range: [0, 8192], bias: -154.8, terms: [["width", 0.18]] },
    {
      range: [0, 8192],
      terms: [
        [0, 1],
        ["height", -0.216],
      ],
    },
    {
      range: [0, 8192],
      terms: [
        [0, 1],
        [1, -1],
      ],
    },
    { range: [-8192, 0], terms: [[2, -0.5]] },
    { range: [-10, 10], bias: 1, terms: [[2, -0.01]] },
  ],
  root: {
    kind: "group",
    x: 0,
    y: 0,
    when: { minHeight: 40 },
    base: { ux: 0.5, tx: 0.25 },
    bind: { x: 3, txGain: 2 },
    tracks: [track],
    children: [{ ...tile, bind: { pivotY: 3, sx: 4 } }],
  },
};

it("resolves layout once per identical placement, retaining phase across the height pivot", () => {
  const tables: Tables = { current: new Map() };
  const { root } = layer;
  if (root.kind !== "group") throw new Error("Missing group");
  for (const [height, start] of [
    [285, 571.22],
    [286, 571.112],
    [287, 571.04],
    [285, 571.22],
  ]) {
    const d = drawing(
      canvas,
      "chat-background",
      { ...box, height },
      [layer],
      1,
      tables,
    );
    expect(d.nodes).toBe(2);
    const bound = d.visible.get(root);
    function position(time: number | null) {
      const pose = sample(root, ["linear"], time, bound);
      return (bound?.x ?? root.x) + (pose.tx ?? 0) + (pose.ux ?? 0) * box.width;
    }
    expect(position(0)).toBeCloseTo(start, 9);
    expect(position(500)).toBeCloseTo(602, 9);
    if (height === 285) {
      expect(position(null)).toBeCloseTo(586.61, 9);
      const child = root.children[0];
      const values = d.visible.get(child);
      expect(values?.pivotY).toBeCloseTo(-30.78, 9);
      expect(sample(child, [], null, values).sx).toBeCloseTo(0.3844, 9);
    }
  }
  expect([...tables.current.values()].map((cache) => cache.size)).toEqual([3]);
  const refresh: Tables = { current: new Map(), previous: tables.current };
  drawing(canvas, "chat-background", box, [layer], 1, refresh);
  const [reused] = [...refresh.current.values()];
  expect(reused.size).toBe(1);
  expect([...reused.values()][0]).toBe(
    [...tables.current.values()][0].values().next().value,
  );
  expect(root.base).toEqual({ ux: 0.5, tx: 0.25 });
  expect(track.keys[1]).toEqual([1, 0, 1]);
});

it("applies translation gain before clamping overshoot, including negative and zero gains", () => {
  const node: Picture = {
    ...tile,
    base: { tx: 3, ty: -4, uy: 0.5 },
    tracks: [
      {
        ...track,
        fields: ["tx", "ty"],
        keys: [
          [0, 0, 0, 0],
          [1, 0, 8000, 4000],
        ],
      },
    ],
  };
  const gain = { txGain: -0.5, tyGain: 2 };
  expect(sample(node, [], null, gain)).toEqual({ tx: -1.5, ty: -8, uy: 0.5 });
  expect(
    sample(
      node,
      [
        [
          [0, 0],
          [0.5, 2],
          [1, 1],
        ],
      ],
      500,
      gain,
    ),
  ).toEqual({ tx: -8000, ty: 8192, uy: 0.5 });
  expect(sample(node, ["linear"], 1500, { txGain: 0, tyGain: 0 })).toEqual({
    tx: 0,
    ty: 0,
    uy: 0.5,
  });
});

it("prunes hidden subtrees before demand, admission and scheduling, even below a loop", () => {
  const hidden = drawing(
    canvas,
    "chat-background",
    { ...box, height: 39.99 },
    [layer],
    1,
  );
  expect(hidden).toMatchObject({ nodes: 0, images: new Set(), until: 0 });
  const gate = (bias: number) => {
    const parent: Layer = {
      ...layer,
      layout: [{ range: [0, 1], terms: [], bias }],
      root: {
        kind: "group",
        x: 0,
        y: 0,
        tracks: [track],
        children: [
          { ...tile, bind: { above: [0, 0.29] } },
          { ...tile, image: "other", when: { minViewportWidth: 1540 } },
        ],
      },
    };
    return drawing(canvas, "chat-background", box, [parent], 1);
  };
  expect(gate(0.29)).toMatchObject({ nodes: 0, images: new Set(), until: 0 });
  expect(gate(0.290001)).toMatchObject({
    nodes: 2,
    images: new Set(["tile"]),
    until: Infinity,
  });
});

it("keeps viewport tests separate from strip clearance, including fractional boundaries", () => {
  const corner: Layer = {
    ...layer,
    width: 430,
    height: 150,
    anchor: [0, 1],
    when: {
      view: "chat",
      maxViewportWidth: 1540,
      minViewportHeight: 600,
      maxViewportHeight: 800,
    },
  };
  for (const width of [300, 430]) {
    const strip: Box = { ...box, width, height: 163, view: "chat" };
    const show = (changes: Partial<Box>) =>
      matches(corner, { ...strip, ...changes }, "shell-corner");
    expect(show({})).toBe(true);
    expect(show({ height: 162 })).toBe(false);
    expect(show({ viewportWidth: 1540 })).toBe(false);
    expect(
      [599, 600, 799, 800].map((viewportHeight) => show({ viewportHeight })),
    ).toEqual([false, true, true, false]);
  }
});

it("uses measured available space and zeroes gated rows without intermediate saturation", () => {
  const rows: Row[] = [
    { range: [0, 8192], terms: [["insetLeft", 1]] },
    {
      range: [0, 122],
      when: { clear: true, minHeight: 980, maxWidth: 1600 },
      bias: 720,
      terms: [["width", -0.45]],
    },
    {
      range: [0, 1],
      bias: -1.0787878787878789,
      terms: [
        ["availableWidth", 1 / 660],
        [1, 1 / 330],
      ],
    },
    {
      range: [0, 10],
      terms: [
        ["availableHeight", 1],
        ["height", -1],
        [0, 0.01],
      ],
    },
  ];
  const home: Layer = {
    ...layer,
    layout: rows,
    root: { ...tile, width: 330, bind: { x: 0, sx: 2, pivotX: 3 } },
  };
  const measure = (changes: Partial<Box>) =>
    drawing(
      canvas,
      "shell-background",
      {
        ...box,
        view: "home",
        height: 1060,
        width: 1440,
        availableHeight: 1060,
        availableWidth: 1228,
        insetLeft: 212,
        clear: true,
        ...changes,
      },
      [home],
      1,
    ).visible.get(home.root);
  expect(measure({})).toMatchObject({ x: 212, pivotX: 2.12 });
  expect(measure({})?.sx).toBeCloseTo(1, 9);
  expect(measure({ clear: false })?.sx).toBeCloseTo(258 / 330, 9);
  expect(measure({ width: 1600, insetLeft: 372 })?.sx).toBeCloseTo(
    258 / 330,
    9,
  );
  expect(() => measure({ insetLeft: undefined })).toThrow();
  expect(() => measure({ clear: undefined })).toThrow();
  expect(() => measure({ availableHeight: Infinity })).toThrow();
});
