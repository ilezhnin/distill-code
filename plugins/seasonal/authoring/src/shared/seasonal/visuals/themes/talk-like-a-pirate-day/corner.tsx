// The window's own corner under the sidebar: open water at night, and a letter that
// somebody has sent long ago.
import { Cast, Paper, Sheet, SidebarCorner } from "../../kit";
import { surf } from "./shapes";

const [WIDTH, HEIGHT] = [430, 150];
const FLOOR = HEIGHT + 12;
const SPARE = 24;

const ROWS = [
  { tone: "deep-far", base: 92, rise: 11, step: 44, seed: "open", end: 372 },
  {
    tone: "deep-middle",
    base: 110,
    rise: 14,
    step: 55,
    seed: "sound",
    end: 402,
  },
  { tone: "deep-near", base: 129, rise: 15, step: 68, seed: "bank", end: 424 },
].map(({ tone, end, ...row }) => {
  const shape = {
    ...row,
    from: -SPARE - 6,
    to: end,
    floor: FLOOR,
    curl: 0.6,
    fadeEnd: 190,
  };
  return { tone, water: surf(shape), foam: surf({ ...shape, swell: 1.7 }) };
});

const Row = ({ order }: { order: number }) => {
  const { tone, water, foam } = ROWS[order];
  return (
    <span className={`pirate-row pirate-row-${order} pirate-deep`}>
      <Paper viewBox={`${-SPARE - 6} 60 ${WIDTH + 60} ${FLOOR - 60}`}>
        <Cast step={2}>
          <Sheet tone="deep-foam" edge={0} d={foam} />
        </Cast>
        <Sheet tone={tone} d={water} />
      </Paper>
    </span>
  );
};

/** 0 0 is the water at its middle. */
const Bottle = () => (
  <Paper viewBox="-24 -20 48 34">
    <Cast step={2}>
      <Sheet
        tone="bottle"
        d="M-15.6-7.6H4.4C8.4-7.4 9.4-4.6 12.6-3.8H18.4V3H12.6C9.4 3.8 8.4 6.6 4.4 6.8H-15.6C-17.4 6.8-18.4 5.8-18.4 4V-4.8C-18.4-6.6-17.4-7.6-15.6-7.6Z"
      />
      <Sheet
        tone="chart"
        d="M-13-4.4C-7-5.6-2-3.2 3.4-4.2V3.2C-2 4.2-7 1.8-13 3Z"
      />
      <Sheet
        tone="chart-line"
        edge={0}
        d="M-10.6-1.6H-8.4V-.6H-10.6ZM-6.2-1.4H-4V-.4H-6.2ZM-1.8-1H.4V0H-1.8Z"
      />
      <Sheet tone="trunk" d="M18-4.6H22.4C23.2-3 23.2 2 22.4 3.8H18Z" />
    </Cast>
  </Paper>
);

export const Corner = () => (
  <SidebarCorner height={84}>
    <span className="pirate-corner">
      <Row order={0} />
      <Row order={1} />
      <span className="pirate-bottle">
        <span className="pirate-pitch pirate-deep">
          <Bottle />
        </span>
      </span>
      <Row order={2} />
    </span>
  </SidebarCorner>
);
