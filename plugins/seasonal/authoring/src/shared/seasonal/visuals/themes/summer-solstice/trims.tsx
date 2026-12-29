// The small paper on the app's edges. The sidebar has the lake at midnight, with the sun
// in a stone gate; the chat, the composer and the toast have the meadow around it.
import type { ReactNode } from "react";
import {
  Cast,
  disc,
  Emblem,
  Fold,
  Hang,
  Hanging,
  leaf,
  Line,
  Mat,
  Paper,
  polygon,
  Rim,
  rope,
  Sheet,
  Stand,
  ToastTint,
} from "../../kit";
import { Bending, Tied } from "./bending";
import { fringe, glints, jagged, slits, type Swath, swath } from "./cuts";
import { Bell, Bud, Daisy, Poppy, Stem } from "./flowers";
import { Glimmer } from "./glimmer";
import { Upright } from "./upright";

const PAPER = "solstice-paper";

/** One of the two strips of a turf, or a tuft of it. */
const Blades = ({ strip, d }: { strip: "behind" | "near"; d: string }) => (
  <Cast step={1}>
    {strip === "behind" ? (
      <Sheet tone="blade" edge={0.3} d={d} />
    ) : (
      <Sheet tone="grass" edge={0.35} d={d} />
    )}
  </Cast>
);

/**
 * Two strips of grass. What grows between them stands on the first one, and the second
 * one hides its feet: what bends needs a Stand for each strip. `clumps` are
 * `[x, height, spread]`, and both ends run out flat. A `tuft` bends by itself.
 */
function turf({
  from = 0,
  to,
  clumps,
  seed,
  tuft,
}: {
  from?: number;
  to: number;
  clumps: readonly (readonly [number, number, number])[];
  seed: string;
  tuft?: Swath;
}) {
  const tall = (x: number) =>
    Math.min(1, (x - from) / 16, (to - x) / 50) *
    clumps.reduce(
      (sum, [at, height, spread]) =>
        sum + height * Math.exp(-(((x - at) / spread) ** 2)),
      2.4,
    );
  const strip = (step: number, lean: number, share: number, name: string) => ({
    crest: [
      [from, 1],
      [from + 14, -0.4],
      [(from + to) / 2, -0.6],
      [to, 1],
    ] as const,
    floor: 1,
    tall: (x: number) => tall(x) * share,
    step,
    lean,
    seed: seed + name,
  });
  const behind = strip(3, -0.1, 1.2, "behind");
  const near = strip(2.6, 0.12, 0.72, "near");
  const mown = tuft ? [tuft] : [];
  return {
    behind: <Blades strip="behind" d={fringe(behind, ...mown)} />,
    near: <Blades strip="near" d={fringe(near, ...mown)} />,
    tuft: tuft && (
      <>
        <Blades strip="behind" d={swath(behind, tuft)} />
        <Blades strip="near" d={swath(near, tuft)} />
      </>
    ),
  };
}

/** What grows on an edge and nods. It is so low that it has to bend far, or nobody sees
 * it. */
function Nodding({
  foot,
  box,
  children,
}: {
  foot: number;
  box: readonly [left: number, top: number, right: number];
  children: ReactNode;
}) {
  const [left, top, right] = box;
  return (
    <Bending
      x={foot}
      y={1}
      swing={4}
      sway={1 + 78 / (1 - top)}
      box={[left, top, right, 2]}
    >
      {children}
    </Bending>
  );
}

const circle = [
  { x: 134, width: 8.4, height: 13.4, slant: 0.1 },
  { x: 150, width: 9.6, height: 17.2, slant: 0.12 },
  { x: 166, width: 7.6, height: 11.4, slant: 0.06 },
];

const chat = turf({
  to: 346,
  seed: "chat",
  clumps: [
    [30, 5, 12],
    [72, 9, 20],
    [146, 4.4, 18],
    [186, 4.6, 9],
    [326, 4.4, 8],
  ],
});
const chatAnswer = turf({
  to: 170,
  seed: "chat answer",
  clumps: [
    [86, 6, 18],
    [128, 3, 10],
  ],
});

