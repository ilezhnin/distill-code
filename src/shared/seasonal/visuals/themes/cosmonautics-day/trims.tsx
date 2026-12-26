// The small paper on the app's edges: the Moon on the sidebar, a station along the chat,
// planets on threads below it, the steppe with the rocket on the composer.
import {
  Cast,
  disc,
  Emblem,
  Firelight,
  Fold,
  Glow,
  Hang,
  Hanging,
  Line,
  Mat,
  Paper,
  Pivot,
  polygon,
  Rim,
  Sheet,
  Smoke,
  Stand,
  star,
  ToastTint,
} from "../../kit";
import { antennas, Ball } from "./craft";
import { arc, lune, outline, put, ring } from "./shapes";
import {
  ARM,
  ARM_LEFT,
  Ground,
  PAD,
  Rocket,
  Tower,
  Tulip,
  tuft,
} from "./steppe";

const PAPER = "cosmos-paper";

/** Craters as an eye sees them on level ground: `[x, y, half their width]`. */
const Craters = ({
  at,
}: {
  at: readonly (readonly [number, number, number])[];
}) => (
  <>
    <Sheet
      tone="crater"
      edge={0}
      d={at.map(([x, y, r]) => disc(x, y, r, r * 0.27)).join("")}
    />
    <Line
      tone="crater-rim"
      width={0.5}
      d={at
        .map(
          ([x, y, r]) =>
            `M${x - r} ${y}C${x - r * 0.9} ${y + r * 0.38} ${x + r * 0.9} ${y + r * 0.38} ${x + r} ${y}`,
        )
        .join("")}
    />
  </>
);

/** The rover, and where the lid on its back has its hinge. */
const ROVER = 84;
const HINGE = { x: 8, y: -9.6 } as const;
/** The open lid around its hinge: a round plate with solar cells. */
const lid = (d: string) =>
  put(d, { x: 11.4 - HINGE.x, y: -13.2 - HINGE.y, turn: -48 });
/** It turns after the sun, as slowly as a machine on the Moon does. */
const Lid = () => (
  <Pivot x={ROVER + HINGE.x} y={HINGE.y} className="cosmos-lid">
    <Paper viewBox="-1 -9 9 10">
      <Cast step={1}>
        <Sheet tone="hull" edge={0.4} d={lid(disc(0, 0, 5, 2.5))} />
        <Sheet tone="cells" edge={0} d={lid(disc(0, 0, 4.1, 1.75))} />
        <Line tone="cells-line" width={0.45} d={lid("M0 -1.7L0 1.7")} />
      </Cast>
    </Paper>
  </Pivot>
);
const WHEELS = [-6.4, 0, 6.4];
const LAMPS = disc(-7.4, -8.7, 0.9) + disc(-4.8, -8.9, 0.9);

const Rover = ({ x }: { x: number }) => (
  <g transform={`translate(${x} 0)`}>
    <Cast step={1}>
      <Line tone="truss" width={0.7} d="M-5.6 -10V-14.6M-1.8 -10V-12.6" />
      <Sheet
        tone="hull"
        edge={0.3}
        d={polygon([
          [-7.6, -16],
          [-3.6, -16],
          [-5, -13.8],
          [-6.2, -13.8],
        ])}
      />
      <Fold
        tone="hull"
        edge={0.5}
        lit="M-9.2 -10.2C-6 -11 6 -11 9.2 -10.2L8.4 -7L-8.4 -7Z"
        shade="M-8.4 -7L8.4 -7L6.4 -3.4C3 -2.8 -3 -2.8 -6.4 -3.4Z"
      />
      <Sheet tone="unlit" edge={0} d={LAMPS} />
    </Cast>
    <Cast step={1}>
      <Sheet
        tone="wheel"
        edge={0.3}
        d={WHEELS.map((at) => disc(at, -1.8, 2.4)).join("")}
      />
      <Sheet
        tone="hull"
        edge={0}
        d={WHEELS.map((at) => disc(at, -1.8, 0.85)).join("")}
      />
    </Cast>
  </g>
);

