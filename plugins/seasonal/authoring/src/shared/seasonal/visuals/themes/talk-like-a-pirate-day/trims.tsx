// The small paper on the app's edges: the rail of the ship on the chat, a chain of
// islands on the sidebar, a mooring on the composer, the toast and the avatar.
import {
  Cast,
  cut,
  disc,
  Emblem,
  Firelight,
  Fold,
  Glow,
  Hang,
  Hanging,
  hill,
  Line,
  Mat,
  Paper,
  Pivot,
  polygon,
  Rim,
  Sheet,
  Stand,
  stone,
  ToastTint,
} from "../../kit";
import { Rope } from "./rope";
import { surf } from "./shapes";
import { Swung } from "./swung";

const PAPER = "pirate-paper";

/** A board on the edge. Its foot fills the last row, its ends were sawn by hand. */
function Board({
  from,
  to,
  top = -3.2,
  joints = [],
}: {
  from: number;
  to: number;
  top?: number;
  joints?: readonly number[];
}) {
  return (
    <Cast step={1}>
      <Fold
        tone="teak"
        lit={polygon([
          [from + 1.2, top],
          [to - 2.6, top],
          [to - 1.4, top * 0.35],
          [from + 0.5, top * 0.35],
        ])}
        shade={polygon([
          [from + 0.5, top * 0.35],
          [to - 1.4, top * 0.35],
          [to, 1],
          [from, 1],
        ])}
      />
      <Line
        tone="core"
        width={0.7}
        d={joints.map((x) => `M${x} ${top + 0.4}L${x + 0.7} 1`).join("")}
      />
    </Cast>
  );
}

/** A line that is too small for strands: dark inside, light where it is round. */
const Thin = ({ d, width = 2.4 }: { d: string; width?: number }) => (
  <>
    <Line tone="core" width={width} d={d} />
    <Line tone="rope" width={width * 0.56} d={d} />
  </>
);

/** Rope laid down in rings, one on the other, with a dark well in its middle and an end
 * that was left lying. */
function Coil({ x, base }: { x: number; base: number }) {
  const ring = (half: number, y: number, bow: number) =>
    `M${x - half} ${y - bow}C${x - half} ${y + bow * 0.5} ${x + half} ${y + bow * 0.5} ${x + half} ${y - bow}`;
  return (
    <Cast step={1}>
      <Sheet tone="hollow" edge={0} d={disc(x, base - 9.8, 11.4, 2.5)} />
      <Thin
        width={3}
        d={`M${x - 13} ${base - 9.8}C${x - 13} ${base - 13.8} ${x + 13} ${base - 13.8} ${x + 13} ${base - 9.8}`}
      />
      <Thin width={3} d={ring(15, base - 1.6, 1.8)} />
      <Thin width={3} d={ring(14.2, base - 4.1, 2.2)} />
      <Thin width={3} d={ring(13.4, base - 6.8, 2.8)} />
      <Thin
        width={3}
        d={`M${x + 4} ${base - 11.6}C${x + 13} ${base - 11.4} ${x + 11} ${base - 2.4} ${x + 21} ${base - 1.4}`}
      />
    </Cast>
  );
}

/** A cleat with a line made fast to it in a figure of eight. */
const Cleat = ({ x, base }: { x: number; base: number }) => (
  <Cast step={1}>
    <Sheet
      tone="brass"
      d={`M${x - 9.4} ${base - 6.2}C${x - 5} ${base - 6.8} ${x + 5} ${base - 6.8} ${x + 9.4} ${base - 6.2}Q${x + 10} ${base - 4.6} ${x + 8.4} ${base - 4.2}L${x + 4} ${base - 3.8}L${x + 5} ${base}H${x - 5}L${x - 4} ${base - 3.8}L${x - 8.4} ${base - 4.2}Q${x - 10} ${base - 4.6} ${x - 9.4} ${base - 6.2}Z`}
    />
    <Thin
      d={`M${x - 5.6} ${base - 7}Q${x - 1} ${base - 5.4} ${x + 4.8} ${base - 1.6}`}
    />
    <Thin
      d={`M${x + 5.6} ${base - 7}Q${x + 1} ${base - 5.4} ${x - 4.8} ${base - 1.6}`}
    />
  </Cast>
);