const ChatFlowers = () => (
  <>
    <Nodding foot={58} box={[50, -18, 64]}>
      <Cast step={1}>
        <Stem
          line={[
            [62, 1],
            [60, -6],
            [57, -11.6],
          ]}
          width={1}
        />
      </Cast>
      <Cast step={1}>
        <Daisy x={56.6} y={-12} r={5.8} turn={10} />
      </Cast>
    </Nodding>
    <Nodding foot={74} box={[70, -13, 80]}>
      <Cast step={1}>
        <Stem
          line={[
            [74, 1],
            [76, -4],
            [75, -7.6],
          ]}
          width={0.9}
        />
      </Cast>
      <Cast step={1}>
        <Daisy x={75} y={-8} r={4.6} petals={10} />
      </Cast>
    </Nodding>
    <Nodding foot={96} box={[89, -18, 103]}>
      <Cast step={1}>
        <Stem
          line={[
            [96, 1],
            [98, -5],
            [96, -9.8],
          ]}
          width={0.9}
        />
      </Cast>
      <Cast step={1}>
        <Poppy x={96} y={-9.4} r={5.8} turn={-6} />
      </Cast>
    </Nodding>
    <Nodding foot={106} box={[105, -11, 118]}>
      <Cast step={1}>
        <Stem
          line={[
            [106, 1],
            [109, -7],
            [112, -10.4],
            [114.6, -9],
          ]}
          width={0.8}
        />
      </Cast>
      <Cast step={1}>
        <Bud x={114.6} y={-9.2} r={2.7} turn={-14} />
      </Cast>
    </Nodding>
  </>
);

export const ChatRim = () => (
  <Rim className={PAPER}>
    <Stand width={346} life={<ChatFlowers />}>
      {chat.behind}
      {/* They catch the sun of the sidebar's gate on their narrow side. */}
      {circle.map((stone) => (
        <Upright key={stone.x} {...stone} base={1} sun={-1} edge={0.4} />
      ))}
      <Cast step={1}>
        <Stem
          line={[
            [184, 1],
            [185, -3],
            [183, -5.6],
          ]}
          width={0.8}
        />
      </Cast>
      <Cast step={1}>
        <Daisy x={183} y={-6.4} r={4.4} petals={10} turn={6} />
      </Cast>
    </Stand>
    <Stand width={346}>{chat.near}</Stand>
    <Stand
      side="right"
      width={170}
      life={
        <Nodding foot={87} box={[72, -12, 105]}>
          <Cast step={1}>
            <Stem
              line={[
                [90, 1],
                [92, -5],
                [96.4, -10.6],
                [99.4, -9.8],
              ]}
              width={0.8}
            />
            <Stem
              line={[
                [84, 1],
                [82, -4],
                [78.6, -8],
                [76.4, -7],
              ]}
              width={0.8}
            />
            <Bell x={99.6} y={-10} r={4.2} turn={-8} />
            <Bell x={76.2} y={-7.2} r={3.4} turn={10} />
          </Cast>
        </Nodding>
      }
    >
      {chatAnswer.behind}
    </Stand>
    <Stand side="right" width={170}>
      {chatAnswer.near}
    </Stand>
  </Rim>
);

/** A daisy chain in one loop, as children thread it: stem through stem. It hangs from
 * the two tufts on the rim, and the first and the last flower hang below the edge. */
const HOLDS = [188, 326] as const;
const MIDDLE = (HOLDS[0] + HOLDS[1]) / 2;
const chain = rope([HOLDS[0] - MIDDLE, -1], [HOLDS[1] - MIDDLE, -1], 9.6);
const threaded = [
  [0.15, 3.6],
  [0.28, 4.6],
  [0.39, 3.8],
  [0.53, 5.4],
  [0.67, 4.6],
  [0.77, 3.8],
  [0.87, 3.6],
] as const;

export const ChatHang = () => (
  <Hang className={PAPER}>
    <Tied x={MIDDLE} swing={0.5} sway={0.58}>
      <Paper viewBox="-70 -2 140 18">
        <Cast step={2}>
          <Line tone="stem" width={1.1} d={chain.d} />
          {[0.07, 0.21, 0.46, 0.6, 0.93].map((share, index) => {
            const { x, y, turn } = chain.at(share);
            return (
              <Fold
                key={share}
                tone="grass"
                edge={0.3}
                {...leaf({
                  x,
                  y,
                  turn: turn + (index % 2 ? 34 : -146),
                  length: 7,
                  width: 2.6,
                  belly: 0.45,
                })}
              />
            );
          })}
          {threaded.map(([share, r], index) => {
            const { x, y } = chain.at(share);
            return (
              <Daisy
                key={share}
                x={x}
                y={y}
                r={r}
                petals={10}
                turn={index * 17}
              />
            );
          })}
        </Cast>
      </Paper>
    </Tied>
  </Hang>
);