/** The two lamps of the rover. */
const RoverLight = () => (
  <Firelight room="rover">
    <Paper viewBox={`${ROVER - 8.4} -9.9 4.6 2.2`}>
      <g transform={`translate(${ROVER} 0)`}>
        <Sheet tone="city" edge={0} d={LAMPS} />
      </g>
    </Paper>
  </Firelight>
);

const Flag = ({ x }: { x: number }) => (
  <Cast step={1}>
    <Line tone="truss" width={0.9} d={`M${x} 0V-15.4`} />
    <Fold
      tone="gold"
      edge={0.4}
      lit={put(
        "M0.4 -15.2C2.6 -16.6 4.4 -15.4 6 -15L6 -11.8C4.4 -10 2.6 -10.8 0.4 -9.4Z",
        { x },
      )}
      shade={put(
        "M6 -15C8 -14.4 9.6 -14.6 11 -15.6L10.4 -12.6L11.6 -10C9.6 -8.8 8 -9.4 6 -9.8Z",
        { x },
      )}
    />
  </Cast>
);

/** The Earth comes up behind the hills of the Moon. What is below the edge is cut off,
 * the slot does not do it. */
const RISEN = outline(arc(9, 9, 129, 411, 18));
const EarthRise = ({ x }: { x: number }) => {
  const lay = (d: string) => put(d, { x, y: -6 });
  return (
    <Cast step={1} glow={[-1, 0]}>
      <Sheet tone="day" edge={0.5} d={lay(RISEN)} />
      <Sheet
        tone="land"
        edge={0}
        d={lay(
          "M-6.4 -4.6C-3.6 -8 0 -8 1.4 -6.4C2.6 -4.8 0 -4 -0.6 -2.6C-1.4 -0.8 -4 -1.4 -4.6 0.4C-6.6 -0.4 -7.4 -2.8 -6.4 -4.6ZM3 -2.4C5 -3.6 7 -2.4 7.6 -0.4C7.2 1.8 5 2.2 3.6 1C2.4 0 2 -1.6 3 -2.4Z",
        )}
      />
      <Sheet
        tone="cloud"
        edge={0}
        d={lay(
          "M-8 0.4C-5 -0.6 -2 0.8 1 0C3 -0.4 4.6 0.2 5.4 0.8C3 1.6 -4 2 -8 0.4ZM0.4 -5.4C2.4 -6 4.6 -5.4 5.8 -4.4C4 -4 1.6 -4.4 0.4 -5.4Z",
        )}
      />
      <Sheet
        tone="planet-night"
        edge={0}
        d={lay(
          "M4.4 -7.8C7.4 -6.2 9 -3.2 9 0C9 2.8 7.8 5.2 5.8 7L-1 7C3.4 4.6 6.2 -2 4.4 -7.8Z",
        )}
      />
    </Cast>
  );
};

export const SidebarRim = () => (
  <Rim className={PAPER}>
    <Stand width={206} life={<Lid />}>
      <Ground
        tone="moon-far"
        crest={[
          [0, 1],
          [16, -3],
          [38, -7.4],
          [62, -4.4],
          [96, -5.6],
          [128, -8.6],
          [158, -4],
          [206, 1],
        ]}
      />
      <Flag x={36} />
    </Stand>
    <Stand width={206} life={<RoverLight />}>
      <Rover x={ROVER} />
      <Ground
        tone="moon-near"
        crest={[
          [0, 1],
          [22, -2],
          [58, -1],
          [104, -1.2],
          [146, -3],
          [204, 1],
        ]}
      />
      <Craters
        at={[
          [24, -0.5, 4.6],
          [128, -1, 6],
          [150, -0.9, 3],
          [58, 0, 3],
        ]}
      />
    </Stand>
    <span className="cosmos-dayspring">
      <Glow
        color="var(--cosmos-sky)"
        x={0}
        y={0}
        size={[150, 28]}
        strength={1}
        pulse="breath"
      />
      <Glow
        color="var(--cosmos-flare)"
        x={0}
        y={0}
        size={[72, 28]}
        strength={1}
      />
    </span>
    <Stand side="right" width={150}>
      <Sheet tone="core" edge={0} d={disc(83.4, -9.6, 6)} />
      <EarthRise x={92} />
      <Ground
        tone="moon-far"
        crest={[
          [0, 1],
          [40, -1.8],
          [74, -3.6],
          [104, -2],
          [128, -3.4],
          [150, 1],
        ]}
      />
      <Ground
        tone="moon-near"
        crest={[
          [24, 1],
          [70, -1],
          [112, -2],
          [146, 1],
        ]}
      />
      <Craters
        at={[
          [66, 0, 4],
          [118, -0.6, 4.6],
        ]}
      />
    </Stand>
  </Rim>
);

