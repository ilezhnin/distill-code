// The answer in the lower right corner: an observatory on a ridge with its slit open
// towards the goose, and the tent of somebody who prefers the grass. Their light wavers,
// and the pines around them nod in the wind.
import {
  arch,
  Cast,
  Firelight,
  Fold,
  fir,
  Glow,
  grass,
  hill,
  MarginPiece,
  Paper,
  polygon,
  Sheet,
} from "../../kit";
import { dome, telescope, tent, tube } from "./gear";
import { Nodding, within } from "./nodding";

const [WIDTH, HEIGHT] = [330, 226];
const FLOOR = HEIGHT + 2;

/** The dome: the middle of its foot, its radius, and the wall below it. */
const DOME = { x: 214, base: 122, r: 37 };
const WALL = 25;

const { skin, slit, shutters } = dome(DOME);
const [left, right] = [DOME.x - DOME.r, DOME.x + DOME.r];
const foot = DOME.base + WALL;

/** The tube looks out of the slit towards the goose. */
const barrel = tube(DOME.x - 6, DOME.base - 11, -45, [
  [8, 34, 2.6],
  [31, 37, 3.5],
]);

const far = [
  hill(
    [
      [46, 214],
      [70, 194],
      [106, 169],
      [150, 153],
      [200, 146],
      [262, 143],
      [300, 131],
      [331, 124],
    ],
    FLOOR,
  ),
  fir({ x: 294, base: 136, height: 46, width: 24, tiers: 4 }),
  fir({ x: 311, base: 134, height: 62, width: 30, tiers: 4 }),
].join("");
/** They stand behind the ridge and against the sky. */
const outpost =
  fir({ x: 112, base: 170, height: 24, width: 13 }) +
  fir({ x: 124, base: 166, height: 37, width: 18, tiers: 4 }) +
  fir({ x: 138, base: 162, height: 27, width: 14 }) +
  within(46, 72, 331, FLOOR);
const middle = [
  hill(
    [
      [58, 212],
      [92, 193],
      [134, 172],
      [172, 152],
      [206, 145],
      [244, 145],
      [286, 154],
      [331, 158],
    ],
    FLOOR,
  ),
  fir({ x: 272, base: 156, height: 58, width: 30, tiers: 4 }),
  fir({ x: 292, base: 158, height: 38, width: 21 }),
].join("");
const near = [
  hill(
    [
      [0, 226],
      [40, 211],
      [88, 200],
      [142, 197],
      [204, 190],
      [262, 176],
      [331, 170],
    ],
    FLOOR,
  ),
].join("");
/** They stand behind the crest and catch the light of the windows. */
const pines =
  fir({ x: 304, base: 180, height: 76, width: 38, tiers: 5 }) +
  fir({ x: 282, base: 182, height: 41, width: 22, tiers: 4 });
const front = [
  hill(
    [
      [66, 227],
      [128, 215],
      [204, 212],
      [270, 200],
      [331, 196],
    ],
    FLOOR,
  ),
  grass({
    x: 232,
    base: 209,
    width: 22,
    height: 13,
    blades: 6,
    thick: 1.5,
    seed: "ridge",
  }),
  grass({
    x: 176,
    base: 215,
    width: 16,
    height: 9,
    blades: 5,
    thick: 1.3,
    lean: -0.3,
    seed: "camp",
  }),
].join("");

const windows =
  arch({ x: DOME.x - 18, base: foot - 7, width: 6, height: 10 }) +
  arch({ x: DOME.x + 1, base: foot + 1, width: 9, height: 17 }) +
  arch({ x: DOME.x + 20, base: foot - 7, width: 6, height: 10 });

/** The camp in the grass. Its telescope looks the same way as the large one. */
const camp = tent({ x: 150, base: 201, size: 32 });
const scope = telescope({ x: 92, base: 207, size: 28 });

const percent = (x: number, y: number) => ({
  x: (x / WIDTH) * 100,
  y: (y / HEIGHT) * 100,
});

