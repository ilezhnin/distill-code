import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { readVisual } from "../../build/pack.mjs";
import { table } from "../../tooling/responsive-validation.mjs";
import { serializePack, validate } from "../../tooling/validate.mjs";
import { neutral } from "./neutral.mjs";
import mini from "./responsive.json" with { type: "json" };

const { pack: blue, images } = neutral();
function drawing(slot = "chat-left") {
  const layer = structuredClone(blue.slots[0].layers[0]);
  const pack = {
    ...blue,
    curves: ["linear"],
    slots: [{ slot, layers: [layer] }],
    scenes: [],
  };
  return { pack, layer, root: layer.root, check: () => validate(pack, images) };
}

test("audit_seasonal_9_regression", () => {
  for (const termsFirst of [false, true]) {
    const { layout, row } = table({ termsFirst });
    const range = [0, 16384];
    const terms = [["width", 1]];
    const first = row(terms);
    assert.equal(first, 0);
    assert.equal(row(terms, range), first);
    const next = [[first, 0.5]];
    const when = { minWidth: 300 };
    assert.equal(row(next, range, 2, when), 1);
    assert.equal(row(next, range, 2, when), 1);
    assert.equal(
      JSON.stringify(layout),
      JSON.stringify(
        termsFirst
          ? [
              { terms, range },
              { terms: next, range, bias: 2, when },
            ]
          : [
              { range, terms },
              { range, terms: next, bias: 2, when },
            ],
      ),
    );
  }
});

test("legacy layout accepts inclusive limits and keeps the compiler input intact", () => {
  const { pack, layer, root, check } = drawing();
  layer.when = { minWidth: 0, maxWidth: 16384, minHeight: 16384 };
  root.x = -8192;
  root.y = 8192;
  root.pivot = [8192, -8192];
  root.base = { tx: 8192, ty: -8192, dy: 8192, ux: 4, uy: -4 };
  const before = structuredClone(pack);
  const stats = check();
  assert.deepEqual(pack, before);
  assert.equal(stats.bytes, Buffer.byteLength(JSON.stringify(pack)));
  assert.equal(stats.nodes, 1);
  assert.equal(stats.pixels, 96 * 48);
});

test("legacy numeric layout fields remain bounded on a hidden layer", () => {
  for (const invalid of [
    -8192.01,
    8192.01,
    NaN,
    Infinity,
    -Infinity,
    null,
    "1",
    true,
  ]) {
    for (const field of ["x", "y", "pivot", "tx", "ty", "dy"]) {
      const { layer, root, check } = drawing();
      layer.when.minWidth = 16384;
      if (field === "pivot") root.pivot = [0, invalid];
      else if (field === "x" || field === "y") root[field] = invalid;
      else root.base = { [field]: invalid };
      assert.throws(check, `${field}: ${invalid}`);
    }
  }
});

const tile = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4////fwAJ+wP9KobjigAAAABJRU5ErkJggg==",
  "base64",
);
const checkMini = (pack) => validate(pack, new Map([["tile", tile]]));

test("shared chat, Home and corner fixture counts hidden descendants and resources once", () => {
  const before = structuredClone(mini);
  const stats = checkMini(mini);
  assert.deepEqual(mini, before);
  assert.equal(stats.nodes, 4);
  assert.equal(stats.depth, 2);
  assert.equal(stats.tracks, 1);
  assert.equal(stats.samples, 2);
  assert.equal(stats.layoutRows, 8);
  assert.equal(stats.layoutTerms, 11);
  assert.equal(stats.maxScale, 10);
  assert.equal(stats.pixels, 1);
  assert.equal(stats.encoded, tile.length);
  assert.equal(stats.bytes, Buffer.byteLength(JSON.stringify(mini)));
  for (const bias of [0.29, 0.290001]) {
    const p = structuredClone(mini);
    p.slots[1].layers[0].layout[2] = { range: [0, 1], bias, terms: [] };
    p.slots[2].layers[0].root.when = {
      minViewportHeight: 600,
      maxViewportHeight: 800,
    };
    checkMini(p);
  }
});

test("bounded tables count repeated terms and repeated hidden layers, including unused rows", () => {
  const { pack, layer, root, check } = drawing();
  layer.when = { minViewportHeight: 16384 };
  layer.layout = Array.from({ length: 512 }, (_, i) => ({
    range: [0, 0],
    terms: Array(4).fill([i ? i - 1 : "height", 16384]),
    bias: -16384,
  }));
  root.bind = { x: 511 };
  pack.slots[0].layers = Array(8).fill(layer);
  const stats = check();
  assert.equal(stats.nodes, 8);
  assert.equal(stats.layoutRows, 4096);
  assert.equal(stats.layoutTerms, 16384);
  const one = {
    ...layer,
    layout: [{ range: [0, 0], terms: [] }],
    root: { ...root, bind: { x: 0 } },
  };
  pack.slots[0].layers.push(one);
  assert.throws(check, /Layout budget/);
  pack.slots[0].layers = [layer];
  layer.layout.push(one.layout[0]);
  assert.throws(check);
});