/** A module of the station on the edge, with rounded shoulders. */
const hull = (from: number, to: number, high: number, foot = 1) =>
  polygon([
    [from, foot],
    [from, -high, 3.4],
    [to, -high, 3.4],
    [to, foot],
  ]);
const ports = (from: number, count: number, y: number, r = 1.5, gap = 6.4) =>
  Array.from({ length: count }, (_, index) =>
    disc(from + index * gap, y, r),
  ).join("");
/** Solar cells that lean over the hull: from (x, y) so many px long. */
function Panel({
  x,
  y,
  long,
  cells,
}: {
  x: number;
  y: number;
  long: number;
  cells: number;
}) {
  const lean = 4;
  const high = 8.4;
  const at = (share: number, up: number) =>
    `${(x + long * share + lean * up).toFixed(2)} ${(y - high * up).toFixed(2)}`;
  return (
    <Cast step={1}>
      <Sheet
        tone="cells"
        edge={0.5}
        d={`M${at(0, 0)}L${at(0, 1)}L${at(1, 1)}L${at(1, 0)}Z`}
      />
      <Line
        tone="cells-line"
        width={0.45}
        d={`M${at(0, 0.5)}L${at(1, 0.5)}${Array.from({ length: cells - 1 }, (_, index) => `M${at((index + 1) / cells, 0)}L${at((index + 1) / cells, 1)}`).join("")}`}
      />
    </Cast>
  );
}
interface DishProps {
  readonly x: number;
  readonly y: number;
  readonly size?: number;
}
const Mast = ({ x, y, size = 1 }: DishProps) => (
  <Line tone="truss" width={0.9 * size} d={`M${x} ${y + 7 * size}V${y}`} />
);
/** The bowl of a dish and what it listens with, around the top of its mast. */
const Bowl = () => (
  <Cast step={1}>
    <Line tone="truss" width={0.9} d="M0 0L4.6 -3.8" />
    <Fold
      tone="hull"
      edge={0.4}
      lit="M-3.6 -5.4C-5 -1.4 -2.6 2.6 1 3.4L-0.8 -0.4Z"
      shade="M-3.6 -5.4L-0.8 -0.4L1 3.4C2.2 3.6 3.6 3.4 4.4 2.8Z"
    />
    <Sheet tone="gold" edge={0} d={disc(4.6, -3.8, 0.9)} />
  </Cast>
);
const Dish = ({ x, y, size = 1 }: DishProps) => (
  <>
    <Mast x={x} y={y} size={size} />
    <g transform={`translate(${x} ${y}) scale(${size})`}>
      <Bowl />
    </g>
  </>
);
/** One that turns on its mast: somebody flies by up there. */
const Listener = ({
  x,
  y,
  size = 1,
  className,
}: DishProps & { className: string }) => (
  <Pivot x={x} y={y} className={className}>
    <Paper viewBox={[-5, -6, 11, 10].map((side) => side * size).join(" ")}>
      <g transform={`scale(${size})`}>
        <Bowl />
      </g>
    </Paper>
  </Pivot>
);

/** A small lamp that breathes in a time of its own. */
const Lamplet = ({
  x,
  y,
  r,
  pace,
}: {
  x: number;
  y: number;
  r: number;
  pace: "b" | "c";
}) => (
  <Pivot x={x} y={y} className={`cosmos-lamp cosmos-lamp-${pace}`}>
    <Paper viewBox={`${-r} ${-r} ${r * 2} ${r * 2}`}>
      <Sheet tone="lamp" edge={0} d={disc(0, 0, r)} />
    </Paper>
  </Pivot>
);
/** The windows of the two modules where somebody lives. */
const CABIN = ports(44, 4, -4, 1.9, 7.6);
const LAB = ports(158, 5, -2.2, 1.2, 6.6);

