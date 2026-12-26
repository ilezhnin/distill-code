// The small paper on the app's edges: the fair on the sidebar, a flower bed on the
// chat with pennants below it, the wings of the composer, the toast and the avatar.
import {
  Cast,
  disc,
  Emblem,
  Fold,
  fence,
  Glow,
  grass,
  Hang,
  Hanging,
  hill,
  Line,
  Mat,
  Paper,
  type Place,
  type Point,
  polygon,
  Rim,
  rope,
  Sheet,
  Stand,
  ToastTint,
} from "../../kit";
import { pennant, ribbon, sprays, sun, tent } from "./cuts";
import { Blossom, Cowslip, Tulip } from "./flowers";
import { even, Standing } from "./wind";

const PAPER = "spring-paper";

/** Turf on an edge: its foot fills the last row, and both ends run out flat. */
const Turf = ({
  tone = "turf",
  crest,
  blades = "",
}: {
  tone?: "turf" | "bank";
  crest: readonly Point[];
  blades?: string;
}) => (
  <Cast step={1}>
    <Sheet tone={tone} d={hill(crest, 1) + blades} />
  </Cast>
);

const tuft = (x: number, height: number, seed: string, lean = 0.3) =>
  grass({
    x,
    base: 0.6,
    width: height * 1.2,
    height,
    blades: 6,
    thick: 1.5,
    lean,
    seed,
  });

/** A ladybird that walks to the right. (x, y) is the ground under it. */
const Ladybird = ({ x, y, size }: { x: number; y: number; size: number }) => (
  <Cast step={1}>
    <Sheet
      tone="limb"
      edge={0}
      d={disc(x + size * 0.46, y - size * 0.3, size * 0.2)}
    />
    <Sheet
      tone="shell"
      d={`M${x - size * 0.52} ${y - size * 0.08}C${x - size * 0.5} ${y - size * 0.86} ${x + size * 0.42} ${y - size * 0.86} ${x + size * 0.44} ${y - size * 0.08}Z`}
    />
    <Sheet
      tone="dark"
      edge={0}
      d={
        disc(x - size * 0.22, y - size * 0.34, size * 0.09) +
        disc(x + size * 0.02, y - size * 0.46, size * 0.09) +
        disc(x + size * 0.2, y - size * 0.24, size * 0.08)
      }
    />
  </Cast>
);

/** The breeze gets under the canvas, and the pennant on its top follows late. */
function FairTent({
  x,
  width,
  height,
  tone,
}: {
  x: number;
  width: number;
  height: number;
  tone: string;
}) {
  const { cloth, stripes, door, top } = tent({
    x: 1,
    base: 0.4,
    width,
    height,
    stripes: 2,
  });
  return (
    <Standing
      x={x - 1}
      sway={5}
      box="-10 -18 22 20"
      late={
        <Hanging x={top[0]} y={top[1] - 1.2} thread={0} swing={-14} sway={13}>
          <Paper viewBox="-1 -3 8 6">
            <Cast step={1}>
              <Fold
                tone={tone}
                edge={0}
                {...pennant({ x: 0, y: 0, turn: -90, length: 4.4, width: 2.4 })}
              />
            </Cast>
          </Paper>
        </Hanging>
      }
    >
      <Cast step={1}>
        <Fold tone="cream" {...cloth} />
        <Fold tone={tone} edge={0} {...stripes} />
        <Sheet tone="dark" edge={0} d={door} />
      </Cast>
    </Standing>
  );
}

/** The maypole of the large picture in 16 px, for all windows without a margin. */
const SMALL = { x: 66, top: -13.8 };
const smallPole = polygon([
  [SMALL.x - 1.1, 0.4],
  [SMALL.x - 0.8, SMALL.top],
  [SMALL.x + 0.8, SMALL.top],
  [SMALL.x + 1.1, 0.4],
]);
const smallBand = [0, 1, 2, 3, 4]
  .map((index) => {
    const y = -0.6 - index * 2.6;
    return polygon([
      [SMALL.x - 1, y],
      [SMALL.x + 1, y - 1],
      [SMALL.x + 1, y - 2.3],
      [SMALL.x - 1, y - 1.3],
    ]);
  })
  .join("");
