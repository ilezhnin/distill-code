import { describe, expect, it } from "vitest";
import {
  parsePack,
  parseSnapshot,
  type Group,
  type Picture,
  type Track,
} from "./contract";

const track: Track = {
  fields: ["angle"],
  loop: true,
  durationMs: 2539190,
  delayMs: -3600000,
  direction: "alternate-reverse",
  keys: [
    [0, 0, 0],
    [1, 1, 360],
  ],
};
const picture: Picture = {
  kind: "image",
  image: "tile",
  source: [48, 0, 48, 48],
  width: 16,
  height: 16,
  x: 0,
  y: 0,
  response: "quadratic",
  appear: [0.2, 0.3],
  face: "front",
  base: { turnY: 42 },
};
const group: Group = {
  kind: "group",
  x: 0,
  y: 0,
  children: [picture],
  tracks: [track],
};
const layer = {
  when: { view: "chat" },
  width: 430,
  height: 150,
  anchor: [0, 1],
  fit: "fixed",
  root: group,
};
const drawing = {
  slot: "shell-corner",
  layers: [layer, { ...layer, when: { minWidth: 380 } }],
};
const palette = { line: [0.5, 0.15, 16, 0.42], tint: [1, 0.4, 359, 1] };
const card = { slot: "toast-card", light: palette, dark: palette };
const scene = {
  id: "pass",
  durationMs: 14000,
  layers: [{ ...layer, when: {} }],
};
const pack = {
  format: "DecorationPack/1",
  id: "blue",
  images: [{ id: "tile", width: 96, height: 48 }],
  curves: [
    { steps: 60 },
    [0.42, 0, 0.58, 1],
    [
      [0, 0],
      [1, 1],
    ],
    "hold",
    "jump",
    "linear",
  ],
  slots: [drawing, card],
  scenes: [scene],
  completion: { id: "pair", cues: ["first", "second"] },
};

