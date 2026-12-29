// The answer in the upper left corner: a punched tape hangs down in a loose curl, two
// cards hang from a clip, and the pilot lamp between them shines through every hole.
import {
  Cast,
  disc,
  Glow,
  Hanging,
  Line,
  Paper,
  Pivot,
  type Point,
  polygon,
  Sheet,
} from "../../kit";
import type { SeasonalAtmosphereProps } from "../../theme";
import { SetPiece } from "./forms";
import { type LampPlace, Lit, LitHoles, PilotLight, Strip } from "./lit";
import { type Box, holes, turned } from "./punch";
import { curl, tape } from "./ribbon";

const WHOLE = { width: 300 };
/** In a narrow strip only the tape and its lamp are left. */
const TIGHT = { width: 150 };

/** Where everything hangs, `drop` px lower than beside a chat. */
function hung(drop: number) {
  const lamp = { x: 128, y: 118 + drop };
  /** The tape comes over the edge from a little above it. */
  const start = { x: 32, y: -20 };
  return {
    height: 230 + drop,
    lamp,
    clip: { x: 213, y: 46 + drop },
    start,
    runs: tape(
      curl({
        length: 566 + drop,
        width: 23,
        radius: [30, 35],
        pitch: [54, 43],
        lead: 74 + drop,
        start: -56,
      }),
      { tilt: 0.3, leader: 4, lamp: [lamp.x - start.x, lamp.y - start.y, 0] },
    ),
    /** The lamp as a part sees it that has its own 0 0. */
    seenFrom: ({ x, y }: { x: number; y: number }): LampPlace => [
      lamp.x - x,
      lamp.y - y,
      120,
    ],
  };
}
type Group = ReturnType<typeof hung>;
/** On Home the art fades in under the top bar, so there it hangs below that. */
const GROUPS = { chat: hung(0), home: hung(30) };

const Tape = ({ start, runs, seenFrom, height }: Group) => (
  <Paper viewBox={`-18 -4 86 ${height - 16}`}>
    {runs.map((run) => (
      <Cast key={run.band} step={2}>
        <Strip run={run} lamp={seenFrom(start)} />
      </Cast>
    ))}
  </Paper>
);

const Pilot = () => (
  <Paper viewBox="-13 0 26 34">
    <Cast step={2}>
      <Sheet
        tone="brass"
        d={polygon(
          [
            [-3.6, 0],
            [3.6, 0],
            [5.6, 3],
            [6.4, 10],
            [-6.4, 10],
            [-5.6, 3],
          ],
          1.2,
        )}
      />
      <Sheet
        tone="phosphor"
        edge={0}
        lamp={[0, 20.4, 13]}
        d="M-5 8.6C-6 11 -11.8 13.4 -11.8 20.6C-11.8 27.6 -6.6 32.4 0 32.4C6.6 32.4 11.8 27.6 11.8 20.6C11.8 13.4 6 11 5 8.6Z"
      />
    </Cast>
    <Line tone="lead" width={0.8} d="M-5.6 5.6L5.8 5.6M-5.8 7.8L6 7.8" />
    {/* The filament, and the room in the glass. */}
    <Line
      tone="glint"
      width={1.1}
      d="M-3 10L-4.4 19L-2.2 23.4L0 18.6L2.2 23.4L4.4 19L3 10"
    />
    <Sheet
      tone="glint"
      edge={0}
      d="M-8.6 18.4C-8 14.6 -5.6 12.6 -4 12C-6 14.4 -6.8 16.6 -6.8 19.6C-6.8 21 -9 20.6 -8.6 18.4Z"
    />
  </Paper>
);

/**
 * A card in the clip, whose jaw is at 0 0: it holds the card `grip` px beside its
 * middle, so the longer side sinks. One lower corner bends towards the reader.
 */
function gripped(
  text: string,
  {
    width,
    height,
    grip,
    turn,
    bent,
    left,
  }: {
    width: number;
    height: number;
    grip: number;
    turn: number;
    /** Size of the bent corner, and whether it is the left one. */
    bent: number;
    left?: boolean;
  },
) {
  const box: Box = { x: -width / 2 - grip, y: -4, width, height };
  const [foot, end] = [box.y + height, box.x + width];
  const notch = height * 0.28;
  const [out, hand] = left ? [box.x, 1] : [end, -1];
  const [side, below]: Point[] = [
    [out, foot - bent],
    [out + hand * bent * 1.35, foot],
  ];
  // Where the corner lands when the paper folds along that line, and a bit short of
  // it, because it does not lie flat.
  const [dx, dy] = [below[0] - side[0], below[1] - side[1]];
  const share =
    ((out - side[0]) * dx + (foot - side[1]) * dy) / (dx * dx + dy * dy);
  const [mx, my] = [side[0] + dx * share, side[1] + dy * share];
  const tip: Point = [mx + (mx - out) * 0.8, my + (my - foot) * 0.8];
  const corners: Point[] = left
    ? [[end, box.y], [end, foot], below, side]
    : [[end, box.y], side, below, [box.x, foot]];
  return {
    face: turned(
      polygon(
        [[box.x + notch, box.y], ...corners, [box.x, box.y + notch]],
        0.8,
      ),
      turn,
    ),
    flap: turned(
      `M${side.join(" ")}Q${mx + (tip[0] - mx) * 0.4} ${side[1] + (tip[1] - side[1]) * 0.9} ${tip.join(" ")}Q${below[0] + (tip[0] - below[0]) * 0.7} ${my + (tip[1] - my) * 0.3} ${below.join(" ")}Z`,
      turn,
    ),
    holes: turned(
      holes(
        text,
        {
          x: box.x + 5,
          y: box.y + height * 0.2,
          width: width - 10,
          height: height * 0.74,
        },
        [height * 0.054, height * 0.09],
      ),
      turn,
    ),
  };
}

