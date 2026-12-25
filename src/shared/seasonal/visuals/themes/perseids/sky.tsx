// What moves in the open sky: the meteors, a few stars that glint, and motes. The other
// stars are still.
import {
  createParticles,
  MarginPiece,
  Paper,
  Sheet,
  SoftDot,
  star,
} from "../../kit";
import { SKY } from "./chart";

/** One line of light: nothing at its tail, its full width just behind the head. */
export function Meteor({ line }: { line: string }) {
  return (
    <span className="perseids-meteor" data-line={line}>
      <span className="perseids-trail" />
      <span className="perseids-head" />
    </span>
  );
}

export function Meteors() {
  return (
    <>
      <MarginPiece side="left" anchor="top-corner" {...SKY} least={0.3}>
        <Meteor line="left" />
      </MarginPiece>
      <MarginPiece side="right" anchor="top-corner" {...SKY} least={0.3}>
        <Meteor line="right" />
      </MarginPiece>
    </>
  );
}

const spark = (r: number, inner: number) => {
  const { lit, shade } = star({ r, points: 4, inner });
  return (
    <Paper viewBox="-10 -10 20 20">
      <Sheet tone="star" edge={0} d={lit + shade} />
    </Paper>
  );
};

export const Stars = createParticles({
  seed: "perseids-stars",
  motion: "still",
  far: {
    count: 104,
    size: [2, 3.4],
    opacity: 0.5,
    sprites: [<SoftDot key="dot" color="var(--perseids-star)" />],
  },
  middle: {
    count: 40,
    size: [4.4, 8],
    opacity: 0.7,
    sprites: [
      spark(9, 0.3),
      <SoftDot key="blue" color="var(--perseids-star-blue)" />,
      spark(9, 0.34),
    ],
    zone: "margins",
    upright: true,
  },
});
export const Glints = createParticles({
  seed: "perseids-glints",
  motion: "twinkle",
  near: {
    count: 14,
    size: [8, 15],
    opacity: 0.9,
    seconds: [6, 11],
    sprites: [spark(9.6, 0.2), spark(8.4, 0.24)],
    zone: "margins",
    upright: true,
  },
});
export const Motes = createParticles({
  seed: "perseids-motes",
  motion: "hover",
  sway: 26,
  gust: 30,
  far: {
    count: 14,
    size: [3, 5],
    opacity: 0.4,
    seconds: [48, 76],
    sprites: [<SoftDot key="mote" color="var(--perseids-mote)" />],
  },
  near: {
    count: 6,
    size: [7, 11],
    opacity: 0.32,
    seconds: [30, 44],
    sprites: [<SoftDot key="mote" color="var(--perseids-mote)" />],
    zone: "margins",
  },
});
