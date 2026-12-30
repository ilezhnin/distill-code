import { describe, expect, it, vi } from "vitest";
import {
  type Channel,
  type Controls,
  type Layer,
  type Pack,
  type Picture,
  type Scene,
  type Track,
  limits,
  parsePack,
} from "../contract";
import { cardPaint, readable, tintFactor } from "./card";
import { Director, emblemLayers, VisibleClock } from "./clock";
import {
  admit,
  type Box,
  drawing,
  fadeWidth,
  fitLayer,
  matches,
} from "./layout";
import {
  ease,
  envelope,
  progress,
  projection,
  sample,
  strength,
} from "./motion";

const tile: Picture = {
  kind: "image",
  image: "tiles",
  width: 16,
  height: 16,
  source: [0, 0, 48, 48],
  x: 0,
  y: -7,
};
const left: Layer = {
  when: {},
  width: 16,
  height: 9,
  fit: "fixed",
  anchor: [0, 1],
  root: tile,
};
const box: Box = { width: 380, height: 9, rise: 10, scheme: "light" };
const track: Track = {
  fields: ["angle"],
  durationMs: 60000,
  delayMs: 0,
  loop: true,
  direction: "reverse",
  keys: [
    [0, 0, 0],
    [1, 0, 360],
  ],
};

describe("responsive drawing", () => {
  it("keeps fixed and shrinking fades in the allocated CSS box", () => {
    const corner = { rightPx: 22, belowWidth: 370 };
    const rim = { rightPx: 32, belowWidth: 380, mode: "shrink" } as const;
    expect(fadeWidth(212, undefined)).toBe(0);
    expect([12, 212, 369, 370].map((w) => fadeWidth(w, corner))).toEqual([
      22, 22, 22, 0,
    ]);
    expect(fadeWidth(212, { ...corner, mode: "fixed" })).toBe(22);
    expect([348, 364, 379, 380].map((w) => fadeWidth(w, rim))).toEqual([
      32, 16, 1, 0,
    ]);
  });
  it("keeps all matches in order and applies anchors in the full inset", () => {
    const right: Layer = {
      ...left,
      anchor: [1, 1],
      when: { minWidth: 380, maxHeight: 10, scheme: "light" },
    };
    const layers = [left, right];
    const layout = (width: number) =>
      layers
        .filter((l) => matches(l, { ...box, width }, "sidebar-rim"))
        .map((l) => fitLayer(l, { ...box, width }).x);
    expect(layout(379)).toEqual([0]);
    expect(layout(380)).toEqual([0, 364]);
    expect(layout(0)).toEqual([]);
    expect(matches(right, { ...box, height: 10 }, "sidebar-rim")).toBe(false);
    expect(matches(right, { ...box, scheme: "dark" }, "sidebar-rim")).toBe(
      false,
    );
    expect(fitLayer({ ...left, fit: "stretch" }, box)).toMatchObject({
      a: 23.75,
      b: 1,
    });
    expect(fitLayer({ ...left, fit: "contain" }, box)).toMatchObject({
      a: 1,
      b: 1,
    });
    expect(fitLayer({ ...left, fit: "cover" }, box)).toMatchObject({
      a: 23.75,
      b: 23.75,
    });
  });
  it("requires strict corner clearance and retains the left edge on a narrow strip", () => {
    const corner: Layer = { ...left, width: 430, height: 150 };
    const area: Box = { ...box, width: 300, height: 163, view: "chat" };
    expect(matches(corner, { ...area, height: 162 }, "shell-corner")).toBe(
      false,
    );
    expect(matches(corner, { ...area, view: "home" }, "shell-corner")).toBe(
      false,
    );
    expect(matches(corner, area, "shell-corner")).toBe(true);
    expect(fitLayer(corner, area)).toEqual({ x: -0, y: 13, a: 1, b: 1 });
  });
  it("charges shared images once and skips entire repeats in document order", () => {
    const pack: Pack = {
      format: "DecorationPack/1",
      id: "demo",
      images: [{ id: "tiles", width: 4096, height: 2048 }],
      slots: [],
      curves: [],
      scenes: [],
      completion: null,
    };
    const primary = drawing(
      document.createElement("canvas"),
      "scene",
      box,
      [left],
      1,
    );
    const a = drawing(
      document.createElement("canvas"),
      "avatar",
      box,
      [left],
      1,
    );
    const b = drawing(
      document.createElement("canvas"),
      "avatar",
      box,
      [left],
      1,
    );
    document.createElement("div").append(a.canvas, b.canvas);
    primary.nodes = 2047;
    expect(admit([b, primary, a], pack)).toEqual({
      accepted: [primary, a],
      images: new Set(["tiles"]),
      refusal: "repeats",
    });
    primary.nodes++;
    expect(admit([primary, primary], pack)).toMatchObject({
      accepted: [],
      refusal: "primary",
    });
    primary.nodes = 1;
    pack.images.push(
      { id: "two", width: 4096, height: 2048 },
      { id: "three", width: 1, height: 1 },
    );
    primary.images = new Set(["tiles", "two", "three"]);
    expect(admit([primary], pack).refusal).toBe("primary");
  });
});

