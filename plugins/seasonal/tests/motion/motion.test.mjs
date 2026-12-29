import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright-core";
import { mapTrack } from "../../tooling/motion.mjs";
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