type Crown = readonly (readonly [number, number, number, number])[];
const leaves = (x: number, crown: Crown) =>
  crown.map(([dx, y, rx, ry]) => jagged(x + dx, y, rx, ry, 9)).join("");
/** A birch: a white stem, and leaves in loose clouds as `[x, y, half width, half
 * height]` around it. The clouds in front catch the light. */
const Birch = ({
  x,
  height,
  dark,
  lit,
}: {
  x: number;
  height: number;
  dark: Crown;
  lit: Crown;
}) => (
  <Nodding foot={x} box={[x - 7, -height - 5, x + 7]}>
    <Cast step={1}>
      <Sheet
        tone="daisy"
        edge={0}
        d={polygon([
          [x - 0.9, 1],
          [x - 0.35, -height],
          [x + 0.35, -height],
          [x + 0.9, 1],
        ])}
      />
      <Sheet
        tone="seed"
        edge={0}
        d={polygon([
          [x - 0.7, -2.4],
          [x + 0.2, -2.7],
          [x - 0.7, -3.2],
        ])}
      />
      <Sheet tone="grass" edge={0.3} d={leaves(x, dark)} />
      <Sheet tone="blade" edge={0.3} d={leaves(x, lit)} />
    </Cast>
  </Nodding>
);

/** Where the gate stands on its stretch of shore. The glow behind it has the same place
 * in theme.css, counted from the right end. */
const GATE = 188;
const post = { base: 1, width: 5.4, height: 14.4, edge: 0.35 };
const lintel = polygon(
  [
    [GATE - 12.6, -12.6],
    [GATE - 12.2, -16.4],
    [GATE + 11.8, -17],
    [GATE + 12.8, -12.9],
  ],
  0.8,
);
const rays = slits([
  [-81, 12, 22, 1.8],
  [-63, 13.6, 21.6, 1.8],
  [-32, 7.4, 12.6, 1.6],
  [0, 7.4, 12, 1.6],
  [32, 7.4, 12.6, 1.6],
  [63, 13.6, 21.6, 1.8],
  [81, 12, 22, 1.8],
]);
/** From the gate to the boat. */
const path = glints(
  [
    [GATE - 26, -0.7, 24],
    [GATE - 50, -0.7, 16],
    [GATE - 70, -0.7, 10],
  ],
  1,
);

/** It rocks on its keel. A gust hardly lays it over, or its bow would dip behind the panel. */
const Boat = ({ x }: { x: number }) => (
  <Hanging x={x} y={-1.4} thread={0} tone="boat" swing={-0.6} sway={-4.7}>
    <Paper viewBox="-12 -17 25 18">
      <g transform="translate(0 1.4)">
        <Cast step={1}>
          <Sheet
            tone="boat-sail"
            edge={0.35}
            d="M0.4 -16.6C5.4 -12.4 8 -8.6 8.6 -5.2L0.4 -4.8Z"
          />
          <Sheet
            tone="boat-sail"
            edge={0.3}
            d="M-1.2 -13.6L-1.2 -5.2L-6.6 -5.6C-5.2 -8.4 -3.4 -11 -1.2 -13.6Z"
          />
          <Line tone="boat" width={0.9} d="M-0.4 -17L-0.4 -3" />
          <Sheet
            tone="boat"
            edge={0.4}
            d="M-11.4 -4.4C-6 -3.6 6 -3.6 12 -5C11 -2.2 9.6 -0.8 7 -0.6L-6.6 -0.6C-9.2 -0.8 -10.6 -2.2 -11.4 -4.4Z"
          />
        </Cast>
      </g>
    </Paper>
  </Hanging>
);