/** The tone, where it leaves the wreath and where it is pegged, from the pole. */
const smallRibbons = [
  ["sky", -3.1, -7.4],
  ["lemon", -1.7, -3.9],
  ["apricot", 1.7, 4],
  ["rose", 3.1, 7.6],
] as const;
const risen = sun({ x: SMALL.x + 7.4, y: -6.2, r: 6.4, petals: 12 });

const SmallPole = () => (
  <>
    <Cast step={1}>
      <Fold tone="ray" edge={0} {...risen.petals} />
      <Fold tone="sun" edge={0} {...risen.face} />
    </Cast>
    <Cast step={1}>
      <Sheet tone="birch" edge={0} d={smallPole} />
      <Sheet tone="rose" edge={0} d={smallBand} />
    </Cast>
  </>
);

/** The wreath and its ribbons swing around the pole. The grass hides the pegs. */
const SmallWreath = () => (
  <Standing x={SMALL.x} sway={6.2} box="-10 -14 20 16">
    <Cast step={1}>
      {smallRibbons.map(([tone, from, peg]) => (
        <Fold
          key={tone}
          tone={tone}
          edge={0.2}
          {...ribbon(
            [
              [from, SMALL.top + 3],
              [from + (peg - from) * 0.36, SMALL.top + 9],
              [peg, 0],
            ],
            1.5,
            { twists: 0.6, phase: from < 0 ? 0 : 0.7 },
          )}
        />
      ))}
    </Cast>
    <Cast step={1}>
      <Sheet tone="leaf" edge={0.2} d={disc(0, SMALL.top + 2.8, 4.1, 1.5)} />
      <Sheet
        tone="rose"
        edge={0}
        d={[-3.2, 0.1, 3.2].map((dx) => disc(dx, SMALL.top + 3, 1.05)).join("")}
      />
      <Sheet
        tone="lemon"
        edge={0}
        d={[-1.6, 1.7].map((dx) => disc(dx, SMALL.top + 3.4, 0.95)).join("")}
      />
    </Cast>
  </Standing>
);

const Gate = () => (
  <Cast step={1}>
    <Sheet
      tone="wood"
      d={fence({
        from: 86,
        to: 134,
        base: 0,
        height: 8.6,
        step: 5.4,
        slat: 1.9,
        wild: 0.4,
        seed: "gate",
      })}
    />
  </Cast>
);

export const SidebarRim = () => (
  <Rim className={PAPER}>
    <span className="spring-rim-sun">
      <Glow
        color="var(--spring-apricot)"
        x={50}
        y={50}
        size={[84, 23]}
        strength={1}
        pulse="breath"
      />
    </span>
    <Stand
      width={210}
      life={
        <>
          <FairTent x={33} width={16} height={15.4} tone="rose" />
          <SmallWreath />
        </>
      }
    >
      <Turf
        tone="bank"
        crest={[
          [0, 1],
          [22, -3.4],
          [70, -4.4],
          [120, -3],
          [168, -1.6],
          [210, 1],
        ]}
      />
      <SmallPole />
    </Stand>
    <Stand width={210}>
      <Tulip
        x={SMALL.x}
        base={SMALL.top + 1.6}
        height={4}
        size={3.8}
        tone="rose"
      />
      <Gate />
      <Turf
        crest={[
          [4, 1],
          [36, -1.6],
          [90, -2.2],
          [140, -1.2],
          [196, 1],
        ]}
        blades={tuft(16, 7, "s1") + tuft(146, 6, "s2")}
      />
    </Stand>
    <Stand
      side="right"
      width={130}
      life={
        <Standing x={80} sway={4.8} box="-12 -16 24 18">
          <Tulip
            x={2}
            base={0}
            height={10.6}
            size={5.4}
            tone="cream"
            lean={9}
          />
          <Tulip
            x={-4}
            base={0}
            height={14}
            size={6.6}
            tone="apricot"
            lean={-6}
          />
        </Standing>
      }
    >
      <Turf
        crest={[
          [0, 1],
          [44, -1.6],
          [86, -2.2],
          [130, 1],
        ]}
        blades={tuft(58, 7, "s3") + tuft(96, 6, "s4", -0.2)}
      />
    </Stand>
  </Rim>
);

