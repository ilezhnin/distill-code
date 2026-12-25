import { describe, expect, it } from "vitest";
import {
  arch,
  blossom,
  bough,
  cloud,
  curve,
  cut,
  disc,
  type Folded,
  fence,
  fir,
  flake,
  flame,
  gores,
  grass,
  halves,
  hill,
  house,
  join,
  lantern,
  leaf,
  type Point,
  petal,
  polygon,
  rope,
  star,
  stone,
  strip,
  trace,
} from "../index";

/** Points along every outline of a path. */
function outlines(d: string): Point[][] {
  expect(d).toMatch(/^M[MLQCZ\d\s.-]+Z$/);
  return d
    .split("M")
    .slice(1)
    .map((outline) => {
      const [start, ...steps] = outline.split(/(?=[LQC])/).map((step) => {
        const values = (step.match(/-?[\d.]+/g) ?? []).map(Number);
        return values.flatMap((value, index) =>
          index % 2 ? [] : [[value, values[index + 1]] as Point],
        );
      });
      const points = [start[0]];
      for (const step of steps) {
        const from = points[points.length - 1];
        for (const share of [0.25, 0.5, 0.75, 1]) {
          let rest: Point[] = [from, ...step];
          while (rest.length > 1) {
            rest = rest
              .slice(1)
              .map(([x, y], index) => [
                rest[index][0] + (x - rest[index][0]) * share,
                rest[index][1] + (y - rest[index][1]) * share,
              ]);
          }
          points.push(rest[0]);
        }
      }
      return points;
    });
}

/** Above 0 for an outline that runs clockwise. */
const area = (points: readonly Point[]) =>
  points.reduce((sum, [x, y], index) => {
    const [nextX, nextY] = points[(index + 1) % points.length];
    return sum + (x * nextY - nextX * y) / 2;
  }, 0);

const whole = (shape: string | Folded) =>
  typeof shape === "string" ? shape : shape.lit + shape.shade;

const home = house({ x: 20, base: 30, width: 24, height: 26, windows: 2 });

/** Left, top, right and bottom that a shape has to reach and may not leave. */
const shapes: Record<string, [string | Folded, ...number[]]> = {
  arch: [arch({ x: 20, base: 30, width: 16, height: 24 }), 12, 6, 28, 30],
  blossom: [blossom({ x: 5, y: 5, r: 8 }), -3, -3, 13, 13],
  bough: [
    bough({
      line: [
        [0, 20],
        [40, 10],
        [90, 14],
      ],
      thick: 6,
      thin: 1,
    }).d,
    -1,
    7,
    90,
    23,
  ],
  cloud: [
    cloud({ x: 40, y: 20, width: 60, height: 24, flat: true }),
    12,
    -3,
    68,
    20,
  ],
  disc: [disc(10, 10, 6, 4), 4, 6, 16, 14],
  fence: [fence({ from: 6, to: 30, base: 20, height: 12 }), 3, 8, 33, 20],
  fir: [fir({ x: 20, base: 40, width: 20, height: 38 }), 10, 2, 30, 40],
  flake: [flake({ r: 10 }), -9, -10, 9, 10],
  flame: [flame({ x: 0, base: 0, height: 10 }), -3, -10, 3, 0],
  gores: [gores({ width: 20, height: 24 }), -10, -12, 10, 12],
  grass: [
    grass({ x: 20, base: 20, width: 16, height: 14, blades: 7 }),
    12,
    6,
    28,
    20,
  ],
  hill: [
    hill(
      [
        [0, 12],
        [30, 4],
        [60, 10],
      ],
      20,
    ),
    0,
    4,
    60,
    20,
  ],
  house: [home.wall + home.roof + home.panes, 6, 2, 34, 30],
  lantern: [lantern({ width: 30, height: 24 }), -15.6, -12, 15.6, 13],
  leaf: [leaf({ length: 20, width: 8 }), -4, -20, 4, 0],
  petal: [petal({ length: 10, width: 8 }), -4, -10, 4, 0],
  polygon: [
    polygon(
      [
        [0, 0],
        [0, 10],
        [10, 10],
        [10, 0],
      ],
      2,
    ),
    0,
    0,
    10,
    10,
  ],
  "sprig with teeth": [
    leaf({ length: 24, width: 10, teeth: 6 }),
    -5,
    -24,
    5,
    0,
  ],
  star: [star({ r: 10 }), -9.5, -10, 9.5, 8],
  stone: [stone({ x: 20, base: 20, width: 20, height: 16 }), 10, 4, 30, 20],
  strip: [
    strip(
      trace([
        [0, 20],
        [40, 6],
        [80, 20],
      ]),
      (share) => 8 - 6 * share,
    ),
    -1.6,
    2.6,
    80,
    24,
  ],
};

