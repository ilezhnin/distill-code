// The knotwork band: one strip of paper, gold on one side and leaf on the other. It
// goes out, turns over in a loop and comes back through itself.
import { Cast, type Point, Sheet, strip, trace } from "../../kit";
import { plait } from "./cuts";
import { Weave } from "./plait";

const TONES = ["ribbon", "ribbon-back"];
/** Where it comes out of the grass, and the height of its middle. */
const [FROM, MIDDLE] = [84, -5.6];
/** The crossings before the loop, and from one to the next. */
const [STAGES, STAGE] = [12, 13.5];
/** From the middle of one lane to the middle of the other one. */
const PITCH = 6;
const WIDTH = 3;
/** It opens behind the last crossing, and more upwards: the edge is close below. */
export const LOOP = {
  x: FROM + (STAGES + 0.85) * STAGE,
  y: MIDDLE - PITCH * 0.24,
  r: PITCH * 0.86,
};
const LIGHT = [FROM, MIDDLE - 40, 900] as const;

const weave = plait(2, STAGES);
const place = (along: number, lane: number): Point => [
  FROM + along * STAGE,
  MIDDLE + (lane - 0.5) * PITCH,
];
const strand = (own: number) => {
  const way = Array.from({ length: STAGES * 4 - 1 }, (_, step): Point => {
    const along = step / 4;
    return place(along, weave.lane(own, along));
  });
  const up = weave.lane(own, STAGES) < 0.5 ? 1 : -1;
  const [lastX, lastY] = way[way.length - 1];
  const top = LOOP.y - up * LOOP.r;
  // One soft rise from the crossing to the round.
  const rise = [0.3, 0.62].map(
    (share): Point => [
      lastX + (LOOP.x - lastX) * share,
      lastY + (top - lastY) * Math.sin((share * Math.PI) / 2),
    ],
  );
  const round = [90, 60, 30, 8, -8].map((degrees): Point => {
    const angle = (up * degrees * Math.PI) / 180;
    return [
      LOOP.x + Math.cos(angle) * LOOP.r * 1.15,
      LOOP.y - Math.sin(angle) * LOOP.r,
    ];
  });
  return strip(trace([...way, ...rise, ...round], 1.4), WIDTH);
};
// Behind the last crossing the strands leave their lanes, so it is not drawn again.
const crossings = weave.crossings.slice(0, -1);
const [last] = weave.crossings.slice(-1);
const strands = [last.under, last.over].map((own) => ({ own, d: strand(own) }));

export const Band = () => (
  <Cast step={1}>
    {strands.map(({ own, d }) => (
      <Sheet key={own} tone={TONES[own]} lamp={LIGHT} d={d} />
    ))}
    <Weave
      plait={{ ...weave, crossings }}
      tones={TONES}
      place={place}
      width={() => WIDTH}
      lamp={LIGHT}
      shadow={1}
    />
  </Cast>
);
