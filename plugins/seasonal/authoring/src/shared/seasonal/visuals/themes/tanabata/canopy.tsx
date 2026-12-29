// The focal piece in the upper right corner: bamboo leans in from the side of the
// panel, and five wishes, a paper chain and the lantern hang in it.
import { Cast, Fold, Lamp, Line, MarginPiece, Paper, Sheet } from "../../kit";
import { type Bunch, bunch, cane } from "./bamboo";
import { Blown, Cane, Tied } from "./wind";
import { chain, Lantern, Streamer, Wish } from "./wishes";

const [WIDTH, HEIGHT] = [440, 340];

/** The cane in front grows out of the edge, bows and carries everything. It turns
 * around ROOT, far outside, so that its tip moves most. */
const ROOT = [458, 282] as const;
const front = cane({
  line: [
    ROOT,
    [434, 186],
    [390, 108],
    [318, 60],
    [232, 42],
    [148, 52],
    [82, 86],
  ],
  thick: 13,
  thin: 2.6,
  joint: [56, 30],
});
const FAR_ROOT = [462, 372] as const;
const behind = cane({
  line: [FAR_ROOT, [420, 262], [404, 150], [366, 62], [300, 24], [214, 20]],
  thick: 9,
  thin: 1.8,
  joint: [52, 28],
});

const farBunches = [
  bunch({
    x: 214,
    y: 20,
    turn: 264,
    reach: 12,
    count: 5,
    length: 50,
    seed: "a",
  }),
  bunch({
    x: 262,
    y: 19,
    turn: 236,
    reach: 14,
    count: 4,
    length: 44,
    seed: "b",
  }),
  bunch({
    x: 326,
    y: 36,
    turn: 60,
    reach: 22,
    count: 5,
    length: 48,
    seed: "c",
  }),
  bunch({
    x: 366,
    y: 62,
    turn: 284,
    reach: 26,
    count: 5,
    length: 50,
    seed: "d",
  }),
  bunch({
    x: 407,
    y: 180,
    turn: 292,
    reach: 26,
    count: 6,
    length: 54,
    seed: "e",
  }),
  bunch({
    x: 414,
    y: 238,
    turn: 300,
    reach: 18,
    count: 4,
    length: 44,
    seed: "f",
  }),
  bunch({
    x: 284,
    y: 22,
    turn: 290,
    reach: 16,
    count: 4,
    length: 42,
    seed: "n",
  }),
  bunch({
    x: 394,
    y: 122,
    turn: 56,
    reach: 18,
    count: 5,
    length: 46,
    seed: "p",
  }),
];
const frontBunches = [
  bunch({
    x: 344,
    y: 74,
    turn: 66,
    reach: 22,
    count: 5,
    length: 46,
    seed: "k",
  }),
  bunch({
    x: 412,
    y: 142,
    turn: 296,
    reach: 22,
    count: 5,
    length: 54,
    seed: "m",
  }),
  bunch({
    x: 380,
    y: 98,
    turn: 330,
    reach: 20,
    count: 5,
    length: 48,
    seed: "q",
  }),
  bunch({
    x: 430,
    y: 178,
    turn: 304,
    reach: 20,
    count: 6,
    length: 52,
    seed: "r",
  }),
];
const lampBunches = [
  bunch({
    x: 190,
    y: 45,
    turn: 312,
    reach: 16,
    count: 4,
    length: 42,
    seed: "i",
  }),
];
/** Two sprays that sway by themselves. The 0 0 of each is its place on the cane. */
const spray = bunch({
  x: 0,
  y: 0,
  turn: 300,
  reach: 20,
  count: 5,
  length: 48,
  seed: "h",
});
const lampSpray = bunch({
  x: 0,
  y: 0,
  turn: 58,
  reach: 18,
  count: 5,
  length: 46,
  seed: "j",
});
/** The hand at the tip is loose. Its 0 0 is the end of the cane. */
const tip = bunch({
  x: 0,
  y: 0,
  turn: 244,
  reach: 10,
  count: 7,
  length: 64,
  fan: 112,
  seed: "g",
});

function Leaves({ tone, all }: { tone: string; all: readonly Bunch[] }) {
  return all.map(({ twig, leaves }) => (
    <Cast key={twig} step={2}>
      <Line tone={tone} width={1.3} d={twig} />
      <Fold tone={tone} edge={0.5} {...leaves} />
    </Cast>
  ));
}

/** The paper chain, from the middle between its holds. */
const CHAIN = [363.5, 108] as const;
const links = chain([-57.5, -50], [57.5, 50], 34, 13);

/** From the middle of a cane's root to a place in the box. */
const seen = ([x, y]: readonly [number, number]) =>
  `${-x} ${-y} ${WIDTH} ${HEIGHT}`;

