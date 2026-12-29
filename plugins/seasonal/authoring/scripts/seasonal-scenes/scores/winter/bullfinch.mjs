// The bullfinch lands, and the snow gives way under it.
import {
  bits,
  blink,
  cards,
  flap,
  over,
  shake,
  sequence,
} from "../../moves.mjs";

const END = 12.8;
const GROUND = 29.2;
/** The mound it lands on. */
const MOUND = 27.4;
/** Under the edge, where nobody sees a thing. */
const AWAY = 58;

const RISE = 0.45;
const LAND = 1.42;
const CRACK = 2.7;
const FALL = 3.75;
const PLOP = 4.75;
const POP = 5.9;
const SHAKE = 6.45;
const SLIDE = 8.75;
const LEAVE = 10.9;

const HOLE = 112;
const RIM = 139;

/** From the hips to the ground. */
const LEG = 3.8;
/** The body gives at the landing and gathers for the start. */
const dip = [
  [0, 0],
  [LAND, 0],
  [LAND + 0.07, 1.5, "out"],
  [LAND + 0.24, -0.5, "sway"],
  [LAND + 0.42, 0, "sway"],
  [LEAVE - 0.3, 0],
  [LEAVE - 0.03, 1.6, "sway"],
  [LEAVE + 0.06, -0.6, "out"],
  [LEAVE + 0.3, 0, "sway"],
];
/** Legs that keep the feet on the ground meanwhile. */
const legs = dip
  .filter(([at]) => at >= LAND && at < LEAVE)
  .map(([at, down, ease]) => [at, [1, (LEG - down) / LEG], ease]);