export const ChatRim = () => (
  <Rim className={PAPER}>
    <Stand
      width={320}
      life={
        <>
          <Standing x={38} y={-1} sway={5.6} box="-14 -17 28 18">
            <Cowslip
              x={-5}
              base={0}
              height={11.4}
              size={4.4}
              lean={-24}
              bells={5}
            />
            <Tulip
              x={7}
              base={0}
              height={12.4}
              size={6.4}
              tone="apricot"
              lean={-9}
            />
          </Standing>
          <Standing x={62} sway={3.2} swing={1} box="-18 -19 38 20">
            <Tulip
              x={3}
              base={0}
              height={13.6}
              size={6.6}
              tone="cream"
              lean={8}
            />
            <Tulip
              x={-7}
              base={0}
              height={16.8}
              size={7.8}
              tone="rose"
              lean={-2}
            />
            <Cowslip
              x={13}
              base={0}
              height={10.2}
              size={4.2}
              lean={26}
              bells={5}
            />
          </Standing>
          <Standing x={182} y={-1} sway={6.4} box="-14 -15 28 16">
            <Tulip
              x={4}
              base={0}
              height={11}
              size={5.8}
              tone="lemon"
              lean={7}
            />
            <Cowslip
              x={-5}
              base={0}
              height={9.4}
              size={4}
              lean={-24}
              bells={5}
            />
          </Standing>
        </>
      }
    >
      <Turf
        tone="bank"
        crest={[
          [2, 1],
          [24, -3.4],
          [66, -5],
          [120, -3.2],
          [180, -3.6],
          [244, -1.6],
          [318, 1],
        ]}
      />
    </Stand>
    <Stand width={320}>
      <Turf
        crest={[
          [8, 1],
          [48, -1.8],
          [100, -1.2],
          [170, -2],
          [230, -1],
          [300, 1],
        ]}
        blades={
          tuft(24, 8, "c1") +
          tuft(88, 7, "c2") +
          tuft(168, 7, "c3") +
          tuft(196, 6, "c4")
        }
      />
      <Ladybird x={124} y={-1.4} size={7.4} />
    </Stand>
    <Stand
      side="right"
      width={150}
      life={
        <Standing x={78} sway={4.8} box="-16 -18 32 20">
          <Tulip
            x={6}
            base={-0.6}
            height={14.6}
            size={6.8}
            tone="cream"
            lean={7}
          />
          <Cowslip
            x={-8}
            base={-0.6}
            height={10.6}
            size={4.2}
            lean={-20}
            bells={5}
          />
        </Standing>
      }
    >
      <Turf
        tone="bank"
        crest={[
          [0, 1],
          [40, -2.2],
          [90, -3.2],
          [150, 1],
        ]}
      />
    </Stand>
    <Stand side="right" width={150}>
      <Turf
        crest={[
          [14, 1],
          [60, -1.4],
          [104, -1.6],
          [142, 1],
        ]}
        blades={tuft(54, 7, "c5") + tuft(100, 6, "c6")}
      />
    </Stand>
  </Rim>
);

const COLOURS = ["rose", "cream", "apricot", "sky", "lemon"];
/** The swag and the place in it of the pennants that are sewn on loosely and flutter. */
const LOOSE = ["0/1", "0/3", "1/1", "2/1"];
const swags = [
  { cord: rope([16, 0], [104, 0], 5.4), at: [0.14, 0.32, 0.5, 0.68, 0.86] },
  { cord: rope([104, 0], [160, 0], 3.6), at: [0.24, 0.5, 0.76] },
  { cord: rope([206, 0], [250, 0], 3.4), at: [0.3, 0.6] },
].map(({ cord, at }, swag) => ({
  cord: cord.d,
  pennants: at.map((share, index) => ({
    ...cord.at(share),
    tone: COLOURS[(index + swag * 2) % COLOURS.length],
    loose: LOOSE.includes(`${swag}/${index}`),
  })),
}));