export const ChatRim = () => (
  <Rim className={PAPER}>
    <Stand
      width={330}
      life={<Listener x={62} y={-9.4} className="cosmos-listener" />}
    >
      <Panel x={92} y={-3.4} long={46} cells={6} />
      <Panel x={206} y={-1.6} long={52} cells={7} />
      <Mast x={62} y={-9.4} />
    </Stand>
    <Stand
      width={330}
      life={
        <>
          <Firelight room="cabin">
            <Paper viewBox="42 -6 27 4">
              <Sheet tone="window" edge={0} d={CABIN} />
            </Paper>
          </Firelight>
          <Firelight room="lab">
            <Paper viewBox="156 -4 30 4">
              <Sheet tone="window" edge={0} d={LAB} />
            </Paper>
          </Firelight>
          <Lamplet x={322} y={-1.2} r={1.3} pace="b" />
        </>
      }
    >
      <Cast step={1}>
        <Sheet tone="hull" d={hull(18, 32, 5)} />
        <Sheet tone="hull" d={hull(140, 206, 5.4)} />
        <Sheet tone="hull" d={hull(258, 292, 3)} />
      </Cast>
      <Cast step={1}>
        <Sheet tone="hull" d={hull(30, 92, 8.4)} />
        <Sheet
          tone="brick"
          edge={0}
          d={
            polygon([
              [82, -8.4],
              [84.6, -8.4],
              [84.6, 1],
              [82, 1],
            ]) +
            polygon([
              [200, -5.4],
              [201.8, -5.4],
              [201.8, 1],
              [200, 1],
            ])
          }
        />
        <Line
          tone="seam"
          width={0.5}
          d="M37 -8V1M74 -8V1M150 -5V1M192 -5V1M30.4 -1.6H36.6M84.8 -1.6H92"
        />
      </Cast>
      <Sheet tone="unlit" edge={0} d={CABIN + LAB} />
      <Line
        tone="truss"
        width={0.6}
        d="M92 -1.4L98 1L104 -1.4L110 1L116 -1.4L122 1L128 -1.4L134 1L140 -1.4M92 -1.4H140M292 -0.8H322"
      />
      <Sheet tone="lamp" edge={0} d={disc(24, -6, 1)} />
    </Stand>
    <Stand side="right" width={150}>
      <Panel x={74} y={-2} long={34} cells={5} />
      <Cast step={1}>
        <Sheet tone="hull" d={hull(48, 76, 5.4)} />
        <Sheet tone="hull" d={hull(108, 122, 3.4)} />
      </Cast>
      <Dish x={57} y={-6.6} size={0.82} />
      <Sheet tone="window" edge={0} d={ports(62, 2, -2.2, 1.2, 5.6)} />
      <Line tone="truss" width={0.6} d="M20 -0.8H48M122 -0.8H136" />
      <Sheet tone="lamp" edge={0} d={disc(20, -1.2, 1.2)} />
    </Stand>
  </Rim>
);