export default {
  scene: "bullfinch",
  seconds: END,
  prefix: "winter",
  css: "shared/scenes.css",
  floor: MOUND,
  stands: { legs: [[0, LEG]] },
  parts: {
    bank: {},
    bird: {},
    legs: { in: "bird", pin: [0, -LEG] },
    body: { in: "bird", pin: [0, -9] },
    "far-wing": { in: "body", pin: [1.6, -3] },
    tail: { in: "body", pin: [-7.4, 3.6] },
    head: { in: "body", pin: [3, -4.6] },
    side: { in: "head" },
    eye: { in: "side", pin: [3.6, -5.4] },
    front: { in: "head" },
    eyes: { in: "front", pin: [1, -5.2] },
    cap: { in: "head", pin: [1.2, -8.6] },
    wing: { in: "body", pin: [-1.1, -2.5] },
    "wing-shut": { in: "wing" },
    "wing-open": { in: "wing" },
    hollow: { pin: [HOLE, 34] },
    crust: {},
    "crust-left": { pin: [80, 33.4] },
    "crust-right": { pin: [145, 33.4] },
    "chunk-a": {},
    "chunk-b": {},
    "crumb-a": {},
    "crumb-b": {},
    "crumb-c": {},
    "crumb-d": {},
    "crumb-e": {},
    "crumb-f": {},
  },
  poses: {
    // The set comes up and goes down like the scenery of a paper theatre.
    bank: {
      y: [
        [0, 8],
        [0.55, 0, "out"],
        [END - 0.75, 0],
        [END - 0.2, 8, "in"],
      ],
    },
    crust: {
      y: [
        [0, 12],
        [0.55, 0, "out"],
        [LAND, 0],
        [LAND + 0.08, 1.1, "out"],
        [LAND + 0.4, 0.4, "sway"],
      ],
      o: [
        [0, 1],
        [CRACK, 0, "cut"],
      ],
    },

    hollow: {
      y: [
        [0, 12],
        [0.55, 0, "out"],
        [END - 0.9, 0],
        [END - 0.3, 12, "in"],
      ],
    },

    bird: {
      x: [
        [0, 50],
        [RISE, 50],
        [LAND - 0.12, 109, "sway"],
        [LAND, HOLE, "out"],
        [POP + 0.02, HOLE],
        [POP + 0.42, RIM, "linear"],
        [LEAVE, RIM],
        [LEAVE + 1.05, 222, "in"],
      ],
      y: [
        [0, AWAY],
        [RISE, AWAY],
        [RISE + 0.42, 23.6, "out"],
        [LAND - 0.32, 24.6, "sway"],
        [LAND, MOUND, "in"],
        [CRACK, MOUND],
        [CRACK + 0.06, MOUND + 1.8, "in"],
        [FALL, MOUND + 1.8],
        [FALL + 0.14, 40.6, "drop"],
        [FALL + 0.3, 38, "out"],
        [FALL + 0.5, 38.8, "sway"],
        [PLOP, 38.8],
        [PLOP + 0.07, 40.6, "out"],
        [PLOP + 0.35, 38.8, "sway"],
        [POP - 0.4, 38.8],
        [POP - 0.08, 42.4, "out"],
        [POP + 0.2, 26.8, "throw"],
        [POP + 0.42, GROUND, "drop"],
        [LEAVE, GROUND],
        [LEAVE + 0.3, 25, "out"],
        [LEAVE + 0.52, 26.6, "sway"],
        [LEAVE + 0.72, 25, "sway"],
        [LEAVE + 1.2, AWAY, "in"],
        [LEAVE + 1.35, AWAY + 16, "linear"],
      ],
      r: [
        [0, -24],
        [RISE, -24],
        [RISE + 0.4, 4, "sway"],
        [LAND - 0.3, -22, "sway"],
        [LAND, -10, "out"],
        [LAND + 0.12, 5, "out"],
        [LAND + 0.4, 0, "sway"],
        [CRACK, 0],
        [CRACK + 0.06, 5, "out"],
        [FALL, 5],
        [FALL + 0.14, 0, "out"],
        [POP - 0.08, 0],
        [POP + 0.14, 16, "sway"],
        [POP + 0.42, -7, "sway"],
        [POP + 0.62, 0, "sway"],
        [LEAVE - 0.3, 0],
        [LEAVE - 0.02, 9, "sway"],
        [LEAVE + 0.2, -16, "out"],
        [LEAVE + 0.6, 2, "sway"],
        [LEAVE + 1.1, 22, "sway"],
      ],
    },
    // Tucked up in the air, stretched out before they touch down.
    legs: {
      y: dip,
      s: [
        [0, [1, 0.2]],
        [LAND - 0.35, [1, 0.2]],
        [LAND - 0.1, [1, 1.05], "out"],
        ...legs,
        [LEAVE + 0.06, [1, 1.1], "out"],
        [LEAVE + 0.3, [1, 0.2], "sway"],
      ],
    },
    body: {
      y: dip,
      s: [
        [0, 1],
        [LAND, 1],
        [LAND + 0.07, [1.1, 0.88], "out"],
        [LAND + 0.26, [0.96, 1.05], "sway"],
        [LAND + 0.45, 1, "sway"],
        [1.95, 1],
        [2.15, [1.05, 1.07], "sway"],
        [CRACK, [1.05, 1.07]],
        [CRACK + 0.08, 0.97, "out"],
        [CRACK + 0.3, 1, "sway"],
        [FALL, 1],
        [FALL + 0.1, [0.94, 1.06], "out"],
        [FALL + 0.34, 1, "sway"],
        [POP - 0.4, 1],
        [POP - 0.08, [1.08, 0.92], "out"],
        [POP + 0.06, [0.95, 1.04], "out"],
        [POP + 0.42, 1, "sway"],
        [POP + 0.5, [1.08, 0.9], "out"],
        [SHAKE, 1, "sway"],
        [SHAKE + 0.35, 1.13, "sway"],
        [LEAVE - 0.75, 1.13],
        [LEAVE - 0.4, 1, "sway"],
        [LEAVE - 0.03, [1.07, 0.92], "sway"],
        [LEAVE + 0.08, [0.95, 1.05], "out"],
        [LEAVE + 0.4, 1, "sway"],
      ],
      r: sequence(
        [[0, 0]],
        shake(SHAKE, SHAKE + 1.05, {
          hz: 8.5,
          amount: 8,
          grow: 0.2,
          fade: 0.35,
        }),
      ),
    },
    head: {
      r: sequence(
        [
          [0, 14],
          [RISE + 0.3, 14],
          [LAND, 8, "sway"],
          [LAND + 0.14, -6, "out"],
          [LAND + 0.5, 0, "sway"],
          // Proud of the landing.
          [1.95, 0],
          [2.05, -9, "out"],
          [CRACK, -9],
          [CRACK + 0.07, 0, "out"],
          // Down at its feet, and then at the reader.
          [CRACK + 0.3, 0],
          [CRACK + 0.38, 30, "out"],
          [CRACK + 0.66, 30],
          [CRACK + 0.74, 0, "out"],
          [PLOP, 0],
          [PLOP + 0.06, 4, "out"],
          [PLOP + 0.4, 0, "sway"],
        ],
        shake(SHAKE, SHAKE + 1.1, {
          hz: 8.5,
          amount: -15,
          grow: 0.2,
          fade: 0.35,
        }),
        // Asks what that was, and the cap slides off.
        [
          [SLIDE - 0.35, 0],
          [SLIDE - 0.05, 17, "sway"],
          [SLIDE + 0.32, 17],
          [SLIDE + 0.42, 30, "out"],
          [SLIDE + 0.95, 30],
          [SLIDE + 1.05, 0, "out"],
          [LEAVE - 0.55, 0],
          [LEAVE - 0.45, -6, "out"],
          [LEAVE - 0.03, 4, "sway"],
          [LEAVE + 0.3, 12, "sway"],
        ],
      ),
      y: [
        [0, 0],
        [CRACK + 0.38, 0],
        [FALL, 0],
        [FALL + 0.12, -1.4, "out"],
        [FALL + 0.26, 1.6, "out"],
        [FALL + 0.6, 0.6, "sway"],
        [PLOP, 0.6],
        [PLOP + 0.07, 2.4, "out"],
        [PLOP + 0.4, 0.6, "sway"],
        [POP - 0.4, 0.6],
        [POP - 0.08, 2, "out"],
        [POP + 0.22, 1.4, "sway"],
        [POP + 0.5, 0, "sway"],
        [SHAKE + 0.3, 0],
        [SHAKE + 0.6, 1.2, "sway"],
        [LEAVE - 0.75, 1.2],
        [LEAVE - 0.4, 0, "sway"],
      ],
    },
    // The turn of a paper head: it gets narrow, the card is exchanged, it gets wide.
    ...cards([
      [CRACK + 0.66, "front"],
      [POP + 0.02, "side"],
      [SHAKE + 1.2, "front"],
      [SLIDE + 0.32, "side"],
      [SLIDE + 0.95, "front"],
      [LEAVE - 0.55, "side"],
    ]),
    eyes: {
      s: [
        [0, 1],
        [CRACK + 0.8, 1],
        [CRACK + 0.9, 1.35, "out"],
        [FALL + 0.6, 1.35],
        [FALL + 0.7, 1, "sway"],
        ...blink(PLOP + 0.02),
        ...blink(PLOP + 0.62),
        ...blink(SHAKE + 1.75),
        ...blink(SLIDE + 1.45),
      ],
    },
    eye: { s: [[0, 1], ...blink(2.35), ...blink(SLIDE + 0.68)] },
    cap: {
      o: [
        [0, 0],
        [PLOP - 0.34, 1, "cut"],
        [SLIDE + 0.5, 0, "cut"],
      ],
      x: [
        [0, 0],
        [SLIDE - 0.1, 0],
        [SLIDE + 0.12, 5.4, "in"],
        [SLIDE + 0.36, 9, "linear"],
      ],
      y: [
        [0, -30],
        [PLOP - 0.34, -30],
        [PLOP, 0, "drop"],
        [SLIDE - 0.1, 0],
        [SLIDE + 0.12, 2.4, "in"],
        [SLIDE + 0.36, 24, "drop"],
      ],
      r: [
        [0, -20],
        [PLOP - 0.34, -20],
        [PLOP, 0, "linear"],
        [SLIDE - 0.1, 0],
        [SLIDE + 0.12, 20, "in"],
        [SLIDE + 0.36, 70, "linear"],
      ],
      s: [
        [0, 1],
        [PLOP, 1],
        [PLOP + 0.06, [1.2, 0.7], "out"],
        [PLOP + 0.3, 1, "spring"],
      ],
    },

    // Shut on the ground, open in the air.
    "wing-shut": {
      o: [
        [0, 0],
        [LAND + 0.1, 1, "cut"],
        [FALL + 0.03, 0, "cut"],
        [FALL + 0.85, 1, "cut"],
        [POP, 0, "cut"],
        [POP + 0.46, 1, "cut"],
        [LEAVE, 0, "cut"],
      ],
    },
    "wing-open": {
      o: [
        [0, 1],
        [LAND + 0.1, 0, "cut"],
        [FALL + 0.03, 1, "cut"],
        [FALL + 0.85, 0, "cut"],
        [POP, 1, "cut"],
        [POP + 0.46, 0, "cut"],
        [LEAVE, 1, "cut"],
      ],
      s: beats(0),
    },
    "far-wing": {
      o: [
        [0, 1],
        [LAND + 0.1, 0, "cut"],
        [FALL + 0.03, 1, "cut"],
        [FALL + 0.85, 0, "cut"],
        [POP, 1, "cut"],
        [POP + 0.46, 0, "cut"],
        [LEAVE, 1, "cut"],
      ],
      s: beats(0.02),
    },
    wing: {
      r: sequence(
        [[0, 0]],
        shake(SHAKE, SHAKE + 1.05, {
          hz: 8.5,
          amount: 13,
          around: 0,
          grow: 0.2,
          fade: 0.35,
        }),
      ),
    },
    tail: {
      r: [
        [0, 0],
        [2.1, 0],
        [2.18, 30, "out"],
        [2.28, 30],
        [2.4, 0, "sway"],
      ],
    },

    "crust-left": {
      o: [
        [0, 0],
        [CRACK, 1, "cut"],
      ],
      r: [
        [0, 0],
        [CRACK, 0],
        [CRACK + 0.06, 3.2, "in"],
        [FALL, 3.2],
        [FALL + 0.12, 6, "in"],
        [FALL + 0.3, -6, "out"],
        [FALL + 0.55, -3.6, "sway"],
        [POP - 0.05, -3.6],
        [POP + 0.08, -9, "out"],
        [POP + 0.4, 9, "in"],
        [POP + 0.6, 7.4, "sway"],
      ],
      x: [
        [0, 0],
        [POP, 0],
        [POP + 0.42, -3.6, "in"],
      ],
      y: [
        [0, 0],
        [END - 0.9, 0],
        [END - 0.3, 12, "in"],
      ],
    },
    "crust-right": {
      o: [
        [0, 0],
        [CRACK, 1, "cut"],
      ],
      r: [
        [0, 0],
        [CRACK, 0],
        [CRACK + 0.06, -2.6, "in"],
        [FALL, -2.6],
        [FALL + 0.12, -5, "in"],
        [FALL + 0.32, 5.4, "out"],
        [FALL + 0.58, 3, "sway"],
        [POP, 3],
        [POP + 0.12, 8, "out"],
        [POP + 0.46, -8.4, "in"],
        [POP + 0.68, -6.8, "sway"],
      ],
      x: [
        [0, 0],
        [POP, 0],
        [POP + 0.48, 3.4, "in"],
      ],
      y: [
        [0, 0],
        [END - 0.9, 0],
        [END - 0.3, 12, "in"],
      ],
    },
    "chunk-a": {
      ...bits([
        [FALL + 0.05, 105, 12, 90, FALL + 0.62],
        [POP - 0.02, 107, 9, 95, POP + 0.5],
      ]),
      r: [
        [0, 0],
        [FALL + 0.05, 0],
        [FALL + 0.62, -230, "linear"],
        [POP - 0.02, -230],
        [POP + 0.5, -400, "linear"],
      ],
    },
    "chunk-b": {
      ...bits([
        [FALL + 0.06, 118, 14, 135, FALL + 0.7],
        [POP, 116, 8, 124, POP + 0.48],
      ]),
      r: [
        [0, 0],
        [FALL + 0.06, 0],
        [FALL + 0.7, 260, "linear"],
        [POP, 260],
        [POP + 0.48, 400, "linear"],
      ],
    },

    "crumb-a": bits([
      [FALL + 0.08, 107, 15, 88, FALL + 0.78],
      [POP + 0.02, 108, 12, 92, POP + 0.6],
      [SHAKE + 0.2, 131, 14, 116, SHAKE + 0.8],
    ]),
    "crumb-b": bits([
      [FALL + 0.06, 116, 20, 134, FALL + 0.86],
      [POP + 0.04, 118, 16, 128, POP + 0.7],
      [SHAKE + 0.3, 146, 15, 160, SHAKE + 0.9],
    ]),
    "crumb-c": bits([
      [FALL + 0.1, 104, 9, 95, FALL + 0.6],
      [SHAKE + 0.42, 132, 18, 121, SHAKE + 1.06],
    ]),
    "crumb-d": bits([
      [FALL + 0.09, 119, 11, 128, FALL + 0.64],
      [SHAKE + 0.52, 145, 18, 156, SHAKE + 1.18],
    ]),
    "crumb-e": bits([
      [FALL + 0.07, 110, 23, 101, FALL + 0.9],
      [SHAKE + 0.64, 131, 13, 113, SHAKE + 1.24],
    ]),
    "crumb-f": bits([
      [FALL + 0.12, 114, 17, 122, FALL + 0.8],
      [SHAKE + 0.72, 146, 12, 165, SHAKE + 1.3],
      [SLIDE + 0.36, 151, 4, 156, SLIDE + 0.62],
    ]),
  },
  loose: {
    tail: { hz: 3.4, damping: 0.3, drag: 0.12, limit: 34, along: 165 },
  },
};

