// The small paper on the app's edges. The edge of the chat is a string of lights: the
// flock sits on it, bulbs and pennants hang from it. The presents wait on the sidebar
// and on the composer.
import {
  Cast,
  cut,
  disc,
  Emblem,
  Firelight,
  Flame,
  Fold,
  flame,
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
  Stand,
  ToastTint,
} from "../../kit";
import { Dart, Perched } from "./birds";
import { Loose, Twine } from "./bunting";
import { Card } from "./card";
import { skin } from "./envelope";
import { Gift } from "./gift";

const PAPER = "anniversary-paper";

export const ChatRim = () => (
  <Rim className={`${PAPER} anniversary-string`} run="thread">
    <Stand width={420}>
      <Perched x={38} base={0} scale={0.92} />
      <Perched x={64} base={0} scale={0.86} flip lean={-9} />
      <Perched x={112} base={0} scale={0.94} lean={13} />
      <Perched x={186} base={0} scale={0.88} flip />
    </Stand>
    {/* The coral one is in the air already. A gust lifts its beak, and it rises. */}
    <Hanging x={225} y={0.6} thread={0} swing={6} sway={4}>
      <Paper viewBox="1 -9 22 16">
        <Cast step={2}>
          <Dart x={11} y={-1.6} unit={1.02} turn={-14} lead />
        </Cast>
      </Paper>
    </Hanging>
    <Stand side="right" width={150}>
      <Perched x={44} base={0} scale={0.88} lean={-6} />
      <Perched x={70} base={0} scale={0.92} flip />
    </Stand>
  </Rim>
);

/** The paper of a bulb. */
const bulb = (x: number) =>
  `M${x - 1.5} 2.2C${x - 3.6} 4 ${x - 3.4} 8.4 ${x} 9.6C${x + 3.4} 8.4 ${x + 3.6} 4 ${x + 1.5} 2.2Z`;

/** A bulb of coloured paper that hardly glows. Its light lies over it, see Shine. */
const Bulb = ({ x, tone }: { x: number; tone: string }) => (
  <Cast step={1}>
    <Sheet
      tone="twig"
      edge={0}
      d={polygon([
        [x - 1.3, -0.6],
        [x + 1.3, -0.6],
        [x + 1.3, 2.4],
        [x - 1.3, 2.4],
      ])}
    />
    <Sheet tone={tone} d={bulb(x)} />
    <Sheet tone="unlit" edge={0} d={bulb(x)} />
  </Cast>
);

const BULBS = [
  { x: 22, tone: "gold" },
  { x: 50, tone: "sky" },
  { x: 88, tone: "lead" },
  { x: 118, tone: "linen" },
  { x: 150, tone: "violet" },
] as const;
/** Seconds from one bulb to the next: one after the other they swell and sink, and when
 * the last one has had its turn the first begins again. */
const TURN = 8;
const Shine = ({
  x,
  tone,
  order,
}: {
  x: number;
  tone: string;
  order: number;
}) => (
  <Card
    smooth
    move="anniversary-bulb"
    timing={{ animationDelay: `${(order - BULBS.length) * TURN}s` }}
    box={[x - 11, -5, 22, 22]}
  >
    <Sheet
      tone="shine"
      edge={0}
      lamp={[x, 5.6, 10]}
      d={cut(disc(x, 5.6, 10), bulb(x))}
    />
    <Sheet tone={tone} d={bulb(x)} />
    <Sheet tone="core" edge={0} d={disc(x, 6, 1, 1.5)} />
  </Card>
);

/** The two garlands beside the bulbs. */
const LONG = {
  from: [176, 0],
  to: [262, 0],
  sag: 6,
  count: 8,
  size: [8, 9.4],
  bare: [0.05, 0.05],
} as const;
const SHORT = {
  from: [262, 0],
  to: [312, 0],
  sag: 4,
  count: 4,
  size: [8, 9.4],
  first: 3,
  bare: [0.08, 0.08],
} as const;

export const ChatHang = () => (
  <Hang className={PAPER}>
    <Paper viewBox="0 0 170 17">
      {BULBS.map((one) => (
        <Bulb key={one.x} {...one} />
      ))}
    </Paper>
    {BULBS.map((one, order) => (
      <Shine key={one.x} {...one} order={order} />
    ))}
    <Paper viewBox="172 -2 144 20">
      <Cast step={1}>
        <Twine {...LONG} />
        <Twine {...SHORT} />
      </Cast>
    </Paper>
    <Loose of={LONG} groups={[1, 1, 2, 2, 1, 1]} swing={7} sway={8.6} />
    <Loose of={SHORT} swing={7} sway={8.6} />
  </Hang>
);