const little = ring(8.6, 6.4, 0.27);
/** Small worlds. The threads differ, so do the gusts that move them. */
const worlds = {
  moon: (
    <g transform="translate(0.4 4.7) rotate(-24)">
      <Sheet
        tone="gold"
        d="M2.87 -3.47A4.5 4.5 0 1 0 2.87 3.47A3.6 3.6 0 1 1 2.87 -3.47Z"
      />
    </g>
  ),
  ringed: (
    <>
      <Sheet
        tone="ring-back"
        edge={0}
        d={put(little.behind, { y: 4.4, turn: -18 })}
      />
      <Fold
        tone="planet"
        lit={put("M-4.4 0C-4.4 -2.4 -2.4 -4.4 0 -4.4S4.4 -2.4 4.4 0Z", {
          y: 4.4,
          turn: -18,
        })}
        shade={put("M-4.4 0L4.4 0C4.4 2.4 2.4 4.4 0 4.4S-4.4 2.4 -4.4 0Z", {
          y: 4.4,
          turn: -18,
        })}
      />
      <Sheet
        tone="ring"
        edge={0}
        d={put(little.before, { y: 4.4, turn: -18 })}
      />
    </>
  ),
  earth: (
    <>
      <Sheet tone="day" d={disc(0, 4, 4)} />
      <Sheet
        tone="land"
        edge={0}
        d={put(
          "M-3 -1.8C-1.6 -3.4 0.4 -3.2 0.8 -2.2C0.6 -0.8 -0.8 -0.6 -1.2 0.6C-2.4 0.6 -3.4 -0.6 -3 -1.8ZM1.4 0.6C2.4 0 3.4 0.6 3.2 1.6C2.6 2.8 1.2 2.4 1.2 1.6Z",
          { y: 4 },
        )}
      />
    </>
  ),
  red: (
    <>
      <Sheet tone="planet-rust" d={disc(0, 3.4, 3.4)} />
      <Sheet
        tone="planet-shade"
        edge={0}
        d={put(lune(3.4, 1.9, 45), { y: 3.4 })}
      />
    </>
  ),
  star: (
    <Fold
      tone="star-gold"
      {...star({ y: 4.2, r: 4.6, points: 4, inner: 0.36 })}
    />
  ),
};
/** `[x, thread, how far it sways, world]`. A round one on a short thread has to sway
 * further, or nobody sees it. */
const hung = [
  [34, 3.4, 6.4, "star"],
  [50, 5.6, 5.6, "moon"],
  [66, 4, 8.6, "red"],
  [158, 5.8, 5.8, "ringed"],
  [178, 3.2, 8.8, "earth"],
] as const satisfies readonly (readonly [
  number,
  number,
  number,
  keyof typeof worlds,
])[];

export const ChatHang = () => (
  <Hang className={PAPER}>
    {hung.map(([x, thread, sway, world]) => (
      <Hanging key={x} x={x} thread={thread} tone="orbit" swing={5} sway={sway}>
        <Paper viewBox="-9 -1 18 11">
          <Cast step={1}>{worlds[world]}</Cast>
        </Paper>
      </Hanging>
    ))}
  </Hang>
);

/** Tulips that bend in the wind as one, around the point (x, 0) on the edge. */
const Bending = ({
  x,
  swing,
  tulips,
}: {
  x: number;
  swing: number;
  /** Their x counts from the point. */
  tulips: readonly Parameters<typeof Tulip>[0][];
}) => (
  <Hanging x={x} thread={0} tone="stalk" swing={-swing} sway={swing * 0.8}>
    <Paper viewBox="-8 -12 16 14">
      <Cast step={1}>
        {tulips.map((tulip) => (
          <Tulip key={tulip.x} {...tulip} />
        ))}
      </Cast>
    </Paper>
  </Hanging>
);

const TOWER = PAD.x - 12.6;

/** The left wing of the composer: the pad among the tulips. The rocket and its arms are
 * a sheet of their own, because one of the scenes flies them away. */
