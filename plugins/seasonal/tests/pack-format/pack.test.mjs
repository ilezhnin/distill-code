import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { crc32 } from "node:zlib";
import { mapTrack } from "../../tooling/pack.mjs";
import { validate } from "../../tooling/validate.mjs";
import { assemble } from "../../tooling/winter/index.mjs";

const fixture = new URL("neutral/decorations/paper/", import.meta.url);
const pack = JSON.parse(readFileSync(new URL("packs/blue.json", fixture)));
const png = readFileSync(new URL("images/tiles.png", fixture));
const resources = new Map([["tiles", png]]);
const scene = (p) => p.scenes[0].layers[0].root;
const track = (p) => scene(p).tracks[0];

test("shared layers retain their local indices while aliases and curves collapse", () => {
  const copy = structuredClone(pack.scenes[0]);
  const layer = copy.layers[0];
  layer.root.image = "alias";
  copy.layers.push(layer);
  const part = {
    scenes: [copy],
    images: [{ ...pack.images[0], id: "alias" }],
    curves: ["hold", "linear", "jump"],
    resources: new Map([["alias", png]]),
  };
  const first = { ...pack, scenes: [], resources };
  const result = assemble("pair", [first, part], new Map());
  const { pack: joined, images } = result;
  validate(joined, images);
  assert.deepEqual(joined.images, pack.images);
  assert.equal(joined.curves.length, pack.curves.length);
  assert.deepEqual(new Set(joined.curves), new Set(pack.curves));
  for (const { root } of joined.scenes[0].layers) {
    assert.equal(root.image, "tiles");
    assert.equal(joined.curves[root.tracks[0].keys[0][1]], "hold");
  }
  assert.equal(layer.root.image, "alias");
  assert.equal(layer.root.tracks[0].keys[0][1], 0);
  assert.throws(
    () => assemble("pair", [first, { ...part, curves: [] }], new Map()),
    /Missing local curve/,
  );
  assert.throws(
    () =>
      assemble("pair", [first, { ...part, resources: new Map() }], new Map()),
    /Invalid local image/,
  );
});

