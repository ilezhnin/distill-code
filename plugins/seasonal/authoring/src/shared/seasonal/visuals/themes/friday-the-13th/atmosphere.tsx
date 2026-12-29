// A street in the fog: the lamp in the lower left corner, the mirror that shows it in the
// upper right one, and a few splinters between them.
import {
  Cast,
  createParticles,
  cutting,
  Fold,
  type Folded,
  Paper,
  polygon,
  Sheet,
  SoftDot,
} from "../../kit";
import type { SeasonalAtmosphereProps } from "../../theme";
import { Corner } from "./corner";
import { StreetLamp } from "./lamp";
import { HandMirror } from "./mirror";

/** Splinters of the mirror, each folded once along its length. */
const long = {
  lit: polygon([
    [-1.6, -10.4],
    [1.4, 9.6],
    [-3.6, 3.4],
  ]),
  shade: polygon([
    [-1.6, -10.4],
    [4.6, 1.4],
    [1.4, 9.6],
  ]),
};
const broad = {
  lit: polygon([
    [-7.6, -4.4],
    [1.6, -7.8],
    [0.4, 7.4],
  ]),
  shade: polygon([
    [1.6, -7.8],
    [7.4, 0.6],
    [0.4, 7.4],
  ]),
};
const sliver = {
  lit: polygon([
    [-6.4, 4.8],
    [1.2, -8.4],
    [2.2, 0.6],
  ]),
  shade: polygon([
    [2.2, 0.6],
    [5.4, 6.6],
    [-6.4, 4.8],
  ]),
};
/** On its front the glass still holds a corner of the lamp's light. */
const glass = (shape: Folded, light: string) => ({
  ...cutting("shard", 12, shape),
  front: (
    <Paper viewBox="-12 -12 24 24">
      <Cast step={2}>
        <Fold tone="shard" {...shape} />
        <Sheet tone="spark" edge={0} d={light} />
      </Cast>
    </Paper>
  ),
});
const splinter = glass(
  long,
  polygon([
    [-3, -0.6],
    [0, 0.4],
    [1.4, 9.6],
    [-3.6, 3.4],
  ]),
);
const flat = glass(
  broad,
  polygon([
    [-4.4, 0.4],
    [1, -0.8],
    [0.4, 7.4],
  ]),
);
const warm = cutting("spark", 12, sliver);

const Splinters = createParticles({
  // With this one nothing rests on the lamp, the cat or the mirror in a still picture.
  seed: "seven-years",
  motion: "fall",
  lean: 0.1,
  sway: 30,
  gust: 64,
  far: {
    count: 24,
    size: [3, 6],
    opacity: 0.6,
    seconds: [88, 130],
    sprites: [<SoftDot key="mist" color="var(--friday-mote)" />],
  },
  middle: {
    count: 14,
    size: [12, 21],
    opacity: 1,
    seconds: [58, 84],
    sprites: [splinter, flat, warm, flat, splinter, flat],
    zone: "margins",
    turn: { kind: "flutter", seconds: 8 },
  },
  near: {
    count: 4,
    size: [30, 40],
    opacity: 0.9,
    seconds: [40, 52],
    sprites: [flat, splinter],
    zone: "margins",
    turn: { kind: "flutter", seconds: 10 },
    blur: 1.1,
  },
});

export const FridayStage = ({ placement }: SeasonalAtmosphereProps) => (
  <span className="friday-paper">
    {placement === "shell" && <Corner />}
    <StreetLamp />
    <HandMirror />
    <Splinters />
  </span>
);