export const Steppe = ({ rocket = true }: { rocket?: boolean }) => (
  <Rim className={PAPER}>
    {rocket && (
      <Paper className="kit-stand cosmos-standing" viewBox="0 -18 64 19">
        <g transform={`translate(${PAD.x} ${PAD.y})`}>
          <Rocket />
        </g>
        <Cast step={1}>
          <Sheet
            tone="truss"
            edge={0.4}
            d={put(ARM, { x: PAD.x - PAD.arm, y: PAD.hinge })}
          />
          <Sheet
            tone="truss"
            edge={0.4}
            d={put(ARM_LEFT, { x: PAD.x + PAD.arm, y: PAD.hinge })}
          />
        </Cast>
      </Paper>
    )}
    <Stand
      width={300}
      life={
        <>
          {/* The golden one stands between the red one and the tower. It bends with the
              red one and leans to it, so it touches neither. */}
          <Bending
            x={7.4}
            swing={8}
            tulips={[
              { x: 0, height: 11, lean: -1 },
              { x: 5, height: 8, lean: -0.4, tone: "tulip-gold" },
            ]}
          />
          <Bending
            x={46}
            swing={10}
            tulips={[{ x: 0, height: 8.4, lean: 1 }]}
          />
        </>
      }
    >
      <g transform={`translate(${TOWER} 0)`}>
        <Tower />
      </g>
      <Ground
        tone="steppe-far"
        crest={[
          [0, 1],
          [10, -2],
          [30, -2.4],
          [52, -3.6],
          [86, -4.2],
          [134, -2.6],
          [216, -2.2],
          [298, 1],
        ]}
      />
      <Cast step={1}>
        <Sheet
          tone="pad"
          d={polygon([
            [PAD.x - 11, 0.8],
            [PAD.x - 9, -2.4],
            [PAD.x + 9, -2.4],
            [PAD.x + 11, 0.8],
          ])}
        />
      </Cast>
    </Stand>
    <Stand width={300}>
      <Ground
        tone="steppe"
        crest={[
          [2, 1],
          [20, -1.6],
          [58, -1.4],
          [110, -1],
          [190, -1.4],
          [270, 1],
        ]}
      />
      <Cast step={1}>
        <Tulip x={58} height={5} lean={0.6} tone="tulip-gold" />
        <Tulip x={76} height={4.8} lean={-0.6} />
        <Tulip x={101} height={4.6} lean={0.5} />
        <Tulip x={138} height={4.6} lean={-0.5} tone="tulip-gold" />
        <Tulip x={182} height={4.2} lean={0.5} />
        <Sheet
          tone="blade"
          edge={0.3}
          d={
            tuft(4, 9, 5, "a") +
            tuft(52, 7, 4, "b") +
            tuft(88, 8, 3.6, "c") +
            tuft(120, 7, 3.4, "d") +
            tuft(160, 8, 3, "e") +
            tuft(206, 8, 2.8, "f")
          }
        />
      </Cast>
    </Stand>
  </Rim>
);
export const ComposerWing = () => <Steppe />;

/** The rocket is full and waits: cold white vapour drifts off its side. The scenes do
 * not draw it, and it goes when the rocket flies. */
const Vapour = () => (
  <Rim className={PAPER}>
    <span className="cosmos-vapour">
      <Stand
        width={64}
        life={
          <Smoke
            tone="vapour"
            x={PAD.x + 1.4}
            y={-13.2}
            rise={3.6}
            drift={17}
            size={3.8}
          />
        }
      >
        {null}
      </Stand>
    </span>
  </Rim>
);
/** The lamp on top of the service tower. */
const TowerLamp = () => (
  <Rim className={PAPER}>
    <Stand width={64} life={<Lamplet x={TOWER} y={-19.2} r={1.1} pace="c" />}>
      {null}
    </Stand>
  </Rim>
);

export const Composer = () => (
  <>
    <Vapour />
    <ComposerWing />
    <TowerLamp />
    <Rim className={PAPER}>
      <Stand
        side="right"
        width={240}
        life={
          <>
            <Listener x={196} y={-8.6} size={0.95} className="cosmos-seeker" />
            <Bending
              x={166}
              swing={10}
              tulips={[{ x: 0, height: 8, lean: -0.8, tone: "tulip-gold" }]}
            />
            <Bending
              x={177}
              swing={8}
              tulips={[
                { x: -3, height: 10.6, lean: 0.8 },
                { x: 4, height: 7.4, lean: 1 },
              ]}
            />
          </>
        }
      >
        <Ground
          tone="steppe-far"
          crest={[
            [0, 1],
            [70, -1.4],
            [130, -2.2],
            [178, -4],
            [212, -3],
            [240, 1],
          ]}
        />
        <Mast x={196} y={-8.6} size={0.95} />
      </Stand>
      <Stand side="right" width={240}>
        <Ground
          tone="steppe"
          crest={[
            [40, 1],
            [110, -1],
            [160, -1.8],
            [200, -2],
            [234, 1],
          ]}
        />
        <Sheet
          tone="blade"
          edge={0.3}
          d={
            tuft(158, 8, 4, "g") +
            tuft(188, 8, 4.4, "h") +
            tuft(212, 8, 3.4, "i") +
            tuft(128, 8, 2.8, "j")
          }
        />
      </Stand>
    </Rim>
  </>
);