test("all condition axes and sources, gates and both signs at the bounds", () => {
  const { layer, root, check } = drawing("shell-background");
  const when = {
    scheme: "light",
    view: "home",
    clear: false,
    minWidth: 0,
    maxWidth: 16384,
    minHeight: 0,
    maxHeight: 16384,
    minViewportWidth: 1539.99,
    maxViewportWidth: 1540,
    minViewportHeight: 0,
    maxViewportHeight: 16384,
  };
  layer.when = when;
  root.when = when;
  layer.layout = [
    {
      range: [-16384, 16384],
      terms: [
        ["width", 16384],
        ["height", -16384],
        ["viewportWidth", 0],
        ["viewportHeight", 1],
      ],
      bias: 16384,
      when,
    },
    {
      range: [-8192, 8192],
      terms: [
        ["insetLeft", 1],
        ["availableWidth", 1],
        ["availableHeight", 1],
        [0, 1],
      ],
    },
    { range: [-10, 10], terms: [] },
  ];
  root.bind = {
    x: 1,
    y: 1,
    pivotX: 1,
    pivotY: 1,
    sx: 2,
    sy: 2,
    txGain: 1,
    tyGain: 1,
    above: [0, -16384],
  };
  root.base = { tx: 1, ty: -1 };
  assert.equal(check().maxScale, 10);
  root.bind.above[1] = 16384;
  layer.layout.push({ range: [-16384, 16384], terms: [] });
  check();
});

const invalid = {
  "empty layout": (l) => (l.layout = []),
  "null layout": (l) => (l.layout = null),
  "missing table": (l) => delete l.layout,
  "empty binding": (l) => (l.root.bind = {}),
  "null binding": (l) => (l.root.bind = null),
  "unknown target": (l) => (l.root.bind.width = 0),
  "invalid literal under binding": (l) => (l.root.x = 8193),
  "nested row": (l) => (l.layout[1].terms[0][0] = l.layout[0]),
  "forward reference": (l) => (l.layout[1].terms[0][0] = 2),
  "self reference": (l) => (l.layout[1].terms[0][0] = 1),
  "unknown source": (l) => (l.layout[0].terms[0][0] = "width.value"),
  "CSS expression": (l) => (l.layout[0].bias = "calc(100% - 12px)"),
  "extra row field": (l) => (l.layout[0].expression = "1"),
  "missing terms": (l) => delete l.layout[0].terms,
  "five terms": (l) => (l.layout[0].terms = Array(5).fill(["width", 1])),
  "short tuple": (l) => (l.layout[0].terms = [["width"]]),
  "long tuple": (l) => (l.layout[0].terms = [["width", 1, 1]]),
  "reversed range": (l) => (l.layout[0].range = [1, 0]),
  "gated range": (l) => l.layout.push({ range: [1, 2], terms: [], when: {} }),
  "unused invalid range": (l) =>
    l.layout.push({ range: [-16385, 1], terms: [] }),
  "long range": (l) => (l.layout[0].range = [0, 0, 1]),
  "bad above reference": (l) => (l.root.bind.above = [5, 0]),
  "bad above tuple": (l) => (l.root.bind.above = [0]),
  "long above tuple": (l) => (l.root.bind.above = [0, 1, 2]),
  "x range": (l) => (l.layout[3].range = [0, 8193]),
  "sx range": (l) => (l.layout[4].range = [-10, 10.001]),
  "base collision": (l) => (l.root.children[0].base = { sx: 1 }),
  "track collision": (l) =>
    (l.root.children[0].tracks = [{ ...l.root.tracks[0], fields: ["sx"] }]),
  "gain times final key": (l) => (l.root.tracks[0].keys[1][2] = 1.001),
  "gain times base": (l) => (l.root.base.tx = 1.001),
  "missing hidden image": (l) => (l.root.children[0].image = "absent"),
  "unknown hidden curve": (l) => (l.root.tracks[0].keys[1][1] = 1),
  "broken hidden crop": (l) => (l.root.children[0].source[2] = 2),
};
for (const [name, mutate] of Object.entries(invalid)) {
  test(`reject hidden responsive layer with ${name}`, () => {
    const p = structuredClone(mini);
    const layer = p.slots[0].layers[0];
    layer.when.maxHeight = 1;
    layer.root.when.minHeight = 16384;
    mutate(layer);
    assert.throws(() => checkMini(p));
  });
}