const gateTurf = turf({
  from: 160,
  to: 250,
  seed: "gate",
  clumps: [
    [173, 3.4, 5],
    [206, 4.6, 6],
    [224, 1.6, 8],
  ],
});
const TUFT: Swath = [47, 69];
const shore = turf({
  to: 96,
  seed: "shore",
  clumps: [
    [14, 2.4, 10],
    [58, 7.4, 8],
  ],
  tuft: TUFT,
});

export const SidebarRim = () => (
  <Rim className={PAPER}>
    <span className="solstice-gate-sky">
      <span className="solstice-gate-glow" />
    </span>
    <Stand
      side="right"
      width={250}
      life={
        <>
          <Glimmer x={146} y={-0.7} box={[112, -2, 176, 1]} late={3}>
            <Sheet tone="glint" edge={0} d={path} />
          </Glimmer>
          <Boat x={92} />
        </>
      }
    >
      <Cast step={1}>
        <Sheet
          tone="lake"
          edge={0.4}
          lamp={[GATE, 0, 170]}
          d="M4 1C22 -1.4 40 -2.2 62 -2.2L206 -2.2L206 1Z"
        />
      </Cast>
    </Stand>
    <Stand side="right" width={250}>
      <g transform={`translate(${GATE} 0)`}>
        <Sheet tone="ray" edge={0} lamp={[0, 0, 28]} d={rays} />
        <Sheet tone="sun" edge={0.4} lamp={[0, -1, 7]} d={disc(0, 0, 6)} />
      </g>
      <Upright {...post} x={GATE - 8.4} sun={1} />
      <Upright {...post} x={GATE + 8.4} sun={-1} />
      <Cast step={1}>
        <Sheet tone="slate" edge={0.45} d={lintel} />
      </Cast>
      {gateTurf.behind}
      {gateTurf.near}
    </Stand>
    <Stand
      width={96}
      life={
        <>
          <Birch
            x={24}
            height={13}
            dark={[
              [-2.4, -8, 3.4, 2.6],
              [2.6, -10.2, 3.2, 2.8],
            ]}
            lit={[
              [1.6, -7.4, 2.6, 1.9],
              [-1.2, -11.4, 3, 2.5],
              [0.6, -14.4, 2.4, 2.5],
            ]}
          />
          <Birch
            x={37}
            height={9}
            dark={[
              [-1.6, -6, 2.8, 2.2],
              [1.4, -8, 2.4, 2.4],
            ]}
            lit={[
              [1.2, -5.4, 2, 1.6],
              [-0.4, -9.4, 2.2, 2.4],
            ]}
          />
          <Nodding foot={58} box={[45, -11, 71]}>
            {shore.tuft}
          </Nodding>
        </>
      }
    >
      {shore.behind}
    </Stand>
    <Stand width={96}>{shore.near}</Stand>
  </Rim>
);

const wing = turf({
  to: 300,
  seed: "composer",
  clumps: [
    [14, 6, 7],
    [30, 13, 10],
  ],
});
const wingAnswer = turf({
  to: 210,
  seed: "composer answer",
  clumps: [
    [128, 3, 16],
    [160, 6, 10],
  ],
});

/** The left wing of the composer. The scenes draw it once more in front of their
 * puppets, so it brings its own colours. Both keep the time of the one wind and lie on
 * each other at any moment. */
export const ComposerWing = () => (
  <Rim className={PAPER}>
    <Stand
      width={300}
      life={
        <>
          {/* The poppy and the daisy beside it are too close to nod one by one. */}
          <Nodding foot={34} box={[23, -25, 50]}>
            <Cast step={1}>
              <Stem
                line={[
                  [32, 1],
                  [34, -9],
                  [31, -16],
                ]}
                leaves={[[33.4, -7, 52, 9]]}
              />
              <Stem
                line={[
                  [40, 1],
                  [42, -4],
                  [44, -7.4],
                ]}
                width={0.9}
              />
            </Cast>
            <Cast step={1}>
              <Poppy x={31} y={-15.4} r={6.6} turn={-7} />
              <Daisy x={44.4} y={-8} r={4.4} petals={10} />
            </Cast>
          </Nodding>
          <Nodding foot={20} box={[9, -18, 22]}>
            <Cast step={1}>
              <Stem
                line={[
                  [20, 1],
                  [18, -6],
                  [15.6, -11],
                ]}
                width={1}
              />
            </Cast>
            <Cast step={1}>
              <Daisy x={15.4} y={-11.6} r={5.6} turn={6} />
            </Cast>
          </Nodding>
        </>
      }
    >
      {wing.behind}
    </Stand>
    <Stand width={300}>{wing.near}</Stand>
  </Rim>
);

