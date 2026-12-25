// What the punch leaves on the floor, and here it falls all night: the small bits
// of the cards, with two faces, and a bracket now and then.
import { createParticles, cutting, disc, polygon } from "../../kit";
import { rect } from "./punch";

/** A chad is as small and as slim as the hole it left. */
const chad = rect({ x: -4.7, y: -9.4, width: 9.4, height: 18.8 }, 0.8);
const round = disc(0, 0, 6.4);
/** The corner that every card loses. */
const corner = polygon(
  [
    [-8, 7],
    [8, 7],
    [8, -8.6],
  ],
  0.8,
);
/** Folded out of a strip: two kinds, too few of them to read as code. */
const angle = polygon(
  [
    [3.8, -9.4],
    [7.4, -6.4],
    [0, 0],
    [7.4, 6.4],
    [3.8, 9.4],
    [-6.4, 0],
  ],
  0.6,
);
const bracket = polygon(
  [
    [-5, -10],
    [5, -10],
    [5, -6.4],
    [-1, -6.4],
    [-1, 6.4],
    [5, 6.4],
    [5, 10],
    [-5, 10],
  ],
  0.6,
);

const R = 11;
const manila = cutting("chad", R, chad);
const mint = cutting("mint", R, chad);
const rose = cutting("rose", R, chad);
const bit = cutting("chad", R, round);
const snip = cutting("chad", R, corner);

/** Three depths, each clearly larger than the one behind it. */
const Beside = createParticles({
  // With this seed the large ones seldom ride on an edge of the panel.
  seed: "programmers-chads-278",
  motion: "fall",
  lean: 0.22,
  sway: 30,
  gust: 110,
  far: {
    count: 20,
    size: [8, 12],
    opacity: 0.8,
    seconds: [54, 70],
    sprites: [manila, bit, mint, manila, snip, manila, rose],
    zone: "margins",
    turn: { kind: "flutter", seconds: 6 },
    tilt: 40,
  },
  middle: {
    count: 22,
    size: [20, 26],
    opacity: 1,
    seconds: [36, 50],
    sprites: [manila, bit, mint, manila, snip, rose, manila],
    zone: "margins",
    turn: { kind: "flutter", seconds: 6 },
    tilt: 34,
  },
  near: {
    count: 6,
    size: [42, 48],
    opacity: 1,
    seconds: [25, 31],
    sprites: [
      manila,
      cutting("mint", R, bracket),
      snip,
      rose,
      cutting("chad", R, angle),
      manila,
    ],
    zone: "margins",
    turn: { kind: "flutter", seconds: 7 },
    tilt: 30,
    blur: 0.7,
  },
});

/** A few far away behind the text, also in a window that has no margins. */
const Behind = createParticles({
  seed: "programmers-chads-behind",
  motion: "fall",
  lean: 0.16,
  sway: 26,
  far: {
    count: 11,
    size: [12, 17],
    opacity: 1,
    seconds: [56, 74],
    sprites: [
      cutting("chad-far", R, chad),
      cutting("chad-far", R, round),
      cutting("chad-far", R, chad),
    ],
    zone: "column",
    turn: { kind: "flutter", seconds: 6 },
    tilt: 40,
  },
});

export const Chads = () => (
  <>
    <Behind />
    <Beside />
  </>
);