export const ToastCard = () => (
  <ToastTint
    className={PAPER}
    tint="var(--cosmos-tint)"
    line="var(--cosmos-edge)"
  />
);

/** The limb of the Earth once more. This slot cuts off what rises above 8 px. */
export const ToastRim = () => (
  <Rim className={PAPER}>
    <Stand width={150}>
      <Cast step={1}>
        <Sheet tone="air3" d="M2 1C22 -10.8 82 -10.8 102 1Z" />
        <Sheet tone="air1" edge={0} d="M7 1C27 -8.6 77 -8.6 97 1Z" />
      </Cast>
      <Cast step={1}>
        <Sheet tone="day" d="M9 1C29 -7.4 75 -7.4 95 1Z" />
        <Sheet
          tone="land"
          edge={0}
          d="M24 -2.4C29 -4.6 35 -5.2 40 -5C39 -3.2 34 -3.4 33 -1.6C32 0 29 0.4 27 1H18C20 -0.4 21 -1.4 24 -2.4ZM74 -2.6C78 -2 82 -0.8 85 0.6L85 1H71C70 0 71 -1.8 74 -2.6Z"
        />
        <Sheet
          tone="cloud"
          edge={0}
          d="M43 -2.4C45 -4 48 -3.8 50 -3.2C53 -4.2 57 -3.4 58 -2C63 -2 66 -1.4 68 -0.4C60 0 48 -0.6 43 -2.4Z"
        />
      </Cast>
      <Cast step={1}>
        <Fold
          tone="star-gold"
          {...star({ x: 109, y: -4, r: 4, points: 4, inner: 0.36 })}
        />
        <Fold
          tone="star"
          edge={0.3}
          {...star({ x: 121, y: -2.6, r: 2.4, points: 4, inner: 0.36 })}
        />
      </Cast>
    </Stand>
  </Rim>
);

/** The first satellite before the sun. */
export const ToastEmblem = () => (
  <Emblem className={PAPER}>
    <Cast step={2}>
      <Sheet tone="sun" d={disc(13.6, 13, 10)} />
      <Sheet tone="core" edge={0.3} d={disc(13.6, 13, 7.3)} />
    </Cast>
    <g transform="translate(17 10.8) rotate(-24) scale(0.3)">
      <Sheet tone="cells" edge={0} d={antennas(4, 3)} />
    </g>
    <g transform="translate(17 10.8)">
      <Ball r={4.6} />
    </g>
  </Emblem>
);

/** A porthole: rivets in the corners, the Earth below, the satellite above. */
export const Avatar = () => (
  <Mat className={PAPER} tone="porthole">
    <Sheet
      tone="rivet"
      edge={0.2}
      d={[
        [4.2, 4.2],
        [31.8, 31.8],
      ]
        .map(([x, y]) => disc(x, y, 0.8))
        .join("")}
    />
    <Cast step={1}>
      <Sheet tone="air3" edge={0.3} d={disc(1, 41, 17.4)} />
      <Sheet tone="air1" edge={0} d={disc(1, 41, 16)} />
      <Sheet tone="day" edge={0.3} d={disc(1, 41, 15.2)} />
      <Sheet
        tone="cloud"
        edge={0}
        d="M5 28.6C7 28 9.6 29.2 11 30.6C8.8 30.6 6.4 30 5 28.6ZM2 31.6C4.6 31 7.4 32 9 33.4C6.4 33.6 3.6 33 2 31.6Z"
      />
    </Cast>
    <Cast step={1}>
      <Fold
        tone="star-gold"
        edge={0.3}
        {...star({ x: 30.8, y: 5.4, r: 4.4, points: 4, inner: 0.36 })}
      />
    </Cast>
  </Mat>
);