test("reject cross-layer binding even if an earlier layer has that row", () => {
  const p = structuredClone(mini);
  p.slots[1].layers[0].root.bind.x = 3;
  assert.throws(() => checkMini(p), /Invalid layout reference/);
});

test("references are safe nonnegative integers and constants are finite and bounded", () => {
  const { layer, root, check } = drawing();
  for (const bad of [
    -1,
    0.5,
    "0",
    Number.MAX_SAFE_INTEGER + 1,
    Infinity,
    NaN,
    null,
    true,
  ]) {
    layer.layout = [
      { range: [0, 0], terms: [] },
      { range: [0, 0], terms: [[bad, 1]] },
    ];
    assert.throws(check);
    layer.layout.pop();
    root.bind = { y: bad };
    assert.throws(check);
    root.bind = { above: [bad, 1] };
    assert.throws(check);
    delete root.bind;
  }
  for (const bad of [
    16385,
    -16384.01,
    NaN,
    -Infinity,
    Infinity,
    null,
    false,
    "1",
  ]) {
    layer.layout = [{ range: [0, 0], terms: [["width", bad]] }];
    assert.throws(check);
    layer.layout = [{ range: [0, 0], terms: [], bias: bad }];
    assert.throws(check);
    layer.layout = [{ range: [bad, bad], terms: [] }];
    assert.throws(check);
    layer.layout = [{ range: [0, 0], terms: [] }];
    root.bind = { above: [0, bad] };
    assert.throws(check);
    delete root.bind;
  }
});

test("the same closed condition applies to layers, rows and nodes", () => {
  for (const when of [
    null,
    { clear: false },
    { clear: true },
    { view: "chat" },
    { minViewportWidth: 1, maxViewportWidth: 1 },
    { maxViewportHeight: 0 },
    { minViewportHeight: 10, maxViewportHeight: 9 },
    { minViewportHeight: -1 },
    { minViewportWidth: 16384.001 },
    { maxViewportWidth: Infinity },
    { maxViewportHeight: NaN },
    { minWidth: "2" },
    { maxHeight: null },
    { minClearance: 1 },
    { scheme: "mobile" },
  ]) {
    const { layer, root, check } = drawing("chat-background");
    const row = { range: [0, 0], terms: [] };
    layer.layout = [row];
    for (const target of [layer, row, root]) {
      target.when = when;
      assert.throws(check, JSON.stringify(when));
      target.when = {};
    }
  }
  const { layer, check } = drawing("shell-background");
  for (const clear of [0, 1, "true", null]) {
    layer.when = { clear };
    assert.throws(check);
  }
});

test("scenes, cards and shell-corner placement keep their restrictions", () => {
  for (const mutate of [
    (l) => (l.when.maxViewportWidth = 1540),
    (l) => (l.when.minViewportHeight = 100),
    (l) => (l.layout = [{ range: [0, 1], terms: [] }]),
    (l) => (l.root.when = {}),
    (l) => (l.root.bind = { y: 0 }),
    (l) =>
      (l.root = {
        kind: "group",
        x: 0,
        y: 0,
        children: [{ ...l.root, when: {} }],
      }),
  ]) {
    const p = structuredClone(blue);
    mutate(p.scenes[0].layers[0]);
    assert.throws(() => validate(p, images));
  }
  const p = structuredClone(blue);
  p.slots[2].layout = [{ range: [0, 0], terms: [] }];
  assert.throws(() => validate(p, images));
  const corner = structuredClone(mini);
  corner.slots[2].layers[0].fit = "contain";
  assert.throws(() => checkMini(corner), /Corner placement/);
});

test("use absolute declared extrema for gains, positions, pivots and scales", () => {
  for (const target of [
    "x",
    "y",
    "pivotX",
    "pivotY",
    "txGain",
    "tyGain",
    "sx",
    "sy",
  ]) {
    const { layer, root, check } = drawing();
    root.bind = { [target]: 0 };
    const max = target === "sx" || target === "sy" ? 10 : 8192;
    layer.layout = [{ range: [-max, max], terms: [] }];
    check();
    layer.layout[0].range = [-max - 0.001, 0];
    assert.throws(check, /Binding range/);
  }
  const { layer, root, check } = drawing();
  layer.layout = [{ range: [-4096, 1], terms: [] }];
  root.bind = { tyGain: 0 };
  root.base = { ty: -2 };
  root.tracks = [
    {
      fields: ["tx", "ty"],
      durationMs: 100,
      delayMs: 0,
      loop: true,
      keys: [
        [0, 0, 8192, 2],
        [1, 0, 0, -2],
      ],
    },
  ];
  check();
  root.base.ty = -2.001;
  assert.throws(check, /Base gain/);
  root.base.ty = 0;
  root.tracks[0].keys[0][3] = -2.001;
  assert.throws(check, /Key gain/);
});

