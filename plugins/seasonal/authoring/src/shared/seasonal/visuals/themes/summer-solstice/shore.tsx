// The window's own corner under the sidebar: the far end of the lake, where the light of
// the night only just arrives.
import { Cast, hill, Paper, polygon, Sheet, SidebarCorner } from "../../kit";
import { Bending } from "./bending";
import { fringe, glints, type Strip, type Swath, swath } from "./cuts";
import { Glimmer } from "./glimmer";

const [WIDTH, HEIGHT] = [430, 132];

/** The lake is level, as water is. Only the land before it falls to the right, so the
 * picture runs out before the sidebar does. */
const LEVEL = 94;
const fells = hill(
  [
    [-8, 54],
    [34, 40],
    [82, 57],
    [124, 51],
    [180, 72],
    [230, 86],
    [274, LEVEL],
  ],
  LEVEL + 6,
);
const water = polygon([
  [-8, LEVEL],
  [324, LEVEL],
  [324, HEIGHT + 1],
  [-8, HEIGHT + 1],
]);
const path = glints(
  [
    [212, 97.4, 74],
    [206, 101.2, 54],
    [216, 105.2, 40],
    [209, 109.8, 26],
  ],
  1.4,
);
const point = hill(
  [
    [206, HEIGHT + 1],
    [246, 119],
    [288, 104],
    [322, LEVEL + 0.4],
    [352, 102],
    [380, 118],
    [402, HEIGHT + 1],
  ],
  HEIGHT + 1,
);
const tuft = fringe({
  crest: [
    [292, 105],
    [312, 99],
    [334, 99],
    [350, 105],
  ],
  floor: 108,
  tall: (x) => 2 + 13 * Math.exp(-(((x - 316) / 9) ** 2)),
  step: 3.6,
  lean: 0.16,
  seed: "tuft",
});
/** A tongue of land that lies in the water. */
const spit =
  "M-8 86C24 81 62 84 92 91C118 97 146 101 176 104.4C150 107 118 109 92 114L-8 133Z";
const reeds: Strip = {
  crest: [
    [-8, 118],
    [60, 119],
    [140, 125],
    [220, 133],
  ],
  floor: HEIGHT + 1,
  tall: (x) =>
    5 +
    26 * Math.exp(-(((x - 26) / 26) ** 2)) +
    15 * Math.exp(-(((x - 104) / 17) ** 2)),
  step: 4.4,
  lean: 0.12,
  seed: "reeds",
};
/** The tall ones bend, all others are too low for the wind. */
const clump: Swath = [6, 48];

export const Shore = () => (
  <SidebarCorner height={HEIGHT}>
    <Paper viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
      <Cast step={2}>
        <Sheet tone="land-far" d={fells} />
      </Cast>
      <Sheet tone="land-water" edge={0.6} d={water} />
      <Cast step={1}>
        <Sheet tone="land-middle" d={spit} />
        <Sheet tone="land-near" d={tuft} />
        <Sheet tone="land-middle" d={point} />
      </Cast>
    </Paper>
    <Glimmer x={209} y={103} box={[170, 95, 252, 112]} late={5}>
      <Sheet tone="land-glint" edge={0} d={path} />
    </Glimmer>
    <Bending x={27} y={120} swing={5} sway={4.4} box={[2, 80, 54, 124]}>
      <Cast step={2}>
        <Sheet tone="land-near" d={swath(reeds, clump)} />
      </Cast>
    </Bending>
    <Paper
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      style={{ position: "absolute", inset: 0 }}
    >
      <Cast step={2}>
        <Sheet tone="land-near" d={fringe(reeds, clump)} />
      </Cast>
    </Paper>
  </SidebarCorner>
);
