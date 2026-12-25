import { createElement } from "react";
import { describe, expect, it } from "vitest";
import {
  BEAT,
  layoutField,
  MAX_MOVING,
  PASSES,
  type ParticleField,
  type ParticleLayer,
  type PlacedParticle,
} from "./field";

const sprite = createElement("i");
const layer = (changes: Partial<ParticleLayer> = {}): ParticleLayer => ({
  count: 20,
  size: [6, 14],
  opacity: 0.8,
  seconds: [30, 50],
  sprites: [sprite, sprite],
  ...changes,
});
const field = (changes: Partial<ParticleField> = {}): ParticleField => ({
  seed: "winter",
  motion: "fall",
  far: layer({ count: 28 }),
  middle: layer({ turn: { kind: "flutter", seconds: 4 }, twinkle: 5 }),
  near: layer({ count: 12, size: [20, 40], seconds: [16, 24] }),
  ...changes,
});
const particlesOf = (changes?: Partial<ParticleField>, depth?: string) =>
  layoutField(field(changes))
    .filter((group) => !depth || group.depth === depth)
    .flatMap(({ particles }) => particles);
const inZone = (particles: PlacedParticle[], ...zones: string[]) =>
  particles.filter(({ zone }) => zones.includes(zone));

describe("a field of particles", () => {
  it("is the same for one seed and differs for another", () => {
    expect(layoutField(field())).toEqual(layoutField(field()));
    expect(layoutField(field({ seed: "spring" }))).not.toEqual(
      layoutField(field()),
    );
  });

  it("has as many particles in each layer as the theme asks for", () => {
    expect(particlesOf({}, "far")).toHaveLength(28);
    expect(particlesOf({}, "middle")).toHaveLength(20);
    expect(particlesOf({}, "near")).toHaveLength(12);
    expect(particlesOf({ near: undefined }, "near")).toHaveLength(0);
  });

  it("puts most particles beside the text and a few quiet ones behind it", () => {
    const far = particlesOf({}, "far");
    const [left, right, column] = ["left", "right", "column"].map((zone) =>
      inZone(far, zone),
    );
    expect(column).toHaveLength(8);
    expect(Math.abs(left.length - right.length)).toBeLessThanOrEqual(1);
    expect(left[0].opacity).toBe(0.8);
    // Brighter ones would take the contrast from muted text.
    expect(column[0].opacity).toBe(0.16);
    // Large shapes in front never cross the text.
    expect(inZone(particlesOf({}, "near"), "column")).toHaveLength(0);
  });

  it.each([
    ["margins", ["left", "right"]],
    ["column", ["column"]],
    ["surface", ["surface"]],
  ] as const)("keeps a layer inside its zone: %s", (zone, places) => {
    const all = particlesOf({
      far: layer({ zone }),
      middle: undefined,
      near: undefined,
    });
    expect(all).toHaveLength(20);
    expect(inZone(all, ...places)).toHaveLength(20);
    for (const { x, y } of all) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(1);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(1);
    }
  });

  it("turns no round thing, and moves no other particle for that", () => {
    const turn = { kind: "rock", seconds: 7 } as const;
    const flakes = particlesOf({ middle: layer({ turn }) }, "middle");
    const some = particlesOf(
      { middle: layer({ turn, sprites: [sprite, { round: sprite }] }) },
      "middle",
    );
    expect(some).toEqual(
      flakes.map((flake) =>
        flake.sprite === 1 ? { ...flake, turn: undefined } : flake,
      ),
    );
  });

  it("begins no two motions at the same place of the same loop", () => {
    const groups = layoutField(field());
    const cycles = groups.flatMap(({ sway, particles }) => [
      sway,
      ...particles.flatMap(({ path, turn, glint }) =>
        [path, turn, glint].flatMap((cycle) => (cycle ? [cycle] : [])),
      ),
    ]);
    const all = cycles.map(({ seconds, delay }) => `${seconds}/${delay}`);
    expect(all.length).toBeGreaterThan(60);
    expect(new Set(all).size).toBe(all.length);
  });

  it.each([
    "fall",
    "drift",
    "hover",
    "twinkle",
  ] as const)("ends its loops together, on few moments: %s", (motion) => {
    for (const { sway, particles } of layoutField(field({ motion }))) {
      const cycles = particles.flatMap(({ path, turn, glint }) => [
        turn,
        glint,
        // A way across has to begin at its particle's place.
        motion === "hover" ? path : undefined,
      ]);
      for (const cycle of [sway, ...cycles]) {
        if (!cycle) continue;
        expect(Math.abs(cycle.seconds % BEAT)).toBe(0);
        expect(Math.abs(cycle.delay % BEAT)).toBe(0);
        // One that waits for its turn would join the common clock late.
        expect(cycle.delay).toBeLessThan(0);
        expect(cycle.delay).toBeGreaterThanOrEqual(-cycle.seconds);
      }
    }
  });

  it("carries many particles with few winds", () => {
    for (const motion of ["fall", "hover"] as const) {
      const groups = layoutField(field({ motion }));
      // The far layer has one in every strip, the others two in the margins.
      expect(groups.length).toBeLessThanOrEqual(7);
      for (const { depth, zone, wide, particles } of groups) {
        expect(particles.every((particle) => particle.wide >= wide)).toBe(true);
        const alike = groups.filter(
          (other) => other.depth === depth && other.zone === zone,
        );
        expect(alike.length).toBeLessThanOrEqual(depth === "far" ? 1 : 2);
      }
    }
  });

  it("is spread over the whole height at time zero, in no rows", () => {
    for (const seed of ["winter", "spring", "harvest"]) {
      const margins = inZone(particlesOf({ seed }), "left", "right");
      for (const quarter of [0, 1, 2, 3]) {
        const inside = margins.filter(({ y }) => Math.floor(y * 4) === quarter);
        expect(inside.length).toBeGreaterThan(margins.length / 8);
      }
      const heights = margins.map(({ y }) => y).sort((a, b) => a - b);
      expect(new Set(heights).size).toBe(heights.length);
      // Neighbours keep a distance that is never the same twice in a row.
      const left = inZone(particlesOf({ seed }), "left");
      const nearest = left.map((one) =>
        Math.min(
          ...left
            .filter((other) => other !== one)
            .map((other) =>
              Math.hypot((one.x - other.x) * 627, (one.y - other.y) * 1340),
            ),
        ),
      );
      expect(Math.min(...nearest)).toBeGreaterThan(20);
    }
  });

  it.each([
    ["fall", "y"],
    ["rise", "y"],
    ["drift", "x"],
  ] as const)("starts every particle at its own place: %s", (motion, along) => {
    for (const particle of particlesOf({ motion })) {
      const { delay, seconds } = particle.path ?? { delay: 0, seconds: 1 };
      expect(-delay / seconds / PASSES[0]).toBeCloseTo(particle[along], 2);
    }
  });

  it("rests on one side or the other, within its tilt", () => {
    const all = particlesOf({
      far: undefined,
      middle: layer({ count: 40, tilt: 30 }),
      near: undefined,
    });
    for (const { face, tilt } of all) {
      // From its edge a sheet of paper is only a line.
      expect(Math.abs(Math.cos((face * Math.PI) / 180))).toBeGreaterThan(0.8);
      expect(Math.abs(tilt)).toBeLessThanOrEqual(30);
    }
    const turned = particlesOf({}, "middle").map(({ tilt }) => Math.abs(tilt));
    expect(Math.max(...turned)).toBeGreaterThan(90);
  });

  it("moves large particles faster than small ones", () => {
    const bySize = particlesOf({}, "middle").sort((a, b) => a.size - b.size);
    const pace = (part: PlacedParticle[]) =>
      part.reduce((sum, { path }) => sum + (path?.seconds ?? 0), 0) /
      part.length;
    expect(pace(bySize.slice(-7))).toBeLessThan(pace(bySize.slice(0, 7)));
  });

  it("never leaves a wind without a particle on a smaller surface", () => {
    for (const count of [1, 2, 3, 7, 12, 16]) {
      const groups = layoutField(
        field({ near: layer({ count, zone: "margins" }) }),
      );
      for (const { particles, wide } of groups) {
        expect(particles[0].tall).toBe(1);
        expect(particles[0].wide).toBe(wide);
        // particles.css hides no other wind than one that begins with step 2.
        expect([1, 2]).toContain(wide);
      }
      expect(
        groups.some(({ depth, wide }) => depth === "near" && wide === 1),
      ).toBe(true);
    }
  });

  it("stands still without a single period", () => {
    const still = particlesOf({
      motion: "still",
      far: layer({ count: 160, seconds: undefined }),
      middle: undefined,
      near: undefined,
    });
    expect(still).toHaveLength(160);
    for (const { path, turn, glint } of still) {
      expect([path, turn, glint]).toEqual([undefined, undefined, undefined]);
    }
  });

  it.each([
    [{ far: layer({ count: MAX_MOVING }) }, /moving particles, the budget is/],
    [{ far: layer({ count: 1.5 }) }, /far needs a whole count/],
    [{ far: layer({ sprites: [] }) }, /far has no sprites/],
    [{ far: layer({ size: [9, 4] }) }, /far sizes run backwards/],
    [{ far: layer({ seconds: undefined }) }, /far moves and needs seconds/],
    [{ far: layer({ seconds: [50, 30] }) }, /far seconds run backwards/],
    [{ far: layer({ twinkle: 0.4 }) }, /far would flash/],
  ] as const)("refuses a field that would look or run badly: %#", (changes, message) => {
    expect(() => layoutField(field(changes))).toThrow(message);
  });
});