describe("motion", () => {
  function animated(field: Channel, end: number, start = 0) {
    const motion: Track = {
      ...track,
      fields: [field],
      loop: false,
      direction: "normal",
      keys: [
        [0, 0, start],
        [1, 0, end],
      ],
    };
    const root = { ...tile, tracks: [motion] };
    parsePack(
      {
        format: "DecorationPack/1",
        id: "demo",
        images: [{ id: "tiles", width: 48, height: 48 }],
        slots: [{ slot: "avatar", layers: [{ ...left, root }] }],
        curves: ["linear"],
        scenes: [],
        completion: null,
      },
      "demo",
    );
    return root;
  }

  it("audit_fe_19_regression clamps overshoot at every accepted endpoint", () => {
    expect(Object.isFrozen(limits)).toBe(true);
    expect(Object.keys(limits)).toHaveLength(13);
    for (const field of Object.keys(limits) as Channel[]) {
      const max = limits[field];
      const min = field === "opacity" ? 0 : -max;
      const overshoot: [number, number][] = [
        [0, 0],
        [0.5, 2],
        [1, 1],
      ];
      for (const [start, end] of [
        [min, max],
        [max, min],
      ]) {
        const node = animated(field, end, start);
        expect(sample(node, [overshoot], 30000)[field]).toBe(end);
        expect(sample(node, ["linear"], 60000)[field]).toBe(end);
      }
      expect(() => animated(field, max + 1)).toThrow();
      expect(() => animated(field, min - 1)).toThrow();
    }
  });

  it("audit_fe_19_control keeps interpolation and rejects unknown channels", () => {
    expect(sample(animated("tx", 50), ["linear"], 30000).tx).toBe(25);
    expect(() => animated("zoom" as Channel, 1)).toThrow();
  });

  it("keeps fine curve detail and clamps animated scale only at ten", () => {
    for (const count of [309, 336, 508, 512]) {
      const curve = Array.from({ length: count }, (_, i): [number, number] => [
        i / (count - 1),
        i / (count - 1),
      ]);
      const scale: Track = {
        ...track,
        fields: ["sx", "sy"],
        direction: "normal",
        keys: [
          [0, 0, 0, 0],
          [1, 0, 10, -10],
        ],
      };
      const node = { ...tile, tracks: [scale] };
      const pose = sample(node, [curve], 59838);
      expect(pose.sx).toBeCloseTo(9.973);
      expect(pose.sy).toBeCloseTo(-9.973);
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
          30000,
        ),
      ).toEqual({
        sx: 10,
        sy: -10,
      });
    }
  });
  it("samples entrances independently of loops on the same node", () => {
    const entrance: Track = {
      ...track,
      fields: ["tx"],
      direction: "normal",
      loop: false,
      durationMs: 1400,
      delayMs: 120,
    };
    const node = { ...tile, base: { tx: 360 }, tracks: [track, entrance] };
    const mounted = (age: number) =>
      emblemLayers([{ ...left, root: node }], 30000 - age)[0].root;
    expect(
      [0, 120, 820, 1520].map((age) => sample(mounted(age), ["linear"], 30000)),
    ).toEqual([
      { angle: 180, tx: 0 },
      { angle: 180, tx: 0 },
      { angle: 180, tx: 180 },
      { angle: 180, tx: 360 },
    ]);
    expect(sample(mounted(0), ["linear"], null)).toEqual(node.base);
  });
  it("evaluates outgoing easing at directed progress and holds exact keys", () => {
    const node = { ...tile, base: { angle: 76, tx: 8 }, tracks: [track] };
    expect(sample(node, [{ steps: 60 }], 1500)).toEqual({ angle: 348, tx: 8 });
    expect(sample(node, [], null)).toBe(node.base);
    expect(progress({ ...track, delayMs: 100 }, 50)).toBe(1);
    expect(progress({ ...track, loop: false }, 65000)).toBe(0);
    expect(progress({ ...track, direction: "alternate" }, 60000)).toBe(1);
    expect(progress({ ...track, direction: "alternate-reverse" }, 60000)).toBe(
      0,
    );
    expect(
      progress({ ...track, direction: "normal", delayMs: -30000 }, 30000),
    ).toBe(0);
    expect(sample(node, ["jump"], 60000).angle).toBe(360);
    expect(ease("hold", 0.8)).toBe(0);
    expect(ease("jump", 0.1)).toBe(1);
    expect(
      ease(
        [
          [0, 0],
          [0.4, 0.5],
          [1, 1],
        ],
        0.2,
      ),
    ).toBe(0.25);
    const long: Track = {
      ...track,
      durationMs: 3600000,
      direction: "normal",
      keys: Array.from({ length: 512 }, (_, i) => [i / 511, 0, i]),
    };
    expect(
      sample({ ...tile, tracks: [long] }, ["linear"], 1800000).angle,
    ).toBeCloseTo(255.5);
  });
  it("clamps overshoot and applies the scene envelope just once", () => {
    const fade: Track = {
      ...track,
      fields: ["opacity"],
      keys: [
        [0, 0, 0],
        [1, 0, 1],
      ],
    };
    expect(
      sample({ ...tile, tracks: [fade] }, [[0.5, 3, 0.5, 3]], 30000).opacity,
    ).toBe(1);
    expect(envelope(0.02)).toBeCloseTo(0.5);
    expect(envelope(0.97)).toBeCloseTo(0.5);
    expect([0, 0.04, 0.95, 0.99, 1].map(envelope)).toEqual([0, 1, 1, 0, 0]);
  });
  it("flattens compound rotations once and selects faces before ordinary scale", () => {
    expect(projection({ turnY: 90 }, "both")).toBeNull();
    expect(projection({ turnY: 180, sx: -1 }, "front")).toBeNull();
    expect(projection({ turnY: 180 }, "back")?.[0]).toBe(-1);
    const p = projection({ tiltX: -36, turnY: 90, innerX: 62 }, "front");
    expect(p?.[1]).toBeCloseTo(-0.587785);
    expect(p?.[2]).toBeCloseTo(0.882948);
    expect(projection({ tiltX: -36, innerX: 62 }, "both")?.[3]).toBeCloseTo(
      Math.cos((26 * Math.PI) / 180),
    );
  });
  it("modulates only declaring nodes and honors partial and inclusive gates", () => {
    const gentle = { ...tile, response: "gentle" } as const;
    expect([0, 0.1, 0.5, 1].map((i) => strength(gentle, i))).toEqual([
      0, 0.26, 0.5, 0.8,
    ]);
    expect(strength({ ...gentle, appear: [0, 1] }, 0.5)).toBe(0.25);
    expect(strength(tile, 0)).toBe(0);
    expect(strength(tile, 0.1)).toBe(1);
    expect(
      strength({ ...tile, response: "quadratic", appear: [0.2, 0.3] }, 0.25),
    ).toBeCloseTo(0.49375 / 2);
    expect(strength({ ...tile, response: "saturate" }, 0.1)).toBeCloseTo(0.2);
    expect(strength({ ...tile, response: "offset" }, 0.1)).toBeCloseTo(0.44);
    expect(
      strength({ ...tile, response: "linear", appear: [0.5, 0.5] }, 0.5),
    ).toBe(0.5);
    expect(strength({ ...tile, response: "quadratic" }, 1)).toBe(1);
  });
});

