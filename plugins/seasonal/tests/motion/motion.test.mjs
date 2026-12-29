import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { chromium } from "playwright-core";
import { mapTrack } from "../../tooling/motion.mjs";
import { addForeground } from "../../tooling/occasions/foreground.mjs";
import { field } from "../../tooling/occasions/shard-e/field.mjs";
import { checkScene } from "../occasions/shard-e/compare.mjs";
import { collect } from "../../tooling/paper.mjs";

const timing = {
  duration: 100.5,
  delay: -0.5,
  direction: "alternate-reverse",
  fill: "none",
  loop: true,
};

test("ordered lists retain their axes, values, directed time and offsets", () => {
  for (const [list, fields] of [
    ["scaleX", "sx"],
    ["scaleY", "sy"],
    ["turn sx sy translateY", "angle sx sy dy"],
    ["rotateX rotateY rotateX", "tiltX turnY innerX"],
    ["skewX scaleY", "skewX sy"],
    ["rotate scaleX scaleY", "angle sx sy"],
    ["translateX translateY scaleX", "tx ty sx"],
    ["translateX translateY rotate", "tx ty angle"],
    ["opacity translateX translateY skewX", "opacity tx ty skewX"],
  ]) {
    const source = list.split(" ");
    const keys = [0, 0.123456789, 1].map((x) => [
      x,
      0,
      ...source.map((_, i) => x + i),
    ]);
    const wire = mapTrack({ ...timing, fields: source, keys }, "pin");
    assert.deepEqual(wire, {
      fields: fields.split(" "),
      durationMs: 101,
      delayMs: -1,
      direction: timing.direction,
      loop: true,
      keys,
    });
  }
});

test("reject ambiguous order, collisions and unsupported timing at the source", () => {
  for (const change of [
    { fields: ["scaleY", "skewX"] },
    { fields: ["x", "translateX", "translateY"] },
    { fields: ["sx", "sy", "rotate"] },
    { fields: ["rotate", "scaleX", "rotate"] },
    { direction: "backwards" },
    { delay: 50 },
    { duration: NaN },
  ])
    assert.throws(
      () => mapTrack({ ...timing, fields: ["x"], ...change }, "pin/1"),
      /pin\/1/,
    );
});

test("closed CSS curves preserve every stop and both exact endpoints", async (t) => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM,
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  const points = Array.from({ length: 508 }, (_, i) => [
    i / 507,
    (i % 13) / 12,
  ]);
  const source = await page.evaluate((points) => {
    const stops = points.map(([x, y]) => `${y} ${x * 100}%`);
    const easing = `linear(${stops.join(", ")})`;
    const effect = document.body.animate(
      [{ rotate: "-8deg", easing }, { rotate: "24deg" }],
      { duration: 1000, fill: "both" },
    ).effect;
    return effect.getKeyframes()[0].easing;
  }, points);
  const { curves, tracks } = await page.evaluate(collect, null);
  const { keys } = mapTrack(tracks[0], "closed");
  assert.equal(keys[0][2], keys.at(-1)[2]);
  const actual = [];
  for (const [i, [x0, c, y0]] of keys.slice(0, -1).entries()) {
    const [x1, , y1] = keys[i + 1];
    for (const [x, y] of curves[c].slice(i ? 1 : 0))
      actual.push([x0 + x * (x1 - x0), y0 + y * (y1 - y0)]);
  }
  const stops = source.slice(7, -1).split(", ");
  assert.equal(actual.length, 508);
  for (const [i, stop] of stops.entries()) {
    const [y, x] = stop.split(" ").map(parseFloat);
    assert(Math.abs(actual[i][0] - x / 100) < 1e-12);
    assert(Math.abs(actual[i][1] - (-8 + 32 * y)) < 1e-12);
  }
});

function sceneWithWing(tracks) {
  const wings = ["dark", "light"].map((scheme) => ({
    when: { scheme },
    fit: "fixed",
    anchor: [0, 1],
    height: 9,
    root: { tracks },
  }));
  const scene = {
    layers: wings.map((layer) => ({
      ...layer,
      height: 34,
      root: { response: "saturate", tracks: [{ loop: false }] },
    })),
  };
  addForeground({
    slots: [{ slot: "composer", layers: wings }],
    scenes: [scene],
  });
  return scene;
}