const Flag = ({ tone, turn, x, y }: Place & { tone: string }) => (
  <Fold
    tone={tone}
    {...pennant({ x, y, turn: turn - 90, length: 9, width: 6.6 })}
  />
);

export const ChatHang = () => (
  <Hang className={PAPER}>
    {swags.flatMap(({ pennants }) =>
      pennants
        .filter(({ loose }) => loose)
        .map(({ x, y, ...flag }) => {
          const [left, top] = [even(x), even(y)];
          return (
            <Hanging key={x} x={left} y={top} thread={0} swing={8} sway={9}>
              <Paper viewBox="-8 -4 16 18">
                <Cast step={1}>
                  <Flag x={x - left} y={y - top} {...flag} />
                </Cast>
              </Paper>
            </Hanging>
          );
        }),
    )}
    <Paper viewBox="0 0 260 16">
      {swags.map(({ cord, pennants }) => (
        <Cast key={cord} step={1}>
          {pennants
            .filter(({ loose }) => !loose)
            .map(({ loose, ...flag }) => (
              <Flag key={flag.x} {...flag} />
            ))}
          <Line tone="thread" width={0.9} d={cord} />
        </Cast>
      ))}
    </Paper>
  </Hang>
);

/** The left wing of the composer. The scenes play behind it, so it brings its own
 * colours and stays low to the right of its flowers. */
export const ComposerWing = () => (
  <Rim className={PAPER}>
    <Stand
      width={280}
      life={
        <>
          <Standing x={40} y={-1} sway={4.4} box="-14 -21 32 22">
            <Tulip
              x={-4}
              base={0}
              height={18.5}
              size={8.4}
              tone="cream"
              lean={8}
            />
            <Cowslip
              x={5}
              base={0}
              height={12.4}
              size={4.8}
              lean={22}
              bells={5}
            />
          </Standing>
          <Standing x={18} y={-1} sway={3.4} box="-20 -27 34 28">
            <Tulip
              x={-6}
              base={0}
              height={17}
              size={8}
              tone="apricot"
              lean={-9}
            />
            <Tulip
              x={6}
              base={0}
              height={24.4}
              size={10.4}
              tone="rose"
              lean={-2}
            />
          </Standing>
        </>
      }
    >
      <Turf
        tone="bank"
        crest={[
          [0, 1],
          [10, -4],
          [40, -5],
          [84, -3],
          [150, -2.4],
          [210, -2],
          [278, 1],
        ]}
      />
    </Stand>
    <Stand width={280}>
      <Turf
        crest={[
          [2, 1],
          [22, -2],
          [60, -1.6],
          [120, -1],
          [180, -1.4],
          [252, 1],
        ]}
        blades={
          tuft(30, 8, "w1") + tuft(5, 7, "w2", -0.2) + tuft(66, 4.6, "w3")
        }
      />
    </Stand>
  </Rim>
);

export const Composer = () => (
  <>
    <ComposerWing />
    <Rim className={PAPER}>
      <Stand
        side="right"
        width={220}
        life={
          <Standing x={180} y={-1} sway={4.2} box="-18 -19 34 20">
            <Tulip x={6} base={0} height={17} size={8} tone="cream" lean={6} />
            <Cowslip
              x={-10}
              base={0}
              height={12.4}
              size={4.8}
              lean={-22}
              bells={5}
            />
          </Standing>
        }
      >
        <Turf
          tone="bank"
          crest={[
            [0, 1],
            [60, -1.4],
            [120, -2.2],
            [180, -4],
            [220, 1],
          ]}
        />
      </Stand>
      <Stand side="right" width={220}>
        <Turf
          crest={[
            [30, 1],
            [100, -1],
            [160, -1.8],
            [214, 1],
          ]}
          blades={
            tuft(158, 7, "w4") + tuft(202, 7, "w5") + tuft(110, 4.4, "w6")
          }
        />
        <Ladybird x={136} y={-1.2} size={7.4} />
      </Stand>
    </Rim>
  </>
);

