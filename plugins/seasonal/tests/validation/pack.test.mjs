import assert from "node:assert/strict";
import test from "node:test";
import { validate } from "../../tooling/validate.mjs";
import { neutral } from "./neutral.mjs";

const { pack: blue, images } = neutral();
const check = (p) => validate(p, images);
const rim = (p) => p.slots[0].layers[1];
const scene = (p) => p.scenes[0].layers[0];
const card = (p) => p.slots[2];
const points = (n) =>
  Array.from({ length: n }, (_, i) => [i / (n - 1), i / (n - 1)]);
const group = (sx, child) => ({
  kind: "group",
  x: 0,
  y: 0,
  base: { sx },
  children: [child],
});
const track = (field, from, to) => ({
  fields: [field],
  durationMs: 1400,
  delayMs: 120,
  loop: false,
  keys: [
    [0, 0, from],
    [1, 0, to],
  ],
});

test("all 15 drawings, both card palettes and 8 scenes coexist", () => {
  const p = structuredClone(blue);
  const slots = [
    "shell-background",
    "shell-corner",
    "shell-left",
    "shell-right",
    "chat-background",
    "chat-left",
    "chat-right",
    "sidebar-rim",
    "chat-rim",
    "chat-hang",
    "composer",
    "composer-hang",
    "avatar",
    "toast-rim",
    "toast-emblem",
  ];
  p.slots = slots.map((slot, i) => {
    const layer = structuredClone(rim(blue));
    if (slot.startsWith("shell-")) layer.when.view = "home";
    if (slot === "shell-corner") layer.anchor = [0, 1];
    else layer.fit = ["contain", "cover", "stretch", "fixed"][i % 4];
    layer.when.scheme = i % 2 ? "dark" : "light";
    return { slot, layers: [layer] };
  });
  p.slots.push(card(blue));
  p.scenes = Array.from({ length: 8 }, (_, i) => ({
    ...blue.scenes[0],
    id: `scene-${i}`,
    durationMs: i % 2 ? 10000 : 60000,
  }));
  assert.equal(check(p).nodes, 23);
  for (const item of p.slots.slice(4, -1)) {
    const { when } = item.layers[0];
    when.view = "page";
    assert.throws(() => check(p), /Invalid view/);
    delete when.view;
  }
  p.scenes.push({ ...p.scenes[0], id: "ninth" });
  assert.throws(() => check(p));
});

test("audit_seasonal_1_control: a card alone needs no images or curves, accepts opaque OKLCH and alpha zero", () => {
  const p = {
    ...blue,
    slots: [structuredClone(card(blue))],
    scenes: [],
    images: [],
    curves: [],
  };
  p.slots[0].light.tint = [1, 0.4, 359.999, 1];
  p.slots[0].dark.line = [0, 0, 0, 0];
  assert.equal(validate(p, new Map()).nodes, 0);
  p.slots = [];
  assert.throws(() => validate(p, new Map()), /Empty pack/);
});

const invalid = {
  "scene view": (p) => (scene(p).when.view = "chat"),
  "duplicate scene": (p) => p.scenes.push(p.scenes[0]),
  "short scene": (p) => (p.scenes[0].durationMs = 9999),
  "long scene": (p) => (p.scenes[0].durationMs = 60001),
  "fractional scene": (p) => (p.scenes[0].durationMs = 14000.5),
  "scene fade": (p) => (p.scenes[0].fade = 1),
  "zero max": (p) => (rim(p).when.maxHeight = 0),
  "inverted height": (p) =>
    Object.assign(rim(p).when, { minHeight: 100, maxHeight: 90 }),
  "oversize condition": (p) => (rim(p).when.minWidth = 16385),
  "unsupported scheme": (p) => (rim(p).when.scheme = "system"),
  "corner anchor": (p) => (p.slots[1].layers[0].anchor = [1, 1]),
  "extra layer": (p) => (p.slots[0].layers = Array(17).fill(rim(p))),
  "custom clock": (p) => (p.slots[3].layers[0].root.tracks[0].origin = "mount"),
  "missing palette": (p) => delete card(p).dark,
  "missing line": (p) => delete card(p).light.line,
  "CSS gradient": (p) => (card(p).light.tint = "linear-gradient(red,blue)"),
  "custom gradient": (p) =>
    (card(p).dark.line = {
      angle: 96,
      stops: [
        [0, 1],
        [72, 0],
      ],
    }),
  "custom alpha track": (p) => (card(p).tracks = []),
  "extra stops": (p) => (card(p).light.stops = []),
  "card layers": (p) => (card(p).layers = [rim(p)]),
  "color width": (p) => card(p).dark.tint.push(0),
  chroma: (p) => (card(p).light.line[1] = 0.401),
  lightness: (p) => (card(p).light.tint[0] = -0.1),
  alpha: (p) => (card(p).dark.tint[3] = 1.01),
  "card mask": (p) => (card(p).edgeFade = { rightPx: 22, belowWidth: 370 }),
  "node mask": (p) => (rim(p).root.edgeFade = { rightPx: 22, belowWidth: 370 }),
  "numeric response": (p) => (rim(p).root.response = 0.2),
  "expression response": (p) => (rim(p).root.response = "0.2+0.6*i"),
  "custom response": (p) => (rim(p).root.response = "gentler"),
  "single point": (p) => (p.curves[0] = [[0, 0]]),
  "513 points": (p) => (p.curves[0] = points(513)),
  "repeated x": (p) =>
    (p.curves[0] = [
      [0, 0],
      [0, 0.1],
      [1, 1],
    ]),
  "257 curves": (p) => (p.curves = Array(257).fill(points(2))),
  "curve index 256": (p) => {
    p.curves = Array(256).fill("linear");
    scene(p).root.tracks[0].keys[1][1] = 256;
  },
};
for (const [name, mutate] of Object.entries(invalid)) {
  test(`reject ${name}`, () => {
    const p = structuredClone(blue);
    mutate(p);
    assert.throws(() => check(p));
  });
}

