// Cherry flowers as paper: open ones, buds, and the bunches they grow in.
import {
  Cast,
  type Folded,
  Fold,
  frame,
  join,
  Line,
  Sheet,
  seededRandom,
} from "../../kit";
import { bud, cherry, type Flower, heart, stamens, weeper } from "./cuts";

interface BloomProps extends Flower {
  readonly tone?: string;
  readonly step?: 1 | 2;
}

/** One blossom that is near enough to show its stamens. */
export function Bloom({ tone = "bloom", step = 2, ...flower }: BloomProps) {
  const { threads, grains } = stamens(flower);
  return (
    <Cast step={step}>
      <Fold tone={tone} edge={0.4} {...cherry(flower)} />
      <Sheet tone="heart" edge={0} d={heart(flower)} />
      {flower.r > 8 && <Line tone="heart" width={0.4} d={threads} />}
      <Sheet tone="pollen" edge={0} d={grains} />
    </Cast>
  );
}

interface BunchProps {
  readonly x: number;
  readonly y: number;
  /** The way its stalks hang, 180 is down. */
  readonly turn?: number;
  /** Radius of its blossoms. */
  readonly r: number;
  readonly open?: number;
  readonly buds?: number;
  readonly seed: string;
  readonly spread?: number;
  readonly tone?: string;
}

/** Cherry blossoms grow in bunches: a few stalks from one spur, some still closed. */
export function Bunch({
  x,
  y,
  turn = 180,
  r,
  open = 4,
  buds = 2,
  seed,
  spread = 150,
  tone = "bloom",
}: BunchProps) {
  const random = seededRandom(seed);
  const count = open + buds;
  let stalks = "";
  const flowers: BloomProps[] = [];
  const closed: { petals: Folded; cup: string }[] = [];
  for (let index = 0; index < count; index += 1) {
    // The closed ones hang at both ends of the row.
    const slot = (index + 0.5) / count - 0.5;
    const shut =
      index < Math.floor(buds / 2) || index >= count - Math.ceil(buds / 2);
    const own = turn + slot * spread + (random() - 0.5) * 18;
    const far = r * (shut ? 1.9 : 0.95) * (0.9 + random() * 0.45);
    const place = frame(x, y, own);
    // Weight bends the stalk down.
    const [ex, ey] = place(far, 0);
    const end = [ex, ey + r * 0.14] as const;
    const [mx, my] = place(far * 0.55, 0);
    stalks += `M${x} ${y}Q${mx.toFixed(2)} ${(my - r * 0.12).toFixed(2)} ${end[0].toFixed(2)} ${end[1].toFixed(2)}`;
    if (shut) {
      closed.push(
        bud({
          x: end[0],
          y: end[1],
          turn: own + (180 - own) * 0.45,
          length: r * (0.62 + random() * 0.2),
        }),
      );
    } else {
      flowers.push({
        x: end[0],
        y: end[1],
        r: r * (0.86 + random() * 0.26),
        turn: random() * 72,
        away: own,
        flat: 0.6 + random() * 0.4,
      });
    }
  }
  // The one that looks straight at us lies on top.
  flowers.sort((a, b) => (a.flat ?? 1) - (b.flat ?? 1));
  return (
    <>
      <Cast step={1}>
        <Line tone="stalk" width={Math.max(0.6, r * 0.075)} d={stalks} />
        <Fold
          tone="bud"
          edge={0.3}
          {...join(...closed.map(({ petals }) => petals))}
        />
        <Sheet tone="cup" edge={0} d={closed.map(({ cup }) => cup).join("")} />
      </Cast>
      {flowers.map((flower) => (
        <Bloom key={`${flower.x}/${flower.y}`} tone={tone} {...flower} />
      ))}
    </>
  );
}

/** The garden's cherry, from 18 px high. */
export function Weeper({
  step = 2,
  ...tree
}: Parameters<typeof weeper>[0] & { step?: 1 | 2 }) {
  const { limbs, under, twigs, florets } = weeper(tree);
  const edge = Math.min(0.35, tree.height * 0.012);
  return (
    <>
      <Cast step={step}>
        <Sheet tone="bark" edge={edge} d={limbs} />
        <Sheet tone="bark-under" edge={0} d={under} />
      </Cast>
      <Cast step={step}>
        <Line tone="bark" width={Math.min(0.7, tree.width * 0.012)} d={twigs} />
        <Sheet tone="bloom-far" edge={edge} d={florets[0]} />
        <Sheet tone="bloom-mid" edge={edge} d={florets[1]} />
        <Sheet tone="bloom" edge={edge} d={florets[2]} />
      </Cast>
    </>
  );
}
