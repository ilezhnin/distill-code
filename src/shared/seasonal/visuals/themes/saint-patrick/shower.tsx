// The answer, upper right: a folded rain cloud in front of the sun, a mobile whose
// drops hang on threads. One of them has caught the light.
import { Cast, Fold, Glow, Hanging, MarginPiece, Paper } from "../../kit";
import { Accordion, type AccordionProps, tip } from "./cloud";
import { drop } from "./cuts";

const [WIDTH, HEIGHT] = [220, 270];
/** Where the thread of the cloud is, and its length. */
const THREAD = { x: 112, length: 44 };

const LINING: AccordionProps = {
  tone: "cloud1",
  puffs: [
    [-54, 47, 15],
    [-34, 31, 21],
    [-3, 25, 25],
    [22, 36, 18],
  ],
  from: -58,
  pitch: 13,
  count: 7,
  base: 58,
  deep: 3,
};
const MIDDLE: AccordionProps = {
  tone: "cloud2",
  puffs: [
    [64, 54, 13],
    [44, 43, 19],
    [16, 41, 21],
    [-8, 52, 14],
  ],
  from: -8,
  pitch: 12,
  count: 6,
  base: 66,
  deep: 3,
};
const FRONT: AccordionProps = {
  tone: "cloud3",
  puffs: [
    [-58, 63, 11],
    [-39, 54, 17],
    [-12, 50, 20],
    [15, 56, 16],
    [36, 60, 14],
    [51, 66, 8.5],
  ],
  from: -58,
  pitch: 11,
  count: 10,
  base: 74,
  deep: 3.4,
};

/** The fold it hangs from, the length of the thread, and its drops: how far above the
 * end of the thread, how long, and of what. */
const DROPS = [
  [0, 28, [[0, 13, "rain"]]],
  [
    1,
    74,
    [
      [0, 17, "rain"],
      [40, 11, "rain"],
    ],
  ],
  [4, 50, [[0, 14, "rain"]]],
  [
    5,
    112,
    [
      [0, 20, "sundrop"],
      [66, 11, "rain"],
    ],
  ],
  [
    8,
    62,
    [
      [0, 16, "rain"],
      [34, 10, "rain"],
    ],
  ],
] as const;

export function Shower() {
  return (
    <MarginPiece
      side="right"
      anchor="top-corner"
      width={WIDTH}
      height={HEIGHT}
      least={0.438}
    >
      <span className="patrick-shower">
        <Glow
          color="var(--patrick-aura)"
          x={37}
          y={25}
          size={430}
          strength={0.55}
        />
        <Glow
          color="var(--patrick-leaf)"
          x={37}
          y={24}
          size={270}
          strength={0.55}
        />
        <Glow
          color="var(--patrick-lemon)"
          x={37}
          y={23}
          size={156}
          strength={0.85}
          pulse="breath"
        />
        <Hanging x={THREAD.x} thread={THREAD.length} swing={0.61} sway={0.57}>
          <Paper grain viewBox="-78 0 164 120">
            <Cast step={2} glow={[-1, -1]}>
              <Accordion {...LINING} />
            </Cast>
            <Cast step={3}>
              <Accordion {...MIDDLE} />
            </Cast>
            <Cast step={3}>
              <Accordion {...FRONT} />
            </Cast>
          </Paper>
          {DROPS.map(([fold, thread, beads]) => {
            const [x, y] = tip(FRONT, fold);
            const top = Math.max(...beads.map(([above]) => above));
            return (
              <Hanging key={fold} x={x} y={y - 1} thread={thread} swing={2.4}>
                <Paper viewBox={`-8 ${-top} 16 ${beads[0][1] + top}`}>
                  <Cast step={2}>
                    {beads.map(([above, length, tone]) => (
                      <Fold
                        key={above}
                        tone={tone}
                        {...drop({ y: -above, length })}
                      />
                    ))}
                  </Cast>
                </Paper>
              </Hanging>
            );
          })}
        </Hanging>
      </span>
    </MarginPiece>
  );
}