describe.each(Object.entries(shapes))("%s", (name, [shape, ...box]) => {
  const drawn = outlines(whole(shape));

  it("has its size and stands where it was put", () => {
    const [xs, ys] = [0, 1].map((axis) =>
      drawn.flatMap((points) => points.map((point) => point[axis])),
    );
    const found = [
      Math.min(...xs),
      Math.min(...ys),
      Math.max(...xs),
      Math.max(...ys),
    ];
    for (const [side, value] of found.entries()) {
      const off = Math.abs(value - box[side]);
      expect(off, `${name}: ${found} is not ${box}`).toBeLessThan(2.2);
    }
  });

  it("runs clockwise, so joined shapes have no seam", () => {
    const around = drawn.map(area);
    // Only a hole runs the other way.
    if (name !== "flake") expect(Math.min(...around)).toBeGreaterThan(0);
    expect(around.reduce((sum, value) => sum + value)).toBeGreaterThan(0);
  });
});

it("fails loudly on a number that is none", () => {
  const nowhere = { x: Number.NaN, base: 0, width: 4, height: 9 };
  expect(() => fir(nowhere)).toThrow("NaN is not a place on the paper");
  expect(() =>
    polygon([
      [0, 0],
      [1, Number.POSITIVE_INFINITY],
    ]),
  ).toThrow();
  expect(() => cut(disc(0, 0, 9), "M0 0H4V4Z")).toThrow("M, L, Q, C and Z");
});

it("cuts a hole out of any shape", () => {
  const [sheet, hole] = outlines(cut(disc(0, 0, 10), disc(0, 0, 4))).map(area);
  expect(sheet).toBeGreaterThan(300);
  expect(hole).toBeLessThan(-45);
});

it.each([
  ["leaf", (turn: number) => leaf({ turn, length: 20, width: 8 })],
  ["petal", (turn: number) => petal({ turn, length: 10, width: 8 })],
  ["star", (turn: number) => star({ turn, r: 10 })],
  ["flake", (turn: number) => flake({ turn, r: 10 })],
] as const)("keeps the lit half of a %s towards the top left at every turn", (_, fold) => {
  const middle = (d: string) => {
    const points = outlines(d).flat();
    return [0, 1].map(
      (axis) =>
        points.reduce((sum, point) => sum + point[axis], 0) / points.length,
    );
  };
  for (let turn = -180; turn <= 180; turn += 15) {
    const { lit, shade } = fold(turn);
    const [[litX, litY], [shadeX, shadeY]] = [lit, shade].map(middle);
    const towardsLight = (shadeX - litX) * 0.62 + (shadeY - litY) * 0.78;
    expect(towardsLight, `${turn}`).toBeGreaterThan(-0.01);
  }
});

it("tells where things hang along a rope and sit on a bough", () => {
  const line = rope([0, 0], [100, 0], 12);
  expect(line.d).toMatch(/^M0 0Q/);
  expect(line.at(0)).toMatchObject({ x: 0, y: 0 });
  expect(line.at(0.5)).toEqual({ x: 50, y: 12, turn: 90 });
  const { tips } = bough({
    line: [
      [0, 20],
      [40, 10],
      [90, 14],
    ],
    thick: 6,
    thin: 1,
    twigs: 5,
  });
  expect(tips).toHaveLength(6);
  expect(tips[5]).toMatchObject({ x: 90, y: 14 });
});

it("puts places evenly on a line, from its first to its last point", () => {
  const places = trace(
    [
      [0, 0],
      [30, 40],
      [90, 40],
    ],
    10,
  );
  expect(places[0]).toMatchObject({ x: 0, y: 0 });
  expect(places.at(-1)?.x).toBeCloseTo(90);
  expect(places.at(-1)?.y).toBeCloseTo(40);
  const gaps = places
    .slice(1)
    .map(({ x, y }, index) =>
      Math.hypot(x - places[index].x, y - places[index].y),
    );
  expect(Math.min(...gaps)).toBeGreaterThan(9);
  expect(Math.max(...gaps)).toBeLessThan(11);
  const straight = trace([
    [0, 0],
    [0, -20],
  ]);
  expect(straight).toHaveLength(6);
  expect(straight.every(({ turn }) => turn === 0)).toBe(true);
});

it("joins folded shapes half by half", () => {
  const [up, down] = [halves(0, "L", "R"), halves(180, "l", "r")];
  expect(join(up, down)).toEqual({ lit: "Lr", shade: "Rl" });
});

it("draws an open line that ends where it should", () => {
  expect(
    curve([
      [0, 0],
      [10, 4],
      [20, 0],
    ]),
  ).toMatch(/^M0 0C.+ 20 0$/);
});