test("layer edge fades, gentle response, emblem entrance and scene child opacity", () => {
  const p = structuredClone(blue);
  const corner = p.slots[1].layers[0];
  corner.edgeFade = { rightPx: 22, belowWidth: 370 };
  rim(p).edgeFade = { rightPx: 32, belowWidth: 380, mode: "shrink" };
  scene(p).edgeFade = { rightPx: 64, belowWidth: 16384, mode: "fixed" };
  scene(p).root.response = "gentle";
  scene(p).root.tracks.push(track("opacity", 0, 1));
  assert.throws(() => check(p), /Scene envelope/);
  scene(p).root = group(1, scene(p).root);
  p.slots[3].layers[0].root.tracks.push(track("ty", -5, 0));
  check(p);
});
test("reject malformed edgeFade even in conditionally hidden layers", () => {
  const p = structuredClone(blue);
  const valid = { rightPx: 22, belowWidth: 370 };
  for (const bad of [
    null,
    {},
    { rightPx: 22 },
    { belowWidth: 370 },
    { ...valid, mode: "auto" },
    { ...valid, mode: null },
    { ...valid, leftPx: 1 },
    ...[0, -1, 64.01, NaN, Infinity, "22"].map((rightPx) => ({
      ...valid,
      rightPx,
    })),
    ...[0, -1, 16384.01, NaN, Infinity, "370"].map((belowWidth) => ({
      ...valid,
      belowWidth,
    })),
  ]) {
    rim(p).edgeFade = bad;
    assert.throws(() => check(p));
  }
});

test("measured long curves through 512 points, index 255", () => {
  for (const n of [2, 309, 336, 508, 512]) {
    const p = structuredClone(blue);
    p.curves = Array(255)
      .fill("linear")
      .concat([points(n)]);
    scene(p).root.tracks[0].keys[0][1] = 255;
    check(p);
  }
});
for (const field of ["sx", "sy"]) {
  test(`${field} accepts 9.973 and both limits in poses and keys, rejects excess`, () => {
    for (const value of [9.973, 10, -10, 10.001, -10.001]) {
      for (const at of ["base", "track"]) {
        const p = structuredClone(blue);
        const root = rim(p).root;
        if (at === "base") root.base = { [field]: value };
        else root.tracks = [track(field, 1, value)];
        if (Math.abs(value) > 10) assert.throws(() => check(p));
        else assert.equal(check(p).maxScale, Math.abs(value));
      }
    }
  });
}
test("branch limit includes skew and clamped interpolated peaks, excluding unused cubic control hull", () => {
  const p = structuredClone(blue);
  const leaf = rim(p).root;
  rim(p).root = group(-8, leaf);
  leaf.base = { sy: 8 };
  assert.equal(check(p).maxScale, 64);
  leaf.base.skewX = 1;
  assert.throws(() => check(p), /Branch scale/);
  leaf.base = { sy: 10 };
  rim(p).root.base.sx = 7;
  assert.throws(() => check(p), /Branch scale/);
  delete leaf.base;
  leaf.tracks = [track("sy", 1, 6)];
  p.curves[0] = [
    [0, 0],
    [0.5, 2],
    [1, 1],
  ];
  assert.throws(() => check(p), /Branch scale/);
  rim(p).root.base.sx = 6.4;
  assert.equal(check(p).maxScale, 64);
  rim(p).root.base.sx = 7;
  p.curves[0] = [0, 2, 1, 0];
  assert.equal(check(p).maxScale, 42);
  p.curves[0] = [0, 3, 1, 3];
  assert.throws(() => check(p), /Branch scale/);
});
