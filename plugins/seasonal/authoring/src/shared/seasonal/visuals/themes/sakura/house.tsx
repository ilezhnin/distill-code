// The tea house: a small one under a deep thatched roof, its paper windows lit.
import {
  Cast,
  Firelight,
  Line,
  Paper,
  type Point,
  polygon,
  Sheet,
} from "../../kit";
import { curved } from "./cuts";
import { Warmth } from "./light";

interface TeaHouseProps {
  readonly x: number;
  readonly base: number;
  /** Its height in px, 17 on a rim. */
  readonly height?: number;
  readonly step?: 1 | 2;
}

/** What the drawing of the house and the light in it share. */
const plan = ({ x, base, height = 17 }: TeaHouseProps) => {
  const unit = height / 17;
  const p = (dx: number, up: number): Point => [
    x + dx * unit,
    base - up * unit,
  ];
  const board = (from: number, to: number, top: number, foot: number) =>
    polygon([p(from, foot), p(from, top), p(to, top), p(to, foot)]);
  return {
    unit,
    p,
    board,
    panes: [-11.4, -5.2, 1, 7.2]
      .map((from) => board(from, from + 4.6, 7.8, 2.6))
      .join(""),
    bars: [-9.1, -2.9, 3.3, 9.5]
      .map((dx) => `M${p(dx, 7.8).join(" ")}L${p(dx, 2.6).join(" ")}`)
      .join(""),
  };
};

/** Its windows are dark: the light in them is in TeaHouseLight. */
export function TeaHouse({ step = 1, ...house }: TeaHouseProps) {
  const { unit, p, board, panes } = plan(house);
  return (
    <Cast step={step}>
      <Sheet tone="bark" edge={0.3} d={board(-15.5, 15.5, 2.4, 0.8)} />
      <Sheet
        tone="bark-under"
        edge={0}
        d={
          board(-13, -11.6, 1.4, -0.6) +
          board(-0.7, 0.7, 1.4, -0.6) +
          board(11.6, 13, 1.4, -0.6)
        }
      />
      <Sheet tone="wall" edge={0} d={board(-13, 13, 9, 2)} />
      <Sheet tone="unlit" edge={0} d={panes} />
      <Sheet
        tone="roof"
        edge={0.45}
        d={curved(
          [p(-19.5, 7.6), p(-13, 10.4), p(-8.4, 15.6)],
          [p(8.4, 15.6), p(13, 10.4), p(19.5, 7.6)],
          [p(10, 8.4), p(0, 8.6), p(-10, 8.4)],
        )}
      />
      <Sheet
        tone="ridge"
        edge={0.3}
        d={polygon(
          [p(-9.6, 15), p(-10.2, 16.9), p(10.2, 16.9), p(9.6, 15)],
          0.5 * unit,
        )}
      />
    </Cast>
  );
}

/** The fire on its hearth: the lit panes over the dark ones, and what of them falls on
 * the veranda and the grass. */
export function TeaHouseLight(house: TeaHouseProps) {
  const { x, base } = house;
  const { unit, panes, bars } = plan(house);
  return (
    <Firelight room={`tea house ${x}`}>
      <Paper
        viewBox={[x - 19 * unit, base - 9 * unit, 38 * unit, 10.6 * unit]
          .map((value) => value.toFixed(1))
          .join(" ")}
      >
        <Warmth
          x={x}
          y={base - 3.8 * unit}
          size={[18 * unit, 5.2 * unit]}
          strength={0.7}
        />
        <Sheet tone="window" edge={0} d={panes} />
        <Line tone="wall" width={0.45 * unit} d={bars} />
      </Paper>
    </Firelight>
  );
}