export const ToastCard = () => (
  <ToastTint
    className={PAPER}
    tint="var(--spring-tint)"
    line="var(--spring-line)"
  />
);

export const ToastRim = () => (
  <Rim className={PAPER}>
    <Stand width={120}>
      <Turf
        tone="bank"
        crest={[
          [0, 1],
          [22, -2.8],
          [58, -3],
          [120, 1],
        ]}
      />
      <Blossom tone="rose" at={[30, -4.4]} r={3.4} />
      <Blossom tone="cream" at={[38, -3.4]} r={2.8} petals={9} />
      <Turf
        crest={[
          [4, 1],
          [40, -1.2],
          [110, 1],
        ]}
        blades={tuft(20, 6.4, "t1") + tuft(66, 5, "t2")}
      />
      <Ladybird x={52} y={-0.8} size={6} />
    </Stand>
  </Rim>
);

const PIN = { x: 14, y: 12.6, r: 7.6 };
const pinned = sun({ x: PIN.x, y: PIN.y, r: 12.4, petals: 14 });
const garlandOnPin = sprays(
  Array.from({ length: 13 }, (_, index): Place => {
    const turn = 180 + (index * 360) / 13;
    const angle = (turn * Math.PI) / 180;
    return {
      x: PIN.x + Math.sin(angle) * PIN.r,
      y: PIN.y - Math.cos(angle) * PIN.r,
      turn: turn + 90,
    };
  }),
  { length: 5.6, width: 3, spread: 26, seed: "pin" },
);

/** The wreath of the maypole on the sun, with the two ends of its ribbon. */
export const ToastEmblem = () => (
  <Emblem className={PAPER}>
    <Cast step={1}>
      <Fold tone="ray" edge={0.25} {...pinned.petals} />
      <Fold tone="sun" edge={0} {...pinned.face} />
    </Cast>
    <Cast step={1}>
      {([-1, 1] as const).map((side) => (
        <Fold
          key={side}
          tone="rose"
          edge={0.25}
          {...ribbon(
            [
              [PIN.x, PIN.y + PIN.r],
              [PIN.x + side * 2.2, 23.6],
              [PIN.x + side * 4.4, 27.4],
            ],
            2.6,
            { twists: 0.4, phase: side < 0 ? 0.7 : 0, tail: 1.6 },
          )}
        />
      ))}
    </Cast>
    <Cast step={1}>
      {garlandOnPin.map((folded) => (
        <Fold key={folded.lit} tone="leaf" edge={0.2} {...folded} />
      ))}
    </Cast>
    <Blossom tone="cream" at={[7.2, 9.4]} r={2.7} petals={8} />
    <Blossom tone="apricot" at={[15.4, 5.2]} r={2.6} heart="rose" />
    <Blossom tone="cream" at={[21.2, 11.4]} r={2.6} petals={8} />
    <Blossom tone="rose" at={[PIN.x, PIN.y + PIN.r]} r={4} turn={-8} />
  </Emblem>
);

export const Avatar = () => (
  <Mat className={PAPER} tone="mat">
    <Cast step={1}>
      <Sheet
        tone="turf"
        d={
          hill(
            [
              [-1, 34.6],
              [10, 34],
              [22, 32.6],
              [37, 30.6],
            ],
            37,
          ) +
          grass({
            x: 24,
            base: 33,
            width: 7,
            height: 6,
            blades: 5,
            thick: 1,
            seed: "a1",
          })
        }
      />
    </Cast>
    <Tulip x={30.4} base={33.6} height={13} size={7} tone="rose" lean={4} />
    <Blossom tone="lemon" at={[6.6, 6.8]} r={4.6} turn={12} heart="apricot" />
  </Mat>
);