describe("shared time", () => {
  const controls: Controls = {
    minMinutes: 1,
    maxMinutes: 1,
    rareScenes: true,
    intensity: 1,
    surfaceDecoration: true,
    avatarDecoration: true,
    atmosphere: true,
    soundEnabled: false,
    volume: 0.5,
  };
  const scene: Scene = { id: "pass", layers: [left], durationMs: 10000 };
  const anchors = [
    {
      canvas: document.createElement("canvas"),
      scenes: [scene, { ...scene, id: "next" }],
    },
  ];
  it("pauses visible time, holds the countdown and cancels a lost anchor", () => {
    const clock = new VisibleClock();
    expect(clock.read(50, true)).toBe(0);
    expect(clock.read(150, false)).toBe(100);
    expect(clock.read(5000, true)).toBe(100);
    expect(clock.read(5050, true)).toBe(150);
    vi.spyOn(Math, "random").mockReturnValue(0);
    const director = new Director();
    expect(director.update(0, controls, anchors)).toBe(60000);
    expect(director.update(10000, controls, [])).toBeUndefined();
    expect(
      director.update(90000, { ...controls, intensity: 0.1 }, anchors),
    ).toBe(50000);
    director.update(140000, controls, anchors);
    expect(director.playing?.scene.id).toBe("pass");
    director.update(141000, { ...controls, maxMinutes: 2 }, anchors);
    expect(director.playing?.start).toBe(140000);
    director.update(142000, controls, []);
    expect(director.playing).toBeUndefined();
    expect(director.update(145000, controls, anchors)).toBe(60000);
    director.update(205000, controls, anchors);
    expect(director.playing?.scene.id).toBe("next");
    expect(director.update(215000, controls, anchors)).toBe(60000);
    expect(
      director.update(
        216000,
        { ...controls, minMinutes: 2, maxMinutes: 2 },
        anchors,
      ),
    ).toBe(120000);
  });
});

it("keeps authored alpha and checks the complete backdrop interval", () => {
  const paint = cardPaint({
    tint: [0.93, 0.07, 78, 0.75],
    line: [0.78, 0.13, 70, 1],
  });
  expect(paint.background).toContain("100deg, oklch(0.93 0.07 78 / 0.75) 0%");
  expect(paint.line).toContain("96deg");
  expect(tintFactor(23)).toBeCloseTo(0.44);
  expect(tintFactor(96)).toBe(0);
  const black = [0, 0, 0, 1],
    white = [1, 1, 1, 1],
    clear = [0, 0, 0, 0];
  expect(readable(black, white, white, 0, 1, clear, 4.5)).toBe(true);
  expect(readable(white, black, black, 0, 1, clear, 4.5)).toBe(true);
  expect(readable(white, clear, black, 0, 1, clear, 4.5)).toBe(false);
  expect(readable(black, white, black, 0, 1, clear, 4.5)).toBe(false);
});