/** Where the chest stands, how large it is drawn, and where it is not quite shut. */
const CHEST = "translate(106 -2.6) scale(0.82)";
const CRACK = "M-12.4 -9.6L-11.8 -11.4L13.6 -13.4L12.6 -9.2Z";

/** What shines out of the chest, below its lid and its sides. */
const ChestLight = () => (
  <Stand
    width={254}
    life={
      <Firelight room="chest">
        <Pivot x={107} y={-8}>
          <Glow
            color="var(--pirate-amber)"
            x={0}
            y={0}
            size={[84, 26]}
            strength={0.95}
          />
        </Pivot>
        <Paper viewBox="95 -14 24 5">
          <g transform={CHEST}>
            <Sheet tone="shine-solid" edge={0} d={CRACK} />
          </g>
        </Paper>
      </Firelight>
    }
  >
    <g transform={CHEST}>
      <Sheet tone="smoulder" edge={0} d={CRACK} />
    </g>
  </Stand>
);

/** The chest, not quite shut. Its foot is at (x, base). */
const Chest = ({ x, base }: { x: number; base: number }) => {
  const at = (dx: number, dy: number) => `${x + dx} ${base + dy}`;
  return (
    <Cast step={1}>
      <Fold
        tone="hull"
        lit={`M${at(-13, -9)}H${x + 3}V${base}H${x - 12.2}Z`}
        shade={`M${at(3, -9)}H${x + 13}L${at(12.2, 0)}H${x + 3}Z`}
      />
      <Fold
        tone="hull"
        lit={`M${at(-13, -10.6)}C${at(-13.4, -14.4)} ${at(-10.6, -16.6)} ${at(-6, -16.9)}L${at(4, -17.6)}C${at(3, -15.6)} ${at(2.8, -13.6)} ${at(3, -11.9)}Z`}
        shade={`M${at(4, -17.6)}L${at(6.6, -17.8)}C${at(11, -17.8)} ${at(13.6, -15.8)} ${at(13.2, -12.7)}L${at(3, -11.9)}C${at(2.8, -13.6)} ${at(3, -15.6)} ${at(4, -17.6)}Z`}
      />
      <Sheet
        tone="brass"
        edge={0}
        d={`M${at(-9.6, -9)}H${x - 7}V${base}H${x - 9.6}ZM${at(7, -9)}H${x + 9.6}V${base}H${x + 7}ZM${at(-9.8, -10.9)}C${at(-9.8, -14)} ${at(-9.2, -15.8)} ${at(-8, -16.5)}L${at(-5.4, -16.9)}C${at(-6.8, -15.4)} ${at(-7.2, -13.4)} ${at(-7.2, -11.1)}ZM${at(7, -12.2)}C${at(7, -14.8)} ${at(6.6, -16.6)} ${at(5.4, -17.7)}L${at(8.2, -17.6)}C${at(9.4, -16.4)} ${at(9.8, -14.6)} ${at(9.7, -12.4)}ZM${at(-2.4, -9.6)}H${x + 2.4}V${base - 5}L${at(0, -3.4)}L${at(-2.4, -5)}Z`}
      />
      <Sheet tone="hollow" edge={0} d={disc(x, base - 7, 0.9)} />
    </Cast>
  );
};

export const ChatRim = () => (
  <Rim className={PAPER}>
    <ChestLight />
    <Stand width={254}>
      <Board from={2} to={240} joints={[74, 168]} />
      <Coil x={27} base={-2.8} />
      <Cleat x={63} base={-3} />
      <g transform={CHEST}>
        <Chest x={0} base={0} />
      </g>
      <Rope
        width={2.8}
        points={[
          [122, -4],
          [138, -4.6],
          [150, -4],
          [170, -4.8],
          [190, -4.4],
        ]}
      />
      <Knot x={151} y={-4.8} />
      <Cleat x={197} base={-3} />
      <Rope
        width={2.8}
        points={[
          [204, -4.6],
          [213, -4.2],
          [222, -4.9],
          [230, -4.3],
        ]}
      />
    </Stand>
    <Stand side="right" width={150}>
      <Board from={22} to={142} joints={[58]} />
      <Bollard x={96} base={-2.4} />
      <Rope
        width={2.8}
        points={[
          [90, -6],
          [78, -4.4],
          [62, -4.8],
          [44, -4.2],
        ]}
      />
    </Stand>
  </Rim>
);

