// The rubber duck, in one place: it sits on the monitor, on the rims, in the corner
// of each avatar, and it plays in both scenes. It looks to the left and its 0 0 is
// the middle of its foot. At a size of 1 it is 58 px wide and 45 high.
import { Cast, disc, type Point, Sheet } from "../../kit";
import { reshape } from "./punch";

/** Where the head turns. */
export const NECK: Point = [-8, -22];

export const duck = {
  body: "M-13 0C-20.5-.6-25.4-7-24.4-14.4-23.8-19-20.4-22.6-15-23.4L1.6-22.6C6.6-19.6 13.6-19.8 18.8-22.8 21.4-24.4 23.8-27 26.4-28.4 28.2-21.4 27.4-10.6 21-4.4 17.4-1 12.4 0 7.4 0Z",
  wing: "M-3.6-12.6C1.6-17.4 9.8-17.6 17.4-19.2 17.2-10.4 10.6-5 3.6-5.4-1.4-5.7-5.2-8.8-3.6-12.6Z",
  head: "M-21.8-33.2C-21.8-40.2-16.4-45.4-9.2-45.4-1.8-45.4 4-39.8 4-32.6 4-25.2-1.8-19.6-9.2-19.6-16.4-19.6-21.8-25.4-21.8-33.2Z",
  /** Two lips that turn up at their ends. */
  upper:
    "M-18.4-36.4C-21.6-36.6-25.6-34.4-31.6-35.4-32.4-31.6-28-29.6-18.6-30.4Z",
  lower: "M-18.6-31.4C-24-30-27.6-30-30-30.8-29.4-27-24.6-25.6-18-27.2Z",
  eye: disc(-12.8, -35.2, 2.1, 2.5),
} as const;

/** The same shape at another size and place. With a `size` below 0 it is mirrored. */
export const place = (
  d: string,
  { x = 0, y = 0, size = 1 }: { x?: number; y?: number; size?: number },
): string => reshape(d, (px, py) => [x + px * size, y + py * Math.abs(size)]);

interface DuckProps {
  readonly x: number;
  readonly y: number;
  readonly size?: number;
  readonly glow?: readonly [x: number, y: number];
}

export function DuckHead({ glow, ...seat }: DuckProps) {
  return (
    <Cast step={1} glow={glow}>
      <Sheet tone="duck" d={place(duck.head, seat)} />
      <Sheet tone="bill" d={place(duck.lower, seat)} />
      <Sheet tone="bill" d={place(duck.upper, seat)} />
      <Sheet tone="eye" edge={0} d={place(duck.eye, seat)} />
    </Cast>
  );
}

export function DuckBody({ glow, ...seat }: DuckProps) {
  return (
    <Cast step={2} glow={glow}>
      <Sheet tone="duck" d={place(duck.body, seat)} />
      <Cast step={1}>
        <Sheet tone="wing" d={place(duck.wing, seat)} />
      </Cast>
    </Cast>
  );
}

/** The whole duck, for the places where it only sits. */
export const Duck = (props: DuckProps) => (
  <>
    <DuckBody {...props} />
    <DuckHead {...props} />
  </>
);
