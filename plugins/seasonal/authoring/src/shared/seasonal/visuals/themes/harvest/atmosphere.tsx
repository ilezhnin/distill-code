// The evening after the last load: a low moon in one corner, the straw favour on its
// rod in the other, and leaves and chaff in the air between them.
import {
  createParticles,
  cutting,
  leaf,
  polygon,
  SidebarCorner,
} from "../../kit";
import type { SeasonalAtmosphereProps } from "../../theme";
import { birchLeaf, oakLeaf } from "./cuts";
import { Land } from "./land";
import { Moonrise } from "./moon";
import { Rail } from "./rail";

/** The stalk of a falling leaf belongs to its lit half. */
const stalk = polygon([
  [-0.35, 5.6],
  [0.35, 5.6],
  [0.6, 10.4],
  [-0.2, 10.4],
]);
const fallen = ({ lit, shade }: ReturnType<typeof leaf>) => ({
  lit: lit + stalk,
  shade,
});
const oak = cutting("oak", 11, fallen(oakLeaf(17, 0, 0, 7)));
const birch = cutting("birch", 11, fallen(birchLeaf(15.5, 0, 0, 6.6)));
const rowan = cutting("rowan", 11, fallen(oakLeaf(17, 0, 0, 7)));
const husk = cutting(
  "husk",
  11,
  leaf({ x: 0, y: 7.5, length: 15, width: 4.6, belly: 0.4 }),
);

const Air = createParticles({
  seed: "harvest-leaves",
  motion: "fall",
  lean: 0.24,
  sway: 26,
  gust: 104,
  far: {
    count: 18,
    size: [8, 12],
    opacity: 0.95,
    seconds: [46, 66],
    sprites: [husk],
    turn: { kind: "flutter", seconds: 6 },
  },
  middle: {
    count: 24,
    size: [17, 25],
    opacity: 1,
    seconds: [32, 46],
    sprites: [birch, oak, husk, birch, rowan, oak, birch, husk],
    zone: "margins",
    turn: { kind: "flutter", seconds: 6.6 },
  },
  near: {
    count: 8,
    size: [32, 42],
    opacity: 1,
    seconds: [23, 31],
    sprites: [oak, birch],
    zone: "margins",
    turn: { kind: "flutter", seconds: 8.4 },
  },
});

export const HarvestStage = ({ placement }: SeasonalAtmosphereProps) => (
  <span className="harvest-paper">
    {placement === "shell" && (
      <SidebarCorner height={108}>
        <Land />
      </SidebarCorner>
    )}
    <span className="harvest-dusk">
      <Moonrise placement={placement} />
    </span>
    <Rail />
    <Air />
  </span>
);