const BOX = `0 0 ${WIDTH} ${HEIGHT}`;
/** What stands open before the slit. */
const Opening = () => (
  <>
    <Cast step={1}>
      <Fold tone="tube" {...barrel} />
    </Cast>
    <Cast step={1}>
      <Sheet tone="dome1" edge={0} d={shutters.far} />
      <Sheet tone="dome1" d={shutters.near} />
    </Cast>
  </>
);

export function Observatory() {
  return (
    <MarginPiece
      side="right"
      anchor="bottom-corner"
      width={WIDTH}
      height={HEIGHT}
      least={0.29}
    >
      <Glow
        color="var(--perseids-dusk)"
        {...percent(200, 128)}
        size={[420, 330]}
        strength={0.75}
      />
      <Glow
        color="var(--perseids-amber)"
        {...percent(194, 100)}
        size={190}
        strength={0.55}
        pulse="breath"
      />
      <Nodding x={124} y={166} sway={3.6} box={[102, 126, 148, 174]} grain>
        <Cast step={2}>
          <Sheet tone="far" d={outpost} />
        </Cast>
      </Nodding>
      <Paper grain viewBox={BOX}>
        <Cast step={2}>
          <Sheet tone="far" d={far} />
        </Cast>
        <Cast step={3}>
          <Sheet
            tone="wall"
            d={polygon([
              [left + 3, foot + 4],
              [left + 3, DOME.base],
              [right - 3, DOME.base],
              [right - 3, foot + 4],
            ])}
          />
          <Sheet tone="pane-low" edge={0} d={windows} />
          {skin.map(({ tone, d }) => (
            <Sheet key={d} tone={tone} edge={0} d={d} />
          ))}
          <Sheet tone="slit-low" edge={0} d={slit} />
          <Opening />
          <Cast step={1}>
            <Sheet
              tone="ring"
              d={polygon(
                [
                  [left - 2, DOME.base - 1],
                  [right + 2, DOME.base - 1],
                  [right + 2, DOME.base + 5],
                  [left - 2, DOME.base + 5],
                ],
                2,
              )}
            />
          </Cast>
        </Cast>
      </Paper>
      <Firelight flame="dome">
        <Paper grain viewBox="186 82 60 68">
          <Sheet tone="slit" edge={0} d={slit} />
        </Paper>
      </Firelight>
      <Firelight flame="dome">
        <Paper grain viewBox="186 82 60 68">
          <Sheet tone="pane" edge={0} d={windows} />
        </Paper>
      </Firelight>
      <Paper grain viewBox={BOX}>
        <Opening />
        <Cast step={3}>
          <Sheet tone="middle" d={middle} />
        </Cast>
        <Cast step={3}>
          <Sheet tone="tent-side" d={camp.side} />
          <Sheet tone="tent" d={camp.gable} />
          <Sheet tone="pane-low" edge={0} d={camp.door} />
        </Cast>
      </Paper>
      <Firelight flame="camp">
        <Paper grain viewBox="140 172 22 32">
          <Sheet tone="pane" edge={0} d={camp.door} />
        </Paper>
      </Firelight>
      <Nodding x={304} y={180} sway={1.9} box={[270, 102, 326, 184]} grain>
        <Cast step={3} glow={[-1, 0]}>
          <Sheet tone="near" d={pines} />
        </Cast>
      </Nodding>
      <Paper grain viewBox={BOX}>
        <Cast step={3}>
          <Sheet tone="near" d={near} />
        </Cast>
        <Cast step={2}>
          <Sheet tone="scope" d={scope.legs} />
          <Fold tone="scope" {...scope.tube} />
          <Sheet tone="brass" edge={0} d={scope.pin} />
        </Cast>
        <Cast step={3}>
          <Sheet tone="front" d={front} />
        </Cast>
      </Paper>
      <Firelight flame="camp">
        <Glow
          color="var(--perseids-amber)"
          {...percent(160, 186)}
          size={[120, 84]}
          strength={0.4}
        />
      </Firelight>
    </MarginPiece>
  );
}