export function Canopy() {
  const [rootX, rootY] = ROOT;
  /** Things on the front cane count from its root. */
  const on = (x: number, y: number) => ({ x: x - rootX, y: y - rootY });
  return (
    <MarginPiece
      side="right"
      anchor="top-corner"
      width={WIDTH}
      height={HEIGHT}
      least={0.345}
    >
      <Lamp
        hues={[
          "var(--tanabata-core)",
          "var(--tanabata-apricot)",
          "var(--tanabata-rose)",
          "var(--tanabata-violet)",
        ]}
        x={222}
        y={136}
        reach={400}
        edge
      />
      <Cane
        x={FAR_ROOT[0]}
        y={FAR_ROOT[1]}
        rest={0.3}
        swing={0.7}
        sway={0.4}
        late={5}
      >
        <Paper viewBox={seen(FAR_ROOT)}>
          <g transform={`translate(${-FAR_ROOT[0]} ${-FAR_ROOT[1]})`}>
            <Leaves tone="leaf-far" all={farBunches} />
            <Cast step={2}>
              <Fold tone="cane-far" {...behind} />
            </Cast>
          </g>
        </Paper>
      </Cane>
      <Cane x={rootX} y={rootY} rest={0.35} swing={0.8} sway={0.42} late={14}>
        <Tied {...on(...CHAIN)} slope={41} swing={0.4} sway={0.5}>
          <Paper viewBox="-70 -62 140 134">
            <Cast step={2}>
              {links.map(({ d, flat }) => (
                <Sheet key={d} tone={flat ? "rose" : "link"} edge={0.4} d={d} />
              ))}
            </Cast>
          </Paper>
        </Tied>
        <Paper viewBox={seen(ROOT)}>
          <g transform={`translate(${-rootX} ${-rootY})`}>
            <Cast step={3}>
              <Fold tone="cane" {...front} />
            </Cast>
            <Leaves tone="leaf" all={frontBunches} />
            <Leaves tone="leaf-lamp" all={lampBunches} />
          </g>
        </Paper>
        <Blown {...on(126, 61)} swing={4} sway={2.6}>
          <Paper viewBox="-80 -50 110 110">
            <Leaves tone="leaf" all={[spray]} />
          </Paper>
        </Blown>
        <Blown {...on(262, 46)} rest={-1.2} swing={1.4} sway={2.4}>
          <Paper viewBox="-30 -50 110 110">
            <Leaves tone="leaf-lamp" all={[lampSpray]} />
          </Paper>
        </Blown>
        <Blown {...on(82, 86)} rest={1.7} swing={7} sway={1.5}>
          <Paper viewBox="-70 -40 90 110">
            <Leaves tone="leaf" all={[tip]} />
          </Paper>
        </Blown>
        <Blown
          {...on(104, 73)}
          thread={32}
          rest={6.2}
          swing={6.8}
          sway={1.3}
          turn={[0.6, 2]}
        >
          <Wish
            tone="indigo"
            length={76}
            pattern="waves"
            bow={9}
            glow={[1, 0]}
          />
        </Blown>
        <Blown
          {...on(146, 53)}
          thread={76}
          rest={5}
          swing={7}
          sway={1.6}
          turn={[0.7, 5]}
        >
          <Wish
            tone="honey"
            length={108}
            width={12}
            pattern="diamonds"
            bow={7}
            glow={[1, 0]}
          />
        </Blown>
        <Blown
          {...on(170, 47)}
          thread={34}
          rest={5.5}
          swing={7}
          sway={1.9}
          turn={[0.66, 8]}
        >
          <Wish
            tone="rose"
            length={84}
            width={16}
            pattern="stars"
            bow={6}
            glow={[1, 0]}
          />
        </Blown>
        <Blown {...on(222, 42)} thread={60} rest={1.7} swing={3.4} sway={1.6}>
          <Blown x={-11} y={38} rest={3.8} swing={7} sway={2.5}>
            <Streamer tone="tail" length={66} />
          </Blown>
          <Blown x={13} y={38} rest={4.1} swing={7.5} sway={2.6}>
            <Streamer tone="tail" length={58} wave={-3} />
          </Blown>
          <Blown x={1} y={44} rest={4.3} swing={8} sway={2.3}>
            <Streamer tone="rose" length={78} wave={3.4} />
          </Blown>
          <Lantern />
        </Blown>
        <Blown
          {...on(282, 49)}
          thread={36}
          rest={5.2}
          swing={7}
          sway={1.75}
          turn={[0.7, 1]}
        >
          <Wish
            tone="cream"
            length={100}
            width={11}
            pattern="leaves"
            bow={6}
            glow={[-1, 0]}
          />
        </Blown>
        <Blown
          {...on(318, 59)}
          thread={72}
          rest={4}
          swing={6.5}
          sway={1.7}
          turn={[0.62, 9]}
        >
          <Wish
            tone="violet"
            length={74}
            pattern="moon"
            bow={7}
            glow={[-1, 0]}
          />
        </Blown>
      </Cane>
    </MarginPiece>
  );
}