/** A knot in a rope that lies along an edge. */
function Knot({ x, y }: { x: number; y: number }) {
  return (
    <Cast step={1}>
      <Rope
        width={2.7}
        points={[
          [x - 4.4, y + 1.6],
          [x - 1.6, y - 2.6],
          [x + 2.4, y - 1.8],
          [x + 2, y + 1.8],
        ]}
      />
      <Rope
        width={2.7}
        points={[
          [x - 2.4, y + 1.6],
          [x, y + 0.8],
          [x + 3.8, y - 2.2],
        ]}
      />
    </Cast>
  );
}

const Bollard = ({ x, base }: { x: number; base: number }) => (
  <Cast step={1}>
    <Fold
      tone="bronze"
      lit={`M${x - 4.4} ${base}V${base - 9}H${x}V${base}ZM${x - 6.6} ${base - 9}Q${x - 6.4} ${base - 13} ${x} ${base - 13.4}V${base - 8.6}Z`}
      shade={`M${x} ${base}V${base - 9}H${x + 4.4}V${base}ZM${x} ${base - 8.6}V${base - 13.4}Q${x + 6.4} ${base - 13} ${x + 6.6} ${base - 9}Z`}
    />
    {[2, 4.6].map((up) => (
      <Rope
        key={up}
        width={2.7}
        points={[
          [x - 5.2, base - up - 0.6],
          [x, base - up + 0.4],
          [x + 5.2, base - up - 0.6],
        ]}
      />
    ))}
  </Cast>
);

/** The stopper knot of a line that was left hanging, the pennant, and in a chat that has
 * no margin for the lantern of the picture a small one. */
const LOW = "translate(-7 1.6) scale(0.5)";
export const ChatHang = () => (
  <Hang className={PAPER}>
    <Swung x={151.5} y={0} sway={6} gust={4} caught={2.5}>
      <Paper viewBox="-6 -1 12 17">
        <Cast step={2}>
          <Rope
            width={2.4}
            points={[
              [0, -1],
              [0.6, 4],
              [0, 8],
            ]}
          />
          <Sheet tone="rope" d={disc(0, 10, 3.5)} />
          <Line
            tone="core"
            width={0.8}
            d="M-2.6 8.2Q0 10 3 8.4M-3.3 10.4Q0 12 3.4 10.2M-1.4 6.8Q-2 10.4-.4 13.4M1.4 6.8Q2 10.4.8 13.4"
          />
        </Cast>
      </Paper>
    </Swung>
    <Swung x={122} y={0} sway={5.6} gust={5} caught={3}>
      <Paper viewBox="-7 -1 14 17">
        <Cast step={2}>
          <Fold
            tone="berry"
            lit="M-5.4-1H0V9.8L-5.2 14Z"
            shade="M0-1H5.4L5.2 14 0 9.8Z"
          />
          <Sheet tone="canvas" edge={0} d="M-5.4 3.2H5.4V5.4H-5.4Z" />
        </Cast>
      </Paper>
    </Swung>
    <span className="pirate-low-lamp">
      <Swung x={199} y={0} sway={5.6} gust={5} caught={4}>
        <Paper viewBox="-9 -1 18 18">
          <Line tone="rope" width={1.4} d="M0-1V3" />
          <g transform={LOW}>
            <SmallLantern lit={false} />
          </g>
        </Paper>
        <Firelight flame="low">
          <Paper viewBox="-5 7 10 7">
            <g transform={LOW}>
              <SmallGlass />
            </g>
          </Paper>
        </Firelight>
        <Paper viewBox="-9 -1 18 18">
          <g transform={LOW}>
            <SmallFrame />
          </g>
        </Paper>
      </Swung>
    </span>
  </Hang>
);