test("audit_seasonal_4_regression", () => {
  checkScene(sceneWithWing([]));
  checkScene(sceneWithWing([{ loop: true }]));
});

test("audit_seasonal_4_control", () => {
  const scene = sceneWithWing([]);
  const wing = scene.layers.pop();
  assert.throws(() => checkScene(scene), /one fallback/);
  scene.layers.push(wing, wing);
  assert.throws(() => checkScene(scene), /one fallback/);
  scene.layers.pop();
  scene.layers[0].root.tracks[0].loop = true;
  assert.throws(() => checkScene(scene), /Ambient motion/);
});

function stars(zone, opacity, count) {
  const paths = Array.from({ length: count }, (_, i) => ({
    zone,
    opacity,
    x: i / count,
    y: 0.5,
    tall: 1,
    wide: 1,
    size: 6,
    rank: i / count,
    faces: [{ kind: "image" }],
    tracks: [
      {
        fields: ["opacity"],
        keys: [
          [0, 0, 0.5],
          [1, 0, 1],
        ],
      },
    ],
  }));
  return field(() => 0, [{ twinkle: true, paths }], "chat").children[0]
    .children;
}

test("audit_seasonal_3_regression", () => {
  const column = stars("column", 0.7 * 0.2, 8);
  assert.equal(column.length, 8);
  for (const star of column)
    assert(Math.abs((star.base.opacity ?? 1) - 0.14) < 1e-9);
});

test("audit_seasonal_3_control", () => {
  const [star] = stars("column", 0.14, 1);
  assert.equal(star.tracks[0].keys[0][2], 0.07);
  const [margin] = stars("right", 1, 1);
  assert.equal(margin.base.opacity ?? 1, 1);
  assert.equal(margin.tracks[0].keys[1][2], 1);
});

function cssCopy(t, omit = []) {
  const cwd = mkdtempSync(join(tmpdir(), "seasonal-css-"));
  t.after(() => rmSync(cwd, { recursive: true }));
  const scripts = "scripts/seasonal-scenes/";
  const visuals = "src/shared/seasonal/visuals/";
  const copy = (name) =>
    cpSync(
      new URL(`../../authoring/${name}`, import.meta.url),
      join(cwd, name),
      { recursive: true },
    );
  for (const source of [
    "generate.mjs",
    "puppet.mjs",
    "moves.mjs",
    "keys.mjs",
    "scores/tanabata",
    "scores/winter",
    "loops/tanabata",
  ])
    if (!omit.includes(source)) copy(scripts + source);
  const sheets = [
    "themes/tanabata/loops.css",
    "themes/tanabata/scenes.css",
    "shared/scenes.css",
  ];
  for (const file of sheets) copy(visuals + file);
  mkdirSync(join(cwd, scripts, "loops"), { recursive: true });
  writeFileSync(
    join(cwd, visuals, "shared/hand.css"),
    "/* Generated by hand */",
  );
  const snapshot = () =>
    sheets.map((file) => readFileSync(join(cwd, visuals, file)));
  const before = snapshot();
  return (...scope) => {
    const result = spawnSync(
      process.execPath,
      [`${scripts}generate.mjs`, "--check", ...scope],
      { cwd, encoding: "utf8" },
    );
    assert.ifError(result.error);
    assert.deepEqual(snapshot(), before);
    return result;
  };
}

test("audit_seasonal_6_regression", (t) => {
  const check = cssCopy(t, ["loops/tanabata", "scores/winter"]);
  for (const scope of [[], ["tanabata"], ["winter"]]) {
    const result = check(...scope);
    assert.equal(result.status, 1, result.stderr);
    if (scope[0] !== "winter")
      assert.match(result.stderr, /tanabata\/loops\.css/);
    if (scope[0] !== "tanabata")
      assert.match(result.stderr, /shared\/scenes\.css/);
  }
});

test("audit_seasonal_6_control", (t) => {
  const intact = cssCopy(t)();
  assert.equal(intact.status, 0, intact.stderr);
  const unrelated = cssCopy(t, ["loops/tanabata"])("winter");
  assert.equal(unrelated.status, 0, unrelated.stderr);
});
