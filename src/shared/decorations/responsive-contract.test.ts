import { describe, expect, it } from "vitest";
import { parsePack } from "./contract";

const tile = {
  kind: "image",
  image: "tile",
  source: [0, 0, 1, 1],
  width: 1,
  height: 1,
  x: 0,
  y: 0,
};
const layer = {
  when: {},
  width: 430,
  height: 150,
  fit: "fixed",
  anchor: [0, 1],
  root: tile,
};
const pack = {
  format: "DecorationPack/1",
  id: "mini",
  images: [{ id: "tile", width: 1, height: 1 }],
  curves: ["linear"],
  slots: [{ slot: "shell-background", layers: [layer] }],
  scenes: [],
  completion: null,
};

function withLayers(...layers: object[]) {
  return { ...pack, slots: [{ slot: "shell-background", layers }] };
}

function group(children: object[]) {
  return { kind: "group", x: 0, y: 0, children };
}

function accept(value: object) {
  expect(parsePack(value, "mini")).toEqual(value);
}

function reject(value: object) {
  expect(() => parsePack(value, "mini")).toThrow();
}

describe("hidden layer budgets", () => {
  function tree(count: number) {
    // One root, four groups, and the remaining nodes are pictures.
    const full = group(Array(128).fill(tile));
    const last = group(Array(count - 5 - 3 * 128).fill(tile));
    return {
      ...layer,
      when: { minWidth: 16384 },
      root: group([full, full, full, last]),
    };
  }

  it("counts every node in a layer and across slots and scenes", () => {
    const full = tree(512);
    accept(withLayers(full));
    reject(withLayers(tree(513)));
    const slots = withLayers(...Array(7).fill(full));
    const scene = { id: "pass", durationMs: 10000, layers: [full] };
    accept({ ...slots, scenes: [scene] });
    reject({ ...slots, scenes: [{ ...scene, layers: [full, layer] }] });
  });

  it("checks image use and pixel totals even when every layer is hidden", () => {
    const images = ["a", "b", "c"].map((id) => ({
      id,
      width: 4096,
      height: 2048,
    }));
    function referenced(entries: typeof images) {
      return {
        ...withLayers({
          ...layer,
          when: { minWidth: 16384 },
          root: group(entries.map(({ id }) => ({ ...tile, image: id }))),
        }),
        images: entries,
      };
    }
    accept(referenced(images));
    reject(referenced([...images, pack.images[0]]));
    reject(referenced([{ ...images[0], height: 2049 }]));
    reject({ ...referenced(images), images: images.slice(1) });
    reject({ ...referenced(images.slice(1)), images });
  });
});

const constant = { range: [0, 0], terms: [] };
const hidden = { minWidth: 16384 };
function table(layout: unknown, root: object = tile) {
  return withLayers({ ...layer, when: hidden, layout, root });
}

function bound(bind: unknown, range = [-1, 1], changes: object = {}) {
  return table([{ ...constant, range }], { ...tile, bind, ...changes });
}