/** What the small lantern throws under the chat's text. Text scrolls up to 17px below the
 * edge: what is bright ends there, and only a trace goes on. */
export const LowLight = () => (
  <span className="pirate-low-lamp pirate-low-light">
    <Glow
      color="var(--pirate-copper)"
      x={0}
      y={0}
      size={[420, 250]}
      strength={0.4}
    />
    <Firelight flame="low">
      <Glow
        color="var(--pirate-amber)"
        x={0}
        y={0}
        size={[190, 44]}
        strength={1}
      />
    </Firelight>
  </span>
);

/** A palm for places where a frond has no room for teeth. It bends around its foot. */
function SmallPalm({
  x,
  base,
  height,
  lean = 0,
  sway,
}: {
  x: number;
  base: number;
  height: number;
  lean?: number;
  sway: number;
}) {
  // Around its foot, which is a bit inside the island and above the water behind it.
  const [cx, cy] = [lean, -0.1 - height * 0.74];
  const r = height * 0.52;
  const blade = (dx: number, rise: number, dy: number) =>
    `M${cx} ${cy}Q${cx + dx * 0.5} ${cy - rise} ${cx + dx} ${cy + dy}Q${cx + dx * 0.44} ${cy - rise * 0.34} ${cx} ${cy + 0.7}Z`;
  const wide = Math.ceil(r + Math.abs(lean) + 1);
  const high = Math.ceil(height * 1.3);
  return (
    <Hanging x={x} y={base + 0.1} thread={0} tone="palm" swing={4} sway={sway}>
      <Paper viewBox={`${-wide} ${-high} ${wide * 2} ${high + 1}`}>
        <Cast step={1}>
          <Line
            tone="trunk"
            width={Math.max(1.2, height * 0.095)}
            d={`M0 0Q${lean * 0.2} ${-0.1 - height * 0.4} ${cx} ${cy}`}
          />
          <Sheet
            tone="palm"
            edge={0.35}
            d={
              blade(-r, r * 0.72, r * 0.42) +
              blade(-r * 0.62, r * 1.3, -r * 0.42)
            }
          />
          <Sheet
            tone="palm-dark"
            edge={0.35}
            d={
              blade(r, r * 0.72, r * 0.46) +
              blade(r * 0.6, r * 1.34, -r * 0.44) +
              blade(r * 0.42, r * 0.3, r * 0.66)
            }
          />
        </Cast>
      </Paper>
    </Hanging>
  );
}

/** She drifts with the water and pitches on it. Her 0 0 is the water at her middle. */
function SmallShip({ x, base }: { x: number; base: number }) {
  const at = (dx: number, dy: number) => `${dx} ${dy}`;
  return (
    <Pivot x={x} y={base} className="pirate-bob">
      <Paper viewBox="-12 -19 24 21">
        <Cast step={1}>
          <Line
            tone="hull"
            width={0.8}
            d={`M${at(-2.6, -3)}V-13.4M${at(3, -3)}V-15.6`}
          />
          <Fold
            tone="canvas"
            lit={`M${at(-2.8, -13)}Q${at(-9, -8)} ${at(-7, -4.4)}L${at(-2.8, -4.4)}ZM${at(2.8, -14.8)}Q${at(-3.6, -9)} ${at(-1.2, -4.4)}L${at(2.8, -4.4)}Z`}
            shade={`M${at(3.4, -13)}Q${at(8.4, -8.6)} ${at(8, -4.6)}L${at(3.4, -4.4)}Z`}
          />
          <Sheet
            tone="berry"
            edge={0}
            d={`M${at(3, -17.4)}Q${at(0, -17.8)} ${at(-2.8, -16)}Q${at(0, -15.6)} ${at(3, -14.6)}Z`}
          />
          <Sheet
            tone="hull"
            d={`M${at(-10, -4)}Q${at(0, -1.6)} ${at(9.4, -5)}L${at(7.6, 1)}H-6.6Z`}
          />
        </Cast>
      </Paper>
    </Pivot>
  );
}