export const Composer = () => (
  <>
    <ComposerWing />
    <Rim className={PAPER}>
      <Stand
        side="right"
        width={210}
        life={
          <Nodding foot={164} box={[152, -15, 179]}>
            <Cast step={1}>
              <Stem
                line={[
                  [158, 1],
                  [160, -5],
                  [158, -9],
                ]}
                width={0.9}
              />
              <Stem
                line={[
                  [170, 1],
                  [171, -3],
                  [173, -5.4],
                ]}
                width={0.8}
              />
              <Daisy x={157.8} y={-9.4} r={5} turn={8} />
              <Daisy x={173.4} y={-6} r={4.2} petals={10} />
            </Cast>
          </Nodding>
        }
      >
        {wingAnswer.behind}
      </Stand>
      <Stand side="right" width={210}>
        {wingAnswer.near}
      </Stand>
    </Rim>
  </>
);

export const ToastCard = () => (
  <ToastTint
    className={PAPER}
    tint="var(--solstice-tint-near)"
    line="var(--solstice-line)"
  />
);

const toast = turf({
  to: 150,
  seed: "toast",
  clumps: [
    [46, 3.2, 9],
    [84, 1.2, 14],
  ],
});

/** Low: the slot of a toast's rim ends 8 px above the card. */
export const ToastRim = () => (
  <Rim className={PAPER}>
    <Stand width={150}>
      {toast.behind}
      {toast.near}
      <Cast step={1}>
        <Daisy x={27} y={-3} r={4.7} turn={8} />
        <Daisy x={36.6} y={-1.6} r={3.3} petals={10} />
      </Cast>
    </Stand>
  </Rim>
);

const dawn = slits([
  [-27, 6.8, 13, 1.9],
  [0, 6.8, 13.6, 1.9],
  [27, 6.8, 13, 1.9],
]);
const sward = fringe({
  crest: [
    [2.6, 24.2],
    [8, 22],
    [14, 21.6],
    [20, 21.8],
    [25.4, 24],
  ],
  floor: 25,
  tall: () => 2.4,
  step: 2.1,
  lean: 0.05,
  seed: "pin",
});

/** The picture as a pin: the sun between its two stones. It keeps away from the edge of
 * its box, which would cut the shadow in a line. */
export const ToastEmblem = () => (
  <Emblem className={PAPER}>
    <Cast step={2}>
      <g transform="translate(14 16.4)">
        <Sheet tone="ray" edge={0} lamp={[0, 0, 24]} d={dawn} />
      </g>
      <Sheet
        tone="sun"
        edge={0.5}
        lamp={[14, 15.4, 6.4]}
        d={disc(14, 16.4, 5.7)}
      />
    </Cast>
    <Upright
      x={6.4}
      base={24}
      width={6.4}
      height={16.4}
      slant={0.16}
      sun={1}
      step={2}
      edge={0.5}
    />
    <Upright
      x={21.6}
      base={24}
      width={6.6}
      height={19.4}
      slant={0.18}
      sun={-1}
      step={2}
      edge={0.5}
    />
    <Cast step={1}>
      <Sheet tone="grass" edge={0.4} d={sward + disc(14, 24.2, 11.4, 1.7)} />
    </Cast>
  </Emblem>
);

const corner = fringe({
  crest: [
    [-1, 34.4],
    [12, 33.8],
    [24, 31.6],
    [37, 28],
  ],
  floor: 37,
  tall: (x) => 1.6 + 4.6 * Math.exp(-(((x - 22) / 6) ** 2)),
  step: 2.3,
  lean: -0.05,
  seed: "avatar",
});

export const Avatar = () => (
  <Mat className={PAPER} tone="mat">
    <Cast step={1}>
      <Sheet tone="grass" edge={0.35} d={corner} />
    </Cast>
    <Cast step={1}>
      <Daisy x={29.6} y={29} r={5.8} petals={11} turn={8} />
    </Cast>
  </Mat>
);