function withLayer(change: object) {
  return { slots: [{ ...drawing, layers: [{ ...layer, ...change }] }] };
}
function withRoot(change: object) {
  return withLayer({ root: { ...group, ...change } });
}
function withTrack(change: object) {
  return withRoot({ tracks: [{ ...track, ...change }] });
}
function points(count: number) {
  return Array.from({ length: count }, (_, j) => {
    const t = j / (count - 1);
    return [t, t];
  });
}
const fade = { rightPx: 22, belowWidth: 370 };
describe("decoration pack", () => {
  it("accepts ordered layers, complete cards, scenes and the longest tracks", () => {
    const input = {
      ...pack,
      ...withTrack({
        durationMs: 3600000,
        keys: Array.from({ length: 512 }, (_, i) => [i / 511, 0, i]),
      }),
    };
    expect(parsePack(pack, "blue")).toEqual(pack);
    expect(parsePack(input, "blue")).toEqual(input);
  });
  it.each([309, 336, 508, 512])("keeps all %i curve points", (count) => {
    const input = { ...pack, curves: [points(count), "linear"] };
    expect(parsePack(input, "blue")).toEqual(input);
  });
  it("accepts curve index 255 in a full table", () => {
    const input = {
      ...pack,
      curves: Array(256).fill(points(2)),
      ...withTrack({
        keys: [
          [0, 255, 0],
          [1, 255, 360],
        ],
      }),
    };
    expect(parsePack(input, "blue")).toEqual(input);
  });
  it.each([
    "sx",
    "sy",
  ])("bounds %s in poses and keys independently", (field) => {
    for (const value of [9.973, 10, -10, 10.001, -10.001]) {
      for (const change of [
        withRoot({ base: { [field]: value } }),
        withTrack({
          fields: [field],
          keys: [
            [0, 0, 1],
            [1, 1, value],
          ],
        }),
      ]) {
        const parse = () => parsePack({ ...pack, ...change }, "blue");
        if (Math.abs(value) <= 10) expect(parse).not.toThrow();
        else expect(parse).toThrow();
      }
    }
  });
  it("limits nested scale to 64 including clamped piecewise peaks", () => {
    const nested = (sx: number, sy: number) =>
      withRoot({ base: { sx }, children: [{ ...picture, base: { sy } }] });
    expect(() => parsePack({ ...pack, ...nested(8, 8) }, "blue")).not.toThrow();
    expect(() => parsePack({ ...pack, ...nested(10, 7) }, "blue")).toThrow();
    const child = {
      ...picture,
      tracks: [
        {
          ...track,
          fields: ["sx"],
          keys: [
            [0, 0, 1],
            [1, 1, 6],
          ],
        },
      ],
    };
    const parse = (sx: number) =>
      parsePack(
        {
          ...pack,
          ...withRoot({ base: { sx }, children: [child] }),
          curves: [
            [
              [0, 0],
              [0.5, 2],
              [1, 1],
            ],
            "linear",
          ],
        },
        "blue",
      );
    expect(() => parse(6)).not.toThrow();
    expect(() => parse(7)).toThrow();
  });
  it("keeps layer fades and gentle responses on groups and pictures", () => {
    const input = {
      ...pack,
      ...withLayer({
        edgeFade: fade,
        root: {
          ...group,
          response: "gentle",
          children: [{ ...picture, response: "gentle" }],
        },
      }),
      scenes: [
        {
          ...scene,
          layers: ["fixed", "shrink"].map((mode) => ({
            ...scene.layers[0],
            edgeFade: { rightPx: 64, belowWidth: 16384, mode },
          })),
        },
      ],
    };
    expect(parsePack(input, "blue")).toEqual(input);
  });
  it.each([
    null,
    { rightPx: 1 },
    { belowWidth: 1 },
    { ...fade, rightPx: "22" },
    { ...fade, belowWidth: "370" },
    { ...fade, rightPx: 0 },
    { ...fade, belowWidth: 0 },
    { ...fade, rightPx: 64.001 },
    { ...fade, belowWidth: 16384.001 },
    { ...fade, rightPx: Infinity },
    { ...fade, belowWidth: NaN },
    { ...fade, mode: null },
    { ...fade, mode: "stretch" },
    { ...fade, leftPx: 2 },
  ])("rejects invalid edgeFade %j on a hidden layer", (edgeFade) => {
    const change = withLayer({ when: { minWidth: 16000 }, edgeFade });
    expect(() => parsePack({ ...pack, ...change }, "blue")).toThrow();
  });
  it.each([
    ["pack id", { id: "red" }],
    ["foreign content", { style: "red" }],
    ["placement", { slots: [{ ...drawing, slot: "titlebar" }] }],
    ["duplicate slot", { slots: [drawing, drawing] }],
    ["missing layers", { slots: [{ ...drawing, layers: [] }] }],
    [
      "excess layers",
      { slots: [{ ...drawing, layers: Array(17).fill(layer) }] },
    ],
    ["corner fit", withLayer({ fit: "stretch" })],
    ["corner anchor", withLayer({ anchor: [1, 1] })],
    ["condition", withLayer({ when: { minWidth: 20, maxWidth: 20 } })],
    ["view", { slots: [{ ...drawing, slot: "toast-rim" }] }],
    ["missing palette", { slots: [{ ...card, dark: null }] }],
    [
      "hue",
      { slots: [{ ...card, dark: { ...palette, tint: [0, 0, 360, 0] } }] },
    ],
    ["card layers", { slots: [{ ...card, layers: [layer] }] }],
    ["card fade", { slots: [{ ...card, edgeFade: fade }] }],
    ["node fade", withRoot({ edgeFade: fade })],
    [
      "source",
      withRoot({ children: [{ ...picture, source: [49, 0, 48, 48] }] }),
    ],
    [
      "unreferenced image",
      { images: [...pack.images, { id: "unused", width: 1, height: 1 }] },
    ],
    ["unknown channel", withRoot({ base: { zoom: 1 } })],
    ["opacity", withRoot({ base: { opacity: -0.1 } })],
    ["appearance", withRoot({ appear: [0.8, 0.2] })],
    ["response", withRoot({ response: "glow" })],
    ["numeric response", withRoot({ response: 0.6 })],
    ["expression response", withRoot({ response: "0.2 + 0.6 * i" })],
    ["face", withRoot({ face: "left" })],
    ["multiple writers", withRoot({ tracks: [track, track] })],
    [
      "key arity",
      withTrack({
        keys: [
          [0, 0],
          [1, 0, 1],
        ],
      }),
    ],
    [
      "offsets",
      withTrack({
        keys: [
          [0, 0, 1],
          [0, 0, 2],
          [1, 0, 3],
        ],
      }),
    ],
    [
      "curve reference",
      withTrack({
        keys: [
          [0, 0, 1],
          [1, 6, 2],
        ],
      }),
    ],
    ["direction", withTrack({ direction: "backwards" })],
    ["track clock", withTrack({ loop: false, clock: "mount" })],
    ["fraction", withTrack({ durationMs: 100.5 })],
    ["duration", withTrack({ durationMs: 3600001 })],
    ["delay", withTrack({ delayMs: -3600001 })],
    ["step count", { curves: [{ steps: 513 }, "linear"] }],
    ["step form", { curves: [{ steps: 1, extra: 0 }, "linear"] }],
    ["single point", { curves: [[[0, 0]], "linear"] }],
    ["excess points", { curves: [points(513), "linear"] }],
    [
      "repeated x",
      {
        curves: [
          [
            [0, 0],
            [0, 1],
            [1, 1],
          ],
          "linear",
        ],
      },
    ],
    ["excess curves", { curves: Array(257).fill(points(2)) }],
    [
      "scene fade",
      {
        scenes: [
          {
            ...scene,
            layers: [
              {
                ...layer,
                when: {},
                root: {
                  ...group,
                  tracks: [
                    {
                      ...track,
                      fields: ["opacity"],
                      keys: [
                        [0, 0, 0],
                        [1, 0, 1],
                      ],
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
    ],
    [
      "excess branch scale",
      withRoot({
        base: { sx: 8, skewX: 60 },
        children: [{ ...picture, base: { sx: 4 } }],
      }),
    ],
    ["device", { completion: { id: "pair", cues: ["con"] } }],
    ["duplicate cues", { completion: { id: "pair", cues: ["a", "a"] } }],
  ] as const)("rejects invalid %s", (_, change) => {
    expect(() => parsePack({ ...pack, ...change }, "blue")).toThrow();
  });
  it("includes interpolated extrema in the path scale budget", () => {
    const change = withRoot({
      children: [
        {
          ...group,
          base: { sx: 8 },
          children: [{ ...picture, base: { sx: 2 } }],
        },
      ],
      tracks: [
        {
          ...track,
          fields: ["sx"],
          keys: [
            [0, 0, 1],
            [1, 0, 4],
          ],
        },
      ],
    });
    expect(() => parsePack({ ...pack, ...change }, "blue")).not.toThrow();
    expect(() =>
      parsePack(
        { ...pack, ...change, curves: [[0, 3, 1, 3], "linear"] },
        "blue",
      ),
    ).toThrow();
  });
  it("bounds the depth of every hidden branch", () => {
    let root = group;
    for (let i = 0; i < 11; i++) root = { ...group, children: [root] };
    expect(() =>
      parsePack(
        { ...pack, ...withLayer({ root, when: { minWidth: 16000 } }) },
        "blue",
      ),
    ).toThrow();
  });
});

describe("decoration snapshots", () => {
  const id = { pluginId: "paper-demo", contributionId: "paper" };
  const provider = {
    ...id,
    status: "active",
    currentLabel: "Blue",
    nextLabel: null,
    nextChangeMs: null,
    message: null,
  };
  const controls = {
    atmosphere: true,
    surfaceDecoration: true,
    avatarDecoration: true,
    rareScenes: true,
    soundEnabled: false,
    volume: 0.5,
    intensity: 1,
    minMinutes: 5,
    maxMinutes: 10,
  };
  const active = {
    packId: "blue",
    key: { ...id, activationId: "1", revision: "2" },
    controls,
    nextChangeMs: null,
  };
  const snapshot = {
    sequence: "18446744073709551615",
    active,
    providers: [provider],
  };
  it("keeps full u64 tokens as strings and requires matching ownership", () => {
    expect(parseSnapshot(snapshot)).toEqual(snapshot);
    for (const sequence of ["0", "01", "18446744073709551616", 1, "1.1"]) {
      expect(() => parseSnapshot({ ...snapshot, sequence })).toThrow();
    }
    for (const providers of [
      [],
      [provider, provider],
      [{ ...provider, pluginId: "other" }],
      [{ ...provider, currentLabel: "<b>Blue</b>" }],
      [{ ...provider, currentLabel: "\u202eBlue" }],
      [{ ...provider, nextLabel: "Other" }],
      [{ ...provider, status: "error", message: "invalid" }],
    ]) {
      expect(() => parseSnapshot({ ...snapshot, providers })).toThrow();
    }
  });
  it("requires closed scalar controls with valid minute pairs", () => {
    for (const change of [
      { minMinutes: 5.5 },
      { maxMinutes: 4 },
      { intensity: 1.1 },
      { other: true },
      { soundEnabled: "false" },
    ]) {
      expect(() =>
        parseSnapshot({
          ...snapshot,
          active: { ...active, controls: { ...controls, ...change } },
        }),
      ).toThrow();
    }
  });
});