/** A slim post that holds one end of a garland. */
const Post = ({ x, height }: { x: number; height: number }) => (
  <Sheet
    tone="rim"
    d={
      polygon([
        [x - 0.9, -height + 1],
        [x + 0.9, -height + 1],
        [x + 0.9, 1],
        [x - 0.9, 1],
      ]) + disc(x, -height + 0.4, 1.7)
    }
  />
);

const GARLAND = {
  from: [58, -15.8],
  to: [142, -13.8],
  sag: 6.4,
  count: 8,
  size: [7.6, 8.4],
  bare: [0.05, 0.05],
  width: 0.7,
} as const;

export const SidebarRim = () => (
  <Rim className={PAPER}>
    <Stand
      width={200}
      life={
        <Loose
          of={GARLAND}
          groups={[2, 1, 1, 1, 1, 2]}
          swing={7}
          sway={9.6}
          up={1}
        />
      }
    >
      <Cast step={1}>
        <Post x={58} height={16.6} />
        <Post x={142} height={14.6} />
        <Twine {...GARLAND} />
      </Cast>
      <Gift
        x={24}
        base={1}
        left={9.6}
        right={6.4}
        height={11.6}
        tone="violet"
        ribbon="gold"
      />
      <Gift
        x={41}
        base={1}
        left={5.8}
        right={4.4}
        height={7.4}
        tone="lead"
        ribbon="linen"
      />
      <Perched x={158} base={0} scale={0.82} flip lean={-7} />
    </Stand>
    <Stand side="right" width={110}>
      <Perched x={34} base={0} scale={0.82} lead />
      <Gift
        x={66}
        base={1}
        left={7.6}
        right={5.2}
        height={9.6}
        tone="sky"
        ribbon="gold"
      />
    </Stand>
  </Rim>
);

/** The left wing alone: the scenes draw it again in front of their puppets. The bank of
 * cloud is the ground of the whole picture, and it hides their feet. */
export const ComposerWing = () => (
  <Rim className={PAPER}>
    <Stand width={196}>
      <Cast step={1}>
        <Sheet
          tone="cloud-far"
          d="M33 1C33.4 -3.6 38 -6 42.4 -4.8C45 -8.4 53.4 -8.6 56 -5C60.6 -6.6 66.8 -4.6 67.6 -1.8C72.4 -3.4 78.4 -2 79.6 1Z"
        />
      </Cast>
      <Gift
        x={21}
        base={1}
        left={12.4}
        right={8.6}
        height={16}
        tone="violet"
        ribbon="gold"
      />
      <Gift
        x={42}
        base={1}
        left={6.6}
        right={5}
        height={10}
        tone="lead"
        ribbon="linen"
      />
      <Cast step={1}>
        <Sheet
          tone="cloud"
          d="M2 1C2.6 -1.8 7 -3.4 10.6 -2.2C13.4 -4.8 21 -4.8 24 -2C28.6 -4 35.6 -3 37.6 -0.6C42.4 -3.4 51 -3.2 54 0C60.6 -2.6 71.4 -2.2 75 0C84 -1.6 98 -1.4 106 1Z"
        />
      </Cast>
    </Stand>
  </Rim>
);

/** A cupcake with one candle: where the window has no room for the large cake, it is
 * the cake of the day. 0 0 is its foot. */
const Cupcake = ({ x, base }: { x: number; base: number }) => {
  const [top, foot] = [6.2, 4.6];
  const fold = (from: number, to: number) =>
    polygon([
      [from * top, -7.4],
      [to * top, -7.4],
      [to * foot, 1],
      [from * foot, 1],
    ]);
  return (
    <g transform={`translate(${x} ${base}) scale(0.82)`}>
      <Cast step={1}>
        <Fold
          tone="gold"
          lit={[-1, -0.5, 0, 0.5].map((at) => fold(at, at + 0.28)).join("")}
          shade={[-1, -0.5, 0, 0.5]
            .map((at) => fold(at + 0.28, at + 0.5))
            .join("")}
        />
      </Cast>
      <Sheet
        tone="sky"
        edge={0}
        d={polygon([
          [-0.9, -17.4],
          [0.9, -17.4],
          [0.9, -13],
          [-0.9, -13],
        ])}
      />
      <Cast step={1}>
        <Sheet
          tone="berry"
          d="M-4.4 -10.6C-5.2 -13.6 -1.8 -14.8 0 -14.6C2.6 -14.8 5.2 -13.2 4.2 -10.4Z"
        />
      </Cast>
      <Cast step={1}>
        <Sheet
          tone="berry"
          d="M-6 -6.4C-8.6 -7.2 -8 -11 -4.8 -11C-2.2 -12 2.4 -12 4.6 -11C8 -11 8.6 -7.2 6 -6.4C4.6 -5.4 3.4 -6.8 2.2 -6.2C0.8 -5.2 -0.8 -5.4 -2 -6.4C-3.2 -7 -4.6 -5.2 -6 -6.4Z"
        />
      </Cast>
    </g>
  );
};