describe("drawing conditions", () => {
  const viewport = {
    minViewportWidth: 0,
    maxViewportWidth: 1539.99,
    minViewportHeight: 600,
    maxViewportHeight: 16384,
  };
  const atEachLevel = (when: unknown) => [
    { ...layer, when },
    { ...layer, layout: [{ ...constant, when }] },
    { ...layer, root: { ...group([tile]), when } },
    { ...layer, root: group([{ ...tile, when }]) },
  ];
  it("keeps conditions on layers, rows, groups and pictures", () => {
    for (const clear of [true, false]) {
      accept(withLayers(...atEachLevel({ ...viewport, view: "home", clear })));
    }
    accept(withLayers(...atEachLevel({})));
    accept(withLayers(...atEachLevel({ minViewportWidth: 16384 })));
  });

  it.each([
    null,
    { clear: 1 },
    { clear: null },
    { minViewportHeight: -0.01 },
    { maxViewportWidth: 0 },
    { maxViewportHeight: 16384.1 },
    { minViewportWidth: 1540, maxViewportWidth: 1540 },
    { minViewportHeight: 800, maxViewportHeight: 600 },
    { minViewportWidth: "960" },
    { maxViewportWidth: Infinity },
    { viewport: 1540 },
  ])("rejects invalid conditions %j everywhere", (when) => {
    for (const entry of atEachLevel(when)) reject(withLayers(entry));
  });

  it("checks the actual containing slot for nested conditions", () => {
    for (const slot of ["shell-corner", "shell-left", "chat-background"]) {
      const draw = (entry: object) => ({
        ...pack,
        slots: [{ slot, layers: [entry] }],
      });
      for (const entry of atEachLevel(viewport)) accept(draw(entry));
      for (const entry of atEachLevel({ clear: false })) reject(draw(entry));
      for (const entry of atEachLevel({ view: "chat" })) {
        if (slot === "chat-background") reject(draw(entry));
        else accept(draw(entry));
      }
    }
  });

  it("keeps the original scene and card shapes", () => {
    for (const entry of [
      ...atEachLevel(viewport),
      { ...layer, layout: [constant] },
      { ...layer, root: group([{ ...tile, when: {} }]) },
    ]) {
      reject({
        ...pack,
        scenes: [{ id: "pass", durationMs: 10000, layers: [entry] }],
      });
    }
    const palette = { line: [1, 0, 0, 1], tint: [0, 0, 0, 1] };
    const card = { slot: "toast-card", light: palette, dark: palette };
    accept({ ...pack, slots: [...pack.slots, card] });
    reject({
      ...pack,
      slots: [...pack.slots, { ...card, layout: [constant] }],
    });
  });
});

describe("layer-local layout", () => {
  it("keeps every source, signed bounds, repeated terms and backward references", () => {
    accept(
      table(
        [
          {
            range: [-16384, 16384],
            bias: 16384,
            terms: [
              ["width", -16384],
              ["height", 16384],
              ["viewportWidth", 1],
              ["viewportHeight", 0.25],
            ],
          },
          {
            range: [0, 1],
            when: {},
            bias: -16384,
            terms: [
              ["insetLeft", 1],
              ["availableWidth", 1],
              ["availableHeight", 1],
              [0, -1],
            ],
          },
          {
            range: [1, 1],
            terms: [
              [1, 1],
              [1, 1],
            ],
          },
        ],
        { ...tile, bind: { above: [0, -16384], x: 2 } },
      ),
    );
  });

  it("bounds table and pack cost even for hidden layers", () => {
    const layout = Array.from({ length: 512 }, (_, i) => ({
      ...constant,
      terms: Array(4).fill([i ? i - 1 : "width", 1]),
    }));
    const full = {
      ...layer,
      when: hidden,
      layout,
      root: { ...tile, bind: { y: 511 } },
    };
    const layers = Array(8).fill(full);
    accept(withLayers(...layers));
    reject(withLayers(...layers, { ...layer, layout: [constant] }));
    reject(table([...layout, constant]));
    reject(table(layout, { ...tile, bind: { above: [512, 0] } }));
    reject(withLayers(full, { ...full, layout: [constant] }));
  });

  it.each(
    [
      null,
      [],
      [null],
      [{}],
      [{ range: [0, 0] }],
      [{ terms: [] }],
      [{ ...constant, extra: 1 }],
      [{ ...constant, bias: null }],
      [{ ...constant, bias: -16385 }],
      [{ ...constant, bias: NaN }],
      [{ ...constant, range: [2, 1] }],
      [{ ...constant, range: [0, 16385] }],
      [{ ...constant, range: [0] }],
      [{ ...constant, range: [0, 1, 2] }],
      [{ ...constant, range: [1, 2], when: {} }],
      [{ ...constant, range: [-2, -1], when: hidden }],
      [{ ...constant, terms: Array(5).fill(["height", 1]) }],
    ].map((layout) => ({ layout })),
  )("rejects malformed or unused rows $layout", ({ layout }) => {
    reject(table(layout));
  });

  it.each(
    [
      ["width"],
      ["width", 1, 0],
      ["width", 16385],
      ["width", -Infinity],
      ["height", "1px"],
      ["time", 1],
      [constant, 1],
      ["0", 1],
      [-1, 1],
      [0.5, 1],
      [0, 1],
      [1, 1],
    ].map((term) => ({ term })),
  )("rejects invalid first-row term $term", ({ term }) => {
    reject(table([{ ...constant, terms: [term] }, constant]));
  });
});