/** Wings as cards that hinge at the shoulder: 1 is down, -1 is up. */
function beats(late) {
  const stroke = (from, to, count) =>
    flap(from + late, to + late, {
      beats: count,
      up: [1, -1],
      down: [0.94, 0.85],
    });
  return over(
    sequence(
      [[0, [1, -1]]],
      stroke(RISE - 0.05, LAND - 0.38, 5),
      [
        [LAND - 0.38 + late, [1, -1]],
        [LAND - 0.3 + late, [1, -0.8], "sway"],
      ],
      stroke(LAND - 0.3, LAND + 0.1, 4),
      [
        [FALL + late, [1, 0.6]],
        [FALL + 0.12 + late, [1, -1], "out"],
        [FALL + 0.5 + late, [1, -0.9]],
        [FALL + 0.84 + late, [1, 0.4], "in"],
      ],
      [
        [POP + late, [1, 0.6]],
        [POP + 0.12 + late, [1, -1], "out"],
        [POP + 0.24 + late, [1, 0.8], "sway"],
        [POP + 0.34 + late, [1, -0.6], "sway"],
        [POP + 0.45 + late, [1, 0.6], "sway"],
      ],
      [
        [LEAVE - 0.04 + late, [1, 0.5]],
        [LEAVE + 0.02 + late, [1, -1], "out"],
      ],
      stroke(LEAVE + 0.02, LEAVE + 1.25, 9),
    ),
  );
}