/** The light of its candle, behind it. The slot is cut off 25 px above the edge, so it
 * is low and wide. */
const Candlelight = () => (
  <Pivot x={0} y={-7.6} className="anniversary-wick">
    <Glow
      color="var(--anniversary-violet)"
      x={0}
      y={0}
      size={[58, 18.8]}
      strength={1}
    />
    {/* A part of it stays, or all of it would waver more than a candle does. */}
    <Glow
      color="var(--anniversary-coral)"
      x={0}
      y={0}
      size={[34, 18.8]}
      strength={0.3}
    />
    <Firelight flame="cupcake">
      <Glow
        color="var(--anniversary-coral)"
        x={0}
        y={0}
        size={[34, 18.8]}
        strength={0.86}
      />
    </Firelight>
  </Pivot>
);

export const Composer = () => (
  <>
    <ComposerWing />
    <Rim className={PAPER}>
      <Candlelight />
      <Stand
        side="right"
        width={150}
        life={
          <Flame x={50} y={-14.2} height={5.4} heart="core" name="cupcake" />
        }
      >
        <Cast step={1}>
          <Sheet
            tone="cloud-far"
            d="M28 1C28.4 -2.4 33.6 -4.2 37.4 -2.6C40 -6 48.6 -6.4 51.6 -3.2C57 -5.6 66 -5 68 -2.4C74 -4.4 82.4 -2.6 83.6 1Z"
          />
        </Cast>
        <Cupcake x={50} base={-0.4} />
        <Perched x={76} base={-1} scale={0.92} flip lean={9} />
        <Cast step={1}>
          <Sheet
            tone="cloud"
            d="M36 1C37 -1.4 42 -2.4 45.4 -0.8C49 -2.6 57 -2.6 60 -0.4C64 -2.8 74 -3 78 -0.4C83 -2 91 -1.6 94 0.2C99 -0.6 106 -0.2 109 1Z"
          />
        </Cast>
      </Stand>
    </Rim>
  </>
);

export const ToastCard = () => (
  <ToastTint
    className={PAPER}
    tint="var(--anniversary-tint)"
    line="var(--anniversary-line)"
  />
);

export const ToastRim = () => (
  <Rim className={PAPER}>
    <Stand side="right" width={120}>
      <Perched x={36} base={0} scale={0.52} />
      <Perched x={52} base={0} scale={0.5} flip lead />
    </Stand>
  </Rim>
);

const PIN = skin({ x: 14, top: 2.4, half: 9.2, tall: 17.6 });
export const ToastEmblem = () => (
  <Emblem className={PAPER}>
    <Line
      tone="thread"
      width={0.7}
      d="M11.8 19.6L12.2 22.4M16.2 19.6L15.8 22.4"
    />
    <Cast step={1}>
      <Sheet
        tone="basket"
        d={polygon([
          [11.4, 22, 0.6],
          [16.6, 22, 0.6],
          [16, 26, 0.9],
          [12, 26, 0.9],
        ])}
      />
    </Cast>
    <Cast step={2}>
      <Fold tone="paper" {...PIN.sheet(0, 1, 1)} />
      <Sheet tone="ember" edge={0} lamp={[14, 20.4, 15]} d={PIN.whole} />
      <Fold tone="gold" edge={0} {...PIN.sheet(0, 0.42, 0.7)} />
      <Fold tone="sky" {...PIN.sheet(0, 0.34, 0.6)} />
    </Cast>
    <Sheet
      tone="flame"
      edge={0}
      d={flame({ x: 14, base: 22.2, height: 4.6 })}
    />
  </Emblem>
);

/** The coral one flies over a bank of cloud. It is the quietest piece of all. */
export const Avatar = () => (
  <Mat className={PAPER} tone="mat">
    <Cast step={1}>
      <Sheet
        tone="cloud"
        d="M-1 37L-1 27.8C1 25.4 4.8 25.8 6.2 28.4C9 27.4 11.6 29 12 31.4C15 30.8 17.6 32.4 18 34.8C20 34.8 21.4 35.8 21.8 37Z"
      />
    </Cast>
    <Cast step={2}>
      <Dart x={26.8} y={8.2} unit={0.66} lead />
    </Cast>
  </Mat>
);