describe("node bindings", () => {
  it("rejects unknown pose keys before record parsing can drop them", () => {
    const base = JSON.parse('{"__proto__":1,"tx":1}');
    reject(bound({ txGain: 0 }, [-1, 1], { base }));
  });

  it("requires a local table and validates literal coordinates too", () => {
    reject(withLayers({ ...layer, root: { ...tile, bind: { x: 0 } } }));
    reject(bound({ x: 0 }, [0, 0], { x: 8193 }));
    reject(bound({ pivotX: 0 }, [0, 0], { pivot: [-8193, 0] }));
    accept(
      bound(
        {
          x: 0,
          y: 0,
          pivotX: 0,
          pivotY: 0,
          txGain: 0,
          tyGain: 0,
          above: [0, 16384],
        },
        [-8192, 8192],
      ),
    );
  });

  it.each([
    null,
    {},
    { zoom: 0 },
    { x: -1 },
    { x: 0.5 },
    { x: 1 },
    { x: "0" },
    { y: null },
    { y: "calc(100%)" },
    { above: [0] },
    { above: [0, 1, 2] },
    { above: [1, 0] },
    { above: [0, -16385] },
    { above: [0, Infinity] },
  ])("rejects invalid bind %j", (bind) => reject(bound(bind)));

  it.each([
    "x",
    "y",
    "pivotX",
    "pivotY",
    "txGain",
    "tyGain",
  ])("checks both %s endpoints", (field) => {
    reject(bound({ [field]: 0 }, [-8193, 0]));
    reject(bound({ [field]: 0 }, [0, 8193]));
  });

  function track(field: string, value: number) {
    return {
      fields: [field],
      durationMs: 1000,
      delayMs: 0,
      loop: true,
      keys: [
        [0, 0, 1],
        [1, 0, value],
      ],
    };
  }

  it.each([
    "tx",
    "ty",
  ])("bounds every %s key and base before and after gain", (field) => {
    const bind = { [`${field}Gain`]: 0 };
    for (const range of [
      [0, 8192],
      [-8192, 0],
    ]) {
      accept(
        bound(bind, range, {
          base: { [field]: -1 },
          tracks: [track(field, 1)],
        }),
      );
      reject(bound(bind, range, { base: { [field]: 1.001 } }));
      reject(bound(bind, range, { tracks: [track(field, -1.001)] }));
    }
    reject(bound(bind, [0, 0], { tracks: [track(field, 8193)] }));
  });

  it.each(["sx", "sy"])("reserves a bound %s axis for one writer", (field) => {
    const bind = { [field]: 0 };
    accept(bound(bind, [-10, 10]));
    reject(bound(bind, [-10, 10.001]));
    reject(bound(bind, [-10.001, 10]));
    reject(bound(bind, [0, 1], { base: { [field]: 1 } }));
    reject(bound(bind, [0, 1], { tracks: [track(field, 1)] }));
  });

  it("uses declared scale extrema with child easing and skew even across mutually exclusive gates", () => {
    const nested = (scale: number, child: object) =>
      table([{ ...constant, range: [-scale, scale] }], {
        ...group([{ ...tile, ...child, when: { scheme: "light" } }]),
        when: { scheme: "dark" },
        bind: { sx: 0 },
      });
    accept(nested(8, { base: { sy: 8 } }));
    reject(nested(10, { base: { sy: 7 } }));
    reject(nested(8, { base: { sy: 8, skewX: 1 } }));
    const overshoot = (scale: number) => ({
      ...nested(scale, { tracks: [track("sy", 6)] }),
      curves: [
        [
          [0, 0],
          [0.5, 2],
          [1, 1],
        ],
      ],
    });
    accept(overshoot(6));
    reject(overshoot(7));
  });
});