test("bound scales include zero, skew and interpolated child extrema in branch budget", () => {
  const { pack, layer, root: child, check } = drawing();
  const row = { range: [-8, 8], terms: [] };
  layer.layout = [row];
  layer.root = {
    kind: "group",
    x: 0,
    y: 0,
    bind: { sy: 0 },
    children: [child],
    when: { maxHeight: 100 },
  };
  child.when = { minHeight: 100 };
  child.base = { sx: 8 };
  assert.equal(check().maxScale, 64);
  child.base.skewX = 1;
  assert.throws(check, /Branch scale/);
  row.range = [-10, 0];
  child.base = { sx: 7 };
  assert.throws(check, /Branch scale/);
  row.range = [-7, 1];
  delete child.base;
  pack.curves = [
    [
      [0, 0],
      [0.5, 2],
      [1, 1],
    ],
  ];
  child.tracks = [
    {
      fields: ["sx"],
      durationMs: 100,
      delayMs: 0,
      loop: true,
      keys: [
        [0, 0, 1],
        [1, 0, 6],
      ],
    },
  ];
  assert.throws(check, /Branch scale/);
  row.range = [0, 0];
  layer.root.bind.sx = 0;
  assert.equal(check().maxScale, 0);
});

function millionValues() {
  const { pack, layer, root, check } = drawing();
  const offsets = Array.from({ length: 512 }, (_, i) =>
    i === 511 ? 1 : i / 1000,
  );
  pack.curves = Array(256).fill(offsets.map((t) => [t, 0]));
  const track = {
    fields: ["tx", "ty", "dy"],
    durationMs: 100,
    delayMs: 0,
    loop: true,
    keys: offsets.map((t) => [t, 0, 0, 0, 0]),
  };
  layer.layout = Array.from({ length: 512 }, (_, i) => ({
    range: [0, 0],
    terms: Array(4).fill([i ? 0 : "width", 0]),
    when: { minWidth: 0 },
  }));
  const picture = {
    ...root,
    bind: {
      x: 0,
      y: 0,
      pivotX: 0,
      pivotY: 0,
      sx: 0,
      sy: 0,
      txGain: 0,
      tyGain: 0,
      above: [0, 0],
    },
    pivot: [0, 0],
    appear: [0, 0],
    face: "both",
    when: { minWidth: 0 },
  };
  const group = (children) => ({ kind: "group", x: 0, y: 0, children });
  layer.root = group(
    Array.from({ length: 4 }, (_, i) =>
      group([
        ...Array(4).fill({ ...picture, tracks: [track] }),
        ...Array(i ? 123 : 122).fill(picture),
      ]),
    ),
  );
  pack.slots[0].layers = Array(8).fill(layer);
  // With no bias the repeated shapes serialize to 999927 values. Add
  // one scalar per row on just the first layer to reach the exact limit.
  const rows = structuredClone(layer.layout);
  pack.slots[0].layers[0] = { ...layer, layout: rows };
  for (const row of rows.slice(0, 73)) row.bias = 0;
  return { pack, rows, check };
}

test("one million JSON values include layout terms even when the byte budget fits", () => {
  const { pack, rows, check } = millionValues();
  assert.equal(check().nodes, 4096);
  rows[73].bias = 0;
  assert(Buffer.byteLength(JSON.stringify(pack)) < 4194304);
  assert.throws(check, /JSON value budget/);
});

function withCues(t, id, headroom) {
  const { pack, rows } = millionValues();
  pack.id = id;
  for (const row of rows.slice(0, headroom)) delete row.bias;
  const root = mkdtempSync(join(tmpdir(), "visual-"));
  t.after(() => rmSync(root, { recursive: true }));
  const dir = join(root, "decorations/paper/packs");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${id}.json`), JSON.stringify(pack));
  return readVisual(root, id, images);
}

test("audit_seasonal_2_regression", (t) => {
  assert.throws(() => withCues(t, "sakura", 0), /JSON value budget/);
  assert.throws(() => withCues(t, "w-ambient", 3), /JSON value budget/);
});

test("audit_seasonal_2_control", (t) => {
  const text = "\u00e9".repeat(2097151);
  assert.equal(serializePack(text).length, 4194304);
  assert.throws(() => serializePack(`${text}x`), /Pack size/);
  for (const [id, spare] of [
    ["sakura", 3],
    ["w-ambient", 4],
  ]) {
    const { content, stats } = withCues(t, id, spare);
    assert.equal(stats.bytes, content.length);
    let count = 0;
    JSON.parse(content, (_, value) => {
      count++;
      return value;
    });
    assert.equal(count, 1000000);
  }
});
