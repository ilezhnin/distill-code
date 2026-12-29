// The window's own corner under the sidebar: crooked roofs that stick out of the fog, and
// one window where somebody is still up.
import {
  Cast,
  Firelight,
  Paper,
  Pivot,
  polygon,
  Sheet,
  SidebarCorner,
  Smoke,
} from "../../kit";
import { crooked, fog } from "./shapes";

const BASE = 152;
const far =
  crooked(-14, BASE, 54, 82, 6, 7) +
  crooked(70, BASE, 40, 74, -5) +
  crooked(150, BASE, 46, 62, 5, 6) +
  crooked(236, BASE, 36, 48, -4);
const near =
  crooked(22, BASE, 58, 66, -7, 9) +
  crooked(106, BASE, 46, 58, 6) +
  crooked(186, BASE, 52, 44, -5, 8) +
  crooked(284, BASE, 38, 32, 3);
const pane = polygon([
  [44, 119],
  [43.4, 106],
  [54.4, 105.4],
  [55, 118.6],
]);
/** Under the light, smaller, or it had a dark ring. */
const paneLow = polygon([
  [44.5, 118.5],
  [43.9, 106.5],
  [53.9, 105.9],
  [54.5, 118.1],
]);
const bars =
  polygon([
    [48.6, 119],
    [48.2, 105.6],
    [49.6, 105.6],
    [50, 119],
  ]) +
  polygon([
    [43.6, 113],
    [43.6, 111.6],
    [54.8, 111.2],
    [54.8, 112.6],
  ]);

export const Corner = () => (
  <SidebarCorner className="friday-paper">
    <Paper viewBox="0 0 430 150">
      <Cast step={2}>
        <Sheet tone="roof-far" d={far} />
      </Cast>
      <Cast step={2}>
        <Sheet tone="roof-near" d={near} />
        <Sheet tone="pane-low" edge={0} d={paneLow} />
        <Sheet tone="roof-near" edge={0} d={bars} />
      </Cast>
    </Paper>
    <Firelight room="corner">
      <Paper viewBox="42 104 14 16">
        <Sheet tone="pane" edge={0} d={pane} />
        <Sheet tone="roof-near" edge={0} d={bars} />
      </Paper>
    </Firelight>
    <Smoke tone="wisp" x={58.4} y={78} rise={26} drift={10} size={5.4} />
    <Pivot x={0} y={0} className="friday-bank friday-bank-far">
      <Paper viewBox="-40 104 430 48">
        <Cast step={2}>
          <Sheet
            tone="mist"
            d={fog(
              114,
              [96, 236, 9],
              [-60, 306, 12],
              [-60, 372, 13],
              [-60, 348, 12],
            )}
          />
        </Cast>
      </Paper>
    </Pivot>
  </SidebarCorner>
);