/** Water along an edge, from one flat end to the other. It slides to and fro, and its foot
 * stays on the edge. */
const Water = ({
  from,
  to,
  tone,
  rise,
  seed,
}: {
  from: number;
  to: number;
  tone: string;
  rise: number;
  seed: "reef" | "sound" | "cape" | "skerry";
}) => (
  <Pivot x={from} y={0} className={`pirate-lap pirate-lap-${seed}`}>
    <Paper viewBox={`0 -8 ${to - from + 8} 9`}>
      <Cast step={1}>
        <Sheet
          tone={tone}
          d={surf({
            from: 0,
            to: to - from - 12,
            base: -1.1,
            floor: 1,
            step: 17,
            rise,
            seed,
            curl: 0,
            fade: 26,
            fadeEnd: 30,
          })}
        />
      </Cast>
    </Paper>
  </Pivot>
);

export const SidebarRim = () => (
  <Rim className={PAPER}>
    <Stand
      width={222}
      life={<Water from={1} to={217} tone="sea-far" rise={4} seed="reef" />}
    >
      {null}
    </Stand>
    <Stand
      width={222}
      life={
        <>
          <SmallPalm x={39} base={-4.4} height={11} lean={-3.8} sway={6} />
          <SmallPalm x={50} base={-4.6} height={8.8} lean={3.2} sway={7} />
          <SmallShip x={116} base={0.2} />
          <SmallPalm x={176} base={-3} height={10.6} lean={-2.6} sway={6} />
          <Water from={4} to={206} tone="sea-middle" rise={2.4} seed="sound" />
        </>
      }
    >
      <Cast step={1}>
        <Sheet
          tone="sand"
          d={hill(
            [
              [14, 1],
              [26, -3.4],
              [46, -5.4],
              [66, -3.2],
              [82, 1],
            ],
            1,
          )}
        />
        <Fold
          tone="rock"
          {...stone({ x: 65, base: 0, width: 9, height: 6, seed: "reef" })}
        />
      </Cast>
      <Cast step={1}>
        <Sheet
          tone="sand"
          d={hill(
            [
              [152, 1],
              [164, -2.4],
              [178, -3.4],
              [196, 1],
            ],
            1,
          )}
        />
      </Cast>
    </Stand>
    <Stand
      side="right"
      width={130}
      life={<Water from={0} to={128} tone="sea-far" rise={3.6} seed="cape" />}
    >
      {null}
    </Stand>
    <Stand
      side="right"
      width={130}
      life={
        <Water from={14} to={120} tone="sea-middle" rise={2.4} seed="skerry" />
      }
    >
      <Cast step={1}>
        <Fold
          tone="rock"
          {...stone({
            x: 62,
            base: 0,
            width: 15,
            height: 11,
            lean: -0.12,
            seed: "cape",
          })}
        />
        <Fold
          tone="rock"
          {...stone({ x: 75, base: 0, width: 11, height: 6.4, seed: "skerry" })}
        />
      </Cast>
    </Stand>
  </Rim>
);

/** A mooring post, its head cut slantwise so that the rain runs off. */
const Post = ({
  x,
  height,
  wide = 5.6,
}: {
  x: number;
  height: number;
  wide?: number;
}) => (
  <Cast step={1}>
    <Fold
      tone="teak"
      lit={`M${x - wide / 2} 1V${-height + 1.6}L${x + 0.4} ${-height + 0.6}V1Z`}
      shade={`M${x + 0.4} 1V${-height + 0.6}L${x + wide / 2} ${-height}V1Z`}
    />
  </Cast>
);
const Turns = ({ x, y, wide = 7 }: { x: number; y: number; wide?: number }) => (
  <>
    {[0, 2.2].map((down) => (
      <Rope
        key={down}
        width={2.4}
        points={[
          [x - wide / 2, y + down - 0.5],
          [x, y + down + 0.4],
          [x + wide / 2, y + down - 0.3],
        ]}
      />
    ))}
  </>
);