test("neutral visual fixture and inclusive time/key limits", () => {
  const p = structuredClone(pack);
  assert.equal(validate(p, resources).nodes, 7);
  const t = p.slots[1].layers[0].root.tracks[0];
  t.durationMs = 3600000;
  t.keys = Array.from({ length: 512 }, (_, i) => [i / 511, 0, i]);
  assert.equal(validate(p, resources).keys, 519);
});
test("rounded once with ties away from zero and unchanged offsets", () => {
  const t = {
    fields: ["rotateX", "rotateY", "rotateX"],
    duration: 100.5,
    delay: -0.5,
    fill: "none",
    loop: true,
    direction: "alternate-reverse",
    keys: [
      [0, 0, -36, 0, 62],
      [0.0123456789, 0, -36, 12, 62],
      [1, 0, -36, 10080, 62],
    ],
  };
  const wire = mapTrack(t, "blade");
  assert.deepEqual(wire.fields, ["tiltX", "turnY", "innerX"]);
  assert.equal(wire.direction, t.direction);
  assert.deepEqual(wire.keys, t.keys);
  assert.equal(wire.durationMs, 101);
  assert.equal(wire.delayMs, -1);
  assert.equal(mapTrack({ ...t, delay: -0.375 }, "blade").delayMs, 0);
  assert.deepEqual(
    mapTrack({ ...t, fields: ["rotate", "scaleX"] }, "pin").fields,
    ["angle", "sx"],
  );
  assert.throws(() => mapTrack({ ...t, duration: NaN }, "blade"), /Non-finite/);
  assert.throws(
    () => mapTrack({ ...t, delay: 50 }, "blade"),
    /blade unsupported fill/,
  );
  assert.throws(
    () => mapTrack({ ...t, fields: ["scaleX", "skewX"] }, "blade"),
    /blade unsupported transform/,
  );
});
const mutations = {
  "unknown executable property": (p) => {
    scene(p).script = "run()";
  },
  "embedded style": (p) => {
    p.slots[0].layers[0].style = "display:none";
  },
  "device name": (p) => {
    p.id = "con";
  },
  "path alias": (p) => {
    p.images[0].id = "../tiles";
  },
  "missing image": (p) => {
    scene(p).image = "missing";
  },
  "wrong kind": (p) => {
    scene(p).image = "first";
    p.completion = { id: "pair", cues: ["first"] };
  },
  orphan: (p) => {
    p.images.push({ ...p.images[0], id: "extra" });
  },
  "duplicate image": (p) => {
    p.images.push(p.images[0]);
  },
  "wrong dimensions": (p) => {
    p.images[0].width++;
  },
  "crop overflow": (p) => {
    scene(p).source[0]++;
  },
  "fractional crop": (p) => {
    scene(p).source[1] = 0.5;
  },
  "empty layer": (p) => {
    p.slots[0].layers = [];
  },
  "unknown slot": (p) => {
    p.slots[0].slot = "titlebar";
  },
  "duplicate slot": (p) => {
    p.slots.push(p.slots[0]);
  },
  "bad interval": (p) => {
    p.slots[0].layers[1].when.maxWidth = 380;
  },
  "invalid view": (p) => {
    p.slots[0].layers[1].when.view = "home";
  },
  "corner fit": (p) => {
    p.slots[1].layers[0].fit = "stretch";
  },
  "invalid card": (p) => {
    p.slots[2].dark.tint[2] = 360;
  },
  "motion response": (p) => {
    scene(p).response = "glow";
  },
  "appearance range": (p) => {
    scene(p).appear = [0.8, 0.2];
  },
  face: (p) => {
    scene(p).face = "left";
  },
  "duplicate scene envelope": (p) => {
    track(p).fields[0] = "opacity";
    track(p).keys[1][2] = 1;
  },
  "duplicate channel": (p) => {
    scene(p).tracks.push(track(p));
  },
  "extra key value": (p) => {
    track(p).keys[0].push(1);
  },
  "missing key value": (p) => {
    track(p).keys[1].pop();
  },
  "unknown curve": (p) => {
    track(p).keys[1][1] = 4;
  },
  "step count": (p) => {
    p.curves[3].steps = 513;
  },
  direction: (p) => {
    track(p).direction = "backwards";
  },
  "repeat offset": (p) => {
    track(p).keys[1][0] = 0;
  },
  "fractional time": (p) => {
    track(p).durationMs = 100.5;
  },
  delay: (p) => {
    track(p).delayMs = -3600001;
  },
  "nonfinite coordinate": (p) => {
    scene(p).x = Infinity;
  },
  "513 keys": (p) => {
    track(p).keys = Array.from({ length: 513 }, (_, i) => [i / 512, 0, i, 0]);
  },
  depth: (p) => {
    const l = p.slots[0].layers[0];
    for (let i = 0; i < 12; i++)
      l.root = { kind: "group", x: 0, y: 0, children: [l.root] };
  },
  "scale including interpolation": (p) => {
    const l = p.slots[0].layers[0];
    p.curves.push([
      [0, 0],
      [0.5, 3],
      [1, 1],
    ]);
    l.root.tracks = [
      {
        ...track(p),
        fields: ["sx"],
        keys: [
          [0, 4, 1],
          [1, 0, 4],
        ],
      },
    ];
    for (const sx of [3, 4])
      l.root = { kind: "group", x: 0, y: 0, base: { sx }, children: [l.root] };
  },
};
for (const [name, mutate] of Object.entries(mutations)) {
  test(`reject ${name}`, () => {
    const p = structuredClone(pack);
    mutate(p);
    const files = new Map(resources);
    if (name === "orphan") files.set("extra", png);
    assert.throws(() => validate(p, files));
  });
}
test("reject missing PNG, SVG, trailing data, bad CRC and extra compressed bytes even with valid CRC", () => {
  assert.throws(() => validate(pack, new Map()), /Resource count/);
  const corrupt = Buffer.from(png);
  corrupt[45] ^= 1;
  const end = 41 + png.readUInt32BE(33);
  const extra = Buffer.concat([
    png.subarray(0, end),
    Buffer.from([0]),
    png.subarray(end),
  ]);
  extra.writeUInt32BE(png.readUInt32BE(33) + 1, 33);
  extra.writeUInt32BE(crc32(extra.subarray(37, end + 1)), end + 1);
  for (const [data, error] of [
    [Buffer.from("<svg/>"), /Invalid PNG/],
    [Buffer.concat([png, png]), /Unexpected PNG content/],
    [corrupt, /checksum/],
    [extra, /Extra zlib/],
  ])
    assert.throws(() => validate(pack, new Map([["tiles", data]])), error);
});
