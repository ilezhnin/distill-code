// The focal point: the goose among the stars with the lamp in its heart. It glides,
// and three or four times a minute it beats its wings once.
import { useId } from "react";
import {
  Cast,
  disc,
  Fold,
  type Folded,
  Lamp,
  MarginPiece,
  Paper,
  type Point,
  Sheet,
  star,
} from "../../kit";
import { Chart, MilkyWay } from "./chart";
import {
  bill,
  body,
  HEART,
  lace,
  line,
  SHOULDER,
  STARS,
  type StarName,
  starAt,
  tail,
  wing,
} from "./skyGoose";

const SIZE = { width: 330, height: 310 };
/** The goose still reads at 92px, which is what Home has beside a sidebar in a window
 * of 1333px. */
const LEAST = 0.28;
/** How far the star in its heart lights the wings, and along the neck to the face. */
const lamp = [HEART[0], HEART[1], 172] as const;
const farLamp = [HEART[0], HEART[1], 262] as const;
const heart = starAt("heart");
const percent = ([x, y]: Point) =>
  `${((x / SIZE.width) * 100).toFixed(2)}% ${((y / SIZE.height) * 100).toFixed(2)}%`;

/** Light around the pricked stars. It lies in the drawing, so it moves with it. */
function Halos({ at }: { at: readonly (readonly [number, number, number])[] }) {
  const id = useId();
  return (
    <>
      <radialGradient id={id}>
        <stop offset="0" stopColor="var(--perseids-halo)" stopOpacity="0.95" />
        <stop
          offset="0.3"
          stopColor="var(--perseids-halo)"
          stopOpacity="0.42"
        />
        <stop
          offset="0.62"
          stopColor="var(--perseids-halo)"
          stopOpacity="0.11"
        />
        <stop offset="1" stopColor="var(--perseids-halo)" stopOpacity="0" />
      </radialGradient>
      {at.map(([x, y, r]) => (
        <circle key={`${x}/${y}`} cx={x} cy={y} r={r} fill={`url(#${id})`} />
      ))}
    </>
  );
}

/** Stars of the figure, pricked through the paper, with what joins them. */
function Pricked({
  names,
  lines,
  holes = "",
}: {
  names: readonly StarName[];
  lines: string;
  holes?: string;
}) {
  const stars = names.map((name) => {
    const [x, y] = starAt(name);
    const { lit, shade } = star({
      x,
      y,
      r: STARS[name][2] * 1.7,
      points: 4,
      inner: 0.26,
    });
    return lit + shade;
  });
  return (
    <>
      <Halos
        at={names.map(
          (name) => [...starAt(name), STARS[name][2] * 3.6] as const,
        )}
      />
      <path className="perseids-line" d={lines} />
      <Sheet tone="star" edge={0} d={holes + stars.join("")} />
    </>
  );
}

const wings = ([-1, 1] as const).map((side) => {
  const own = side < 0 ? "left" : "right";
  const names = [`${own}Wrist`, `${own}Hand`, `${own}Tip`] as const;
  const joint = SHOULDER[own];
  return {
    ...wing(side),
    side: own,
    names,
    lines: line(joint, ...names),
    holes: lace(side)
      .map((hole) => disc(...hole))
      .join(""),
    // It turns in its joint, where its hairline leaves the body.
    origin: percent(joint),
  };
});

function Feathers({ of }: { of: readonly Folded[] }) {
  return (
    <Cast step={3}>
      {of.map(({ lit, shade }) => (
        <Cast key={lit} step={1}>
          <Sheet tone="plume" lamp={lamp} d={lit} />
          <Sheet tone="plume-dark" lamp={lamp} edge={0} d={shade} />
        </Cast>
      ))}
    </Cast>
  );
}

const box = `0 0 ${SIZE.width} ${SIZE.height}`;
const small = star({
  x: heart[0],
  y: heart[1],
  r: 11,
  points: 4,
  turn: 45,
  inner: 0.34,
});
const large = star({ x: heart[0], y: heart[1], r: 21, points: 4, inner: 0.2 });

export function Goose() {
  return (
    <span
      className="perseids-goose"
      style={{ transformOrigin: percent(HEART) }}
    >
      <Paper viewBox={box}>
        <Feathers of={tail} />
      </Paper>
      {wings
        .toReversed()
        .map(({ side, origin, feathers, coverts, ...pricked }) => (
          <span
            key={side}
            className="perseids-wing"
            data-side={side}
            style={{ transformOrigin: origin }}
          >
            <Paper viewBox={box}>
              <Feathers of={feathers} />
              {coverts.map((d, row) => (
                <Cast key={d} step={2}>
                  <Sheet tone={row ? "down" : "covert"} lamp={lamp} d={d} />
                </Cast>
              ))}
              <Pricked {...pricked} />
            </Paper>
          </span>
        ))}
      <Paper viewBox={box}>
        <Cast step={3}>
          <Fold tone="beak" edge={0} {...bill} />
          <Cast step={1}>
            <Sheet tone="down" lamp={farLamp} d={body.lit} />
            <Sheet tone="belly" lamp={farLamp} edge={0} d={body.shade} />
          </Cast>
        </Cast>
        <Halos at={[[heart[0], heart[1], 40]]} />
        <Pricked
          names={["tail", "neck", "beak"]}
          lines={
            line("tail", "heart", "neck", "beak") +
            line("heart", SHOULDER.left) +
            line("heart", SHOULDER.right)
          }
        />
        <Fold tone="radiant" {...small} />
        <Fold tone="radiant" {...large} />
      </Paper>
    </span>
  );
}

/** The chart lies in the light of the lamp and under the goose. Where it has no room
 * the goose brings its own reach of the river. */
export const Radiant = () => (
  <span className="perseids-radiant">
    <MarginPiece side="left" anchor="top-corner" {...SIZE} least={LEAST}>
      <Lamp
        hues={[
          "var(--perseids-ice)",
          "var(--perseids-azure)",
          "var(--perseids-violet)",
          "var(--perseids-indigo)",
        ]}
        x={heart[0]}
        y={heart[1]}
        reach={430}
        edge
      />
    </MarginPiece>
    <Chart />
    <MarginPiece side="left" anchor="top-corner" {...SIZE} least={LEAST}>
      <Paper viewBox={box} className="perseids-reach">
        <MilkyWay to={212} />
      </Paper>
      <Goose />
    </MarginPiece>
  </span>
);