/** The lamp of the mooring. It hangs from the arm on its post. */
const MooringLamp = () => (
  <Hanging x={32.5} y={-21.4} thread={0} tone="bronze" swing={-3.4} sway={6.6}>
    <Paper viewBox="-5 -1 10 15">
      <Cast step={1}>
        <Line tone="bronze" width={0.8} d="M0 0V2.4" />
        <Sheet tone="ember" edge={0} d="M-3 4.8H3L2 11H-2Z" />
        <Sheet
          tone="bronze"
          edge={0}
          d="M-3.8 5.2L0 1.8 3.8 5.2ZM-2.6 10.6H2.6V12.4H-2.6ZM-.4 4.8H.4V11H-.4Z"
        />
      </Cast>
    </Paper>
    <Firelight flame="mooring">
      <Paper viewBox="-3 5 6 6">
        <Sheet
          tone="glass"
          edge={0}
          d="M-2.9 5.2H-.4V10.6H-2ZM.4 5.2H2.9L2 10.6H.4Z"
        />
      </Paper>
    </Firelight>
  </Hanging>
);

/** The left wing of the composer. A scene plays behind it. */
export const ComposerWing = () => (
  <Rim className={PAPER}>
    <Stand
      width={90}
      life={
        <Pivot x={32.5} y={-13}>
          <Glow
            color="var(--pirate-amber)"
            x={0}
            y={0}
            size={[56, 32]}
            strength={0.4}
          />
          <Firelight flame="mooring">
            <Glow
              color="var(--pirate-amber)"
              x={0}
              y={0}
              size={[56, 32]}
              strength={0.69}
            />
          </Firelight>
        </Pivot>
      }
    >
      {null}
    </Stand>
    <Stand width={90} life={<MooringLamp />}>
      <Cast step={1}>
        <Rope
          width={2.4}
          points={[
            [9, -11],
            [15, -7],
            [22, -11.6],
          ]}
        />
      </Cast>
      <Post x={9} height={15.4} />
      <Post x={22.6} height={25} wide={6} />
      <Cast step={1}>
        <Rope
          width={2.4}
          points={[
            [23, -10.4],
            [32, -3.6],
            [41, -7],
          ]}
        />
      </Cast>
      <Post x={41} height={11.4} />
      <Cast step={1}>
        <Turns x={9} y={-11.8} />
        <Turns x={22.8} y={-12.4} wide={7.4} />
        <Turns x={41} y={-8.2} />
      </Cast>
      <Cast step={1}>
        <Line tone="bronze" width={1.3} d="M25-21.4H34.4" />
      </Cast>
      <Cast step={1}>
        <Rope
          width={2.5}
          points={[
            [44, -5.4],
            [52, -1.2],
            [62, -1.6],
            [74, -0.5],
          ]}
        />
        <Knot x={63} y={-2} />
      </Cast>
    </Stand>
  </Rim>
);

export const Composer = () => (
  <>
    <ComposerWing />
    <Rim className={PAPER}>
      <Stand side="right" width={200}>
        <Cast step={1}>
          <Rope
            width={2.5}
            points={[
              [66, -0.4],
              [84, -0.8],
              [104, -0.2],
              [118, -1],
              [131, -5],
              [139.4, -11.6],
            ]}
          />
          <Anchor x={143} />
        </Cast>
      </Stand>
    </Rim>
  </>
);

/** It lies on one arm and its stock. */
const Anchor = ({ x }: { x: number }) => (
  <g transform={`translate(${x} -13) rotate(-62) scale(0.84)`}>
    <Cast step={1}>
      <Sheet tone="iron" d={cut(disc(0, -2.4, 2.6), disc(0, -2.4, 1.3))} />
      <Sheet
        tone="iron"
        d="M-1.1 0H1.1L1.4 15.6C5.4 14.8 8 12.4 8.8 9.4L6.6 9.8 10 5.4 12 10.4 10.4 10C9.4 14.8 5.6 18.4 0 18.8-5.6 18.4-9.4 14.8-10.4 10L-12 10.4-10 5.4-6.6 9.8-8.8 9.4C-8 12.4-5.4 14.8-1.4 15.6Z"
      />
      <Sheet
        tone="teak"
        d={polygon(
          [
            [-6.8, 1.4],
            [6.8, 1.4],
            [6.8, 3.8],
            [-6.8, 3.8],
          ],
          1,
        )}
      />
    </Cast>
  </g>
);