const MANILA = gripped("PROGRAMMERS DAY 256", {
  width: 112,
  height: 54,
  grip: -27,
  turn: 6,
  bent: 12,
});
const ROSE = gripped("READY AT ELEVEN", {
  width: 82,
  height: 40,
  grip: 17,
  turn: -9,
  bent: 9,
  left: true,
});

const Card = ({
  tone,
  card,
  lamp,
}: {
  tone: string;
  card: ReturnType<typeof gripped>;
  lamp: LampPlace;
}) => (
  <Paper viewBox="-62 -14 152 76">
    <Cast step={3}>
      <Sheet tone={tone} d={card.face} />
      <PilotLight d={card.face} lamp={lamp} strength={0.34} />
      <LitHoles d={card.holes} lamp={lamp} />
      <Cast step={2}>
        <Sheet tone={`${tone}-back`} d={card.flap} />
      </Cast>
    </Cast>
  </Paper>
);

/** A black clip with its two wire handles folded up, one of them on the thread. */
const Clip = () => (
  <Paper viewBox="-11 -12 22 24">
    <Line tone="lead" width={1.1} d="M-4.6 -1L-2 -8.6Q0 -12.4 2 -8.6L4.6 -1" />
    <Cast step={1}>
      <Sheet
        tone="chip"
        d={polygon(
          [
            [-6, -3],
            [6, -3],
            [8.6, 5],
            [-8.6, 5],
          ],
          1.2,
        )}
      />
    </Cast>
  </Paper>
);

/** The holes of the tape on the wall, as the lamp throws them: a letter on each ray. */
const DOTS = Array.from({ length: 28 }, (_, ray) =>
  [66, 80, 96]
    .filter((_, ring) => ((ray * 7 + ring * 5 + ray * ring) % 9) % 3 !== 0)
    .map((radius) =>
      turned(
        disc(radius, 0, radius * 0.034, radius * 0.027),
        (ray * 360) / 28 + 4,
      ),
    )
    .join(""),
).join("");

interface TapesProps {
  readonly placement: SeasonalAtmosphereProps["placement"];
}
const groupOf = ({ placement }: TapesProps) =>
  placement === "shell" ? GROUPS.home : GROUPS.chat;
const FORMS = {
  side: "left",
  anchor: "top-corner",
  whole: WHOLE,
  tight: TIGHT,
} as const;

/** The light of the pilot lamp, below everything that falls through the room. */
export function TapesLight(props: TapesProps) {
  const { lamp, height } = groupOf(props);
  return (
    <SetPiece {...FORMS} height={height}>
      {(form) => {
        const place = {
          x: (lamp.x / form.width) * 100,
          y: (lamp.y / height) * 100,
        };
        return (
          <>
            <Glow
              color="var(--programmers-teal)"
              {...place}
              size={560}
              strength={0.55}
            />
            <Glow
              color="var(--programmers-phosphor)"
              {...place}
              size={260}
              strength={0.65}
              pulse="breath"
            />
            {form === WHOLE && (
              <Paper viewBox={`0 0 ${form.width} ${height}`}>
                <g transform={`translate(${lamp.x} ${lamp.y})`}>
                  <Lit
                    d={DOTS}
                    lamp={[0, 0, 140]}
                    stops={[
                      ["var(--programmers-dots-near)", 0.4],
                      ["var(--programmers-dots-middle)", 0.65],
                      ["var(--programmers-dots-far)", 1],
                    ]}
                  />
                </g>
              </Paper>
            )}
          </>
        );
      }}
    </SetPiece>
  );
}

export function Tapes(props: TapesProps) {
  const group = groupOf(props);
  const { start, lamp, clip, height, seenFrom } = group;
  return (
    <SetPiece {...FORMS} height={height}>
      {(form) => (
        <>
          <Hanging {...start} thread={0} swing={2.2}>
            <Tape {...group} />
          </Hanging>
          <Hanging x={lamp.x} thread={lamp.y - 20} swing={1.5}>
            <Pilot />
          </Hanging>
          {form === WHOLE && (
            <Hanging x={clip.x} thread={clip.y - 10} swing={2.4}>
              <Pivot x={0} y={10}>
                <Card tone="card" card={MANILA} lamp={seenFrom(clip)} />
              </Pivot>
              <Hanging x={0} y={10} thread={0} swing={2.2}>
                <Card tone="rose" card={ROSE} lamp={seenFrom(clip)} />
              </Hanging>
              <Pivot x={0} y={10}>
                <Clip />
              </Pivot>
            </Hanging>
          )}
        </>
      )}
    </SetPiece>
  );
}