export const ToastCard = () => (
  <ToastTint
    className={PAPER}
    tint="var(--pirate-tint)"
    line="var(--pirate-line)"
  />
);

export const ToastRim = () => (
  <Rim className={PAPER}>
    <Stand width={150}>
      <Cast step={1}>
        <Rope
          width={2.6}
          points={[
            [3, -0.4],
            [30, -0.9],
            [52, -0.3],
            [78, -1],
            [104, -0.4],
            [132, -0.8],
          ]}
        />
      </Cast>
      <Knot x={44} y={-1.6} />
    </Stand>
  </Rim>
);

const GLASS = "M6 12H22L20 23H8Z";
const SmallGlass = () => (
  <>
    <Sheet tone="glass" edge={0} lamp={[14, 18, 10]} d={GLASS} />
    <Sheet tone="shine" edge={0} lamp={[14, 18, 6.5]} d={GLASS} />
  </>
);
/** What lies in front of the glass. Below a light the bars stay away: they would shine
 * through it. */
const SmallFrame = ({ bars = true }: { bars?: boolean }) => (
  <>
    {bars && (
      <Sheet
        tone="bronze"
        edge={0}
        d="M5.2 11.8H7.2L9.2 23H7.4ZM22.8 11.8H20.8L18.8 23H20.6ZM10.6 11.8H12L12.4 23H11.2ZM17.4 11.8H16L15.6 23H16.8Z"
      />
    )}
    <Sheet
      tone="brass"
      d="M4 11.4Q14 9.8 24 11.4L23.8 13.4Q14 11.8 4.2 13.4Z"
    />
    <Fold
      tone="brass"
      lit="M6.6 22.4H14V25H7.4ZM9.4 25H14V27.6Z"
      shade="M14 22.4H21.4L20.6 25H14ZM14 25H18.6L14 27.6Z"
    />
  </>
);

/** The lantern of the picture on a square of 28. Where its light lives, that lies over an
 * unlit glass. */
const SmallLantern = ({ lit = true }: { lit?: boolean }) => (
  <Cast step={2}>
    <Sheet tone="brass" d={cut(disc(14, 3.2, 2.8), disc(14, 3.2, 1.5))} />
    <Fold
      tone="bronze"
      lit="M14 5.2V11.4L4.2 12.2C7.6 10.8 10.4 8.8 11.6 5.8Z"
      shade="M14 5.2 16.4 5.8C17.6 8.8 20.4 10.8 23.8 12.2L14 11.4Z"
    />
    {lit ? (
      <SmallGlass />
    ) : (
      <Sheet tone="ember-near" edge={0} lamp={[14, 18, 10]} d={GLASS} />
    )}
    <SmallFrame bars={lit} />
  </Cast>
);

export const ToastEmblem = () => (
  <Emblem className={`${PAPER} pirate-pin`}>
    <SmallLantern />
  </Emblem>
);

export const Avatar = () => (
  <Mat className={PAPER} tone="mat">
    <Cast step={1}>
      <Sheet
        tone="sea-far"
        d="M-1 28.6C2 28.2 3.8 30.4 7 30.8 11 31.4 13.6 29.8 17.4 31.2 21.4 32.6 25 30.6 29 31.6 32 32.2 34.4 31.4 37 32V37H-1Z"
      />
    </Cast>
    <Cast step={1}>
      <Sheet
        tone="sea-near"
        d="M-1 32.4C3 31.6 5.6 33.8 10 33.6 14.4 33.4 16.6 32.2 21 33.4 25.6 34.6 29 32.8 37 34.2V37H-1Z"
      />
    </Cast>
    <g transform="translate(23.4 0.5) scale(0.42)">
      <SmallLantern />
    </g>
  </Mat>
);
