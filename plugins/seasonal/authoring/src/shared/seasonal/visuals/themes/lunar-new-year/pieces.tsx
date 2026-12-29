// What several drawings of this occasion are made of: lanterns and their tassels,
// blossoms and buds, firecrackers, cloud scrolls.
import {
  Cast,
  disc,
  Firelight,
  Flame,
  Fold,
  Line,
  Paper,
  type Point,
  polygon,
  Sheet,
} from "../../kit";
import {
  box,
  cutPlum,
  drift,
  plum,
  roundLantern,
  stamens,
  tassel,
} from "./shapes";

const band = (
  y: number,
  top: number,
  foot: number,
  height: number,
  round = 1,
) =>
  polygon(
    [
      [-top / 2, y],
      [top / 2, y],
      [foot / 2, y + height],
      [-foot / 2, y + height],
    ],
    round,
  );

interface LanternProps {
  readonly width: number;
  readonly height: number;
  readonly gores?: number;
  readonly lit?: boolean;
  /** The way to the lamp from here, see Cast. */
  readonly glow?: Point;
}

/** A sprig cut out of the skin of the lit one: `[degrees, level, radius, turn]`. */
const CUT_BLOSSOMS = [
  [-16, 0.24, 18, 8],
  [31, -0.2, 14, 40],
  [-52, -0.16, 11.5, -12],
  [56, 0.4, 10, 5],
] as const;
/** The buds between them. */
const CUT_BUDS = [
  [4, -0.42, 2.4],
  [12, -0.02, 2],
  [30, 0.42, 2.6],
  [-44, 0.5, 2.6],
  [-30, -0.44, 2.2],
  [20, 0.7, 2],
  [-68, 0.28, 2.4],
  [66, -0.12, 2.2],
] as const;

/** The papers of a lantern from the ring at 0 0, where the thread ends, down to the lower
 * cap. */
function lanternPapers({ width, height, gores = 8, lit }: LanternProps) {
  const neck = width * 0.36;
  const cap = height * 0.085;
  const { skin, ribs, wrap, collar } = roundLantern({
    width,
    height,
    neck,
    gores,
  });
  const middle = cap * 1.7 + height / 2;
  const lamp = [0, height * 0.06, width * 0.55] as const;
  // Too small for a pattern below 60 px.
  const holes =
    lit && width > 60
      ? [
          ...CUT_BLOSSOMS.map(([degrees, level, r, turn]) =>
            wrap(cutPlum({ r, turn }), degrees, level),
          ),
          ...CUT_BUDS.map(([degrees, level, r]) =>
            wrap(disc(0, 0, r), degrees, level),
          ),
        ].join("")
      : "";
  const at = `translate(0 ${middle})`;
  const caps = (
    <Cast step={1}>
      <Sheet tone="gold" d={band(cap * 0.8, neck * 0.94, neck * 1.08, cap)} />
      <Sheet
        tone="gold"
        d={band(middle + height / 2 - cap * 0.1, neck * 1.08, neck * 0.94, cap)}
      />
      <Sheet
        tone="gold-back"
        d={band(
          middle + height / 2 + cap * 0.85,
          neck * 0.62,
          neck * 0.46,
          cap * 0.8,
        )}
      />
    </Cast>
  );
  /** The skin with the light behind it, in the tones `glow`, or in those that `ember`
   * leaves when the flame is low. */
  const shining = (glow: "glow" | "ember") => (
    <g transform={at}>
      <Sheet tone={glow} edge={0.8} lamp={lamp} d={skin.lit + skin.shade} />
      <Sheet tone={`${glow}-fold`} edge={0} lamp={lamp} d={skin.shade} />
      {holes && (
        <Sheet
          tone={glow === "glow" ? "flame" : "ember-hole"}
          edge={0}
          lamp={lamp}
          d={holes}
        />
      )}
    </g>
  );
  return {
    middle,
    ring: <Sheet tone="gold-back" d={band(0, neck * 0.5, neck * 0.62, cap)} />,
    dull: (
      <g transform={at}>
        <Fold tone="skin" {...skin} />
      </g>
    ),
    shining,
    /** The wires and the gold paper around both caps. */
    front: (
      <>
        <g transform={at}>
          <Line tone="rib" width={width / 118} d={ribs} />
          <Cast step={1}>
            <Sheet tone="gold" edge={0.4} d={collar(-1, height * 0.17)} />
            <Sheet tone="gold" edge={0.4} d={collar(1, height * 0.1)} />
          </Cast>
        </g>
        {caps}
      </>
    ),
    caps,
  };
}
const stepOf = ({ width, lit }: LanternProps) => (width < 30 ? 2 : lit ? 3 : 4);

/** A lantern whose light rests. */
export function LanternArt(props: LanternProps) {
  const { ring, dull, shining, front } = lanternPapers(props);
  return (
    <Cast step={stepOf(props)} glow={props.glow}>
      {ring}
      {props.lit ? shining("glow") : dull}
      {front}
    </Cast>
  );
}
const boxOf = ({ width, height }: LanternProps) =>
  `${-width / 2 - 2} 0 ${width + 4} ${height * 1.374}`;
export const Lantern = (props: LanternProps) => (
  <Paper viewBox={boxOf(props)}>
    <LanternArt {...props} />
  </Paper>
);

interface CandleLanternProps extends Omit<LanternProps, "lit" | "glow"> {
  /** The name of its candle. Whatever else that candle lights takes the same. */
  readonly candle: string;
  /** Reach of its light on the air around it. */
  readonly halo?: number;
  /** Large enough for the flame itself to show through the paper. */
  readonly flame?: boolean;
}
/** A lantern with a candle in it, for a Hanging. The skin is there twice, low and bright,
 * and the light on the bright one wavers. The wires and the gold paper lie over both. */
export function CandleLantern({
  candle,
  halo = 0,
  flame = false,
  ...size
}: CandleLanternProps) {
  const lantern = { ...size, lit: true };
  const { middle, ring, shining, front, caps } = lanternPapers(lantern);
  const { width, height } = size;
  const [wide, y] = [Math.max(halo, width / 2) + 2, height * 0.7];
  const top = Math.min(0, y - halo);
  const box = `${-wide} ${top} ${wide * 2} ${Math.max(height * 1.374, y + halo) - top}`;
  const air = halo > 0 && (
    <Sheet tone="halo" edge={0} lamp={[0, y, halo]} d={disc(0, y, halo)} />
  );
  return (
    <>
      <Paper viewBox={box}>
        <g opacity={0.75}>{air}</g>
        <Cast step={stepOf(lantern)}>
          {ring}
          {shining("ember")}
          {caps}
        </Cast>
      </Paper>
      <Firelight flame={candle}>
        <Paper viewBox={box}>
          <g opacity={0.5}>{air}</g>
          {shining("glow")}
        </Paper>
      </Firelight>
      {flame && (
        <Flame
          x={0}
          y={middle + height * 0.3}
          height={height * 0.34}
          tone="candle"
          name={candle}
        >
          <Sheet
            tone="candle-bloom"
            edge={0}
            lamp={[0, -height * 0.14, height * 0.32]}
            d={disc(0, -height * 0.14, height * 0.32)}
          />
        </Flame>
      )}
      <Paper viewBox={boxOf(lantern)}>{front}</Paper>
    </>
  );
}
/** Where the tassel is tied, below the ring. */
export const tie = (height: number) => height * (1 + 0.085 * 3.2);

interface TasselProps {
  readonly size: number;
  readonly glow?: Point;
}
export function TasselArt({ size, glow }: TasselProps) {
  return (
    <Cast step={2} glow={glow}>
      <Sheet tone="gold" d={disc(0, size * 0.1, size * 0.09)} />
      <g transform={`translate(0 ${size * 0.26})`}>
        <Fold tone="skin" edge={0.3} {...tassel(size * 0.72, size * 0.36)} />
      </g>
      <Sheet
        tone="gold"
        edge={0.3}
        d={band(size * 0.17, size * 0.17, size * 0.23, size * 0.13, 0.6)}
      />
    </Cast>
  );
}
export const Tassel = (props: TasselProps) => (
  <Paper
    viewBox={`${-props.size * 0.18 - 1} 0 ${props.size * 0.36 + 2} ${props.size}`}
  >
    <TasselArt {...props} />
  </Paper>
);

interface BlossomProps {
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly turn?: number;
  readonly tone?: string;
}

export function Blossom({ x, y, r, turn = 0, tone = "plum" }: BlossomProps) {
  const { threads, anthers } = stamens({ x, y, turn, r: r * 0.46 });
  return (
    <Cast step={r > 6 ? 2 : 1}>
      <Fold tone={tone} edge={0.4} {...plum({ x, y, turn, r })} />
      {r > 6 && <Line tone="flame" width={0.5} d={threads} />}
      <Sheet
        tone="gold"
        edge={0}
        d={r > 6 ? anthers : disc(x, y, Math.max(0.7, r * 0.24))}
      />
    </Cast>
  );
}

/** `deep` is the darker of the two papers. Later ones lie in front. */
type Bloom = readonly [
  x: number,
  y: number,
  r: number,
  turn: number,
  deep: number,
];
export const Blossoms = ({ at }: { readonly at: readonly Bloom[] }) =>
  at.map(([x, y, r, turn, deep]) => (
    <Blossom
      key={`${x}/${y}`}
      x={x}
      y={y}
      r={r}
      turn={turn}
      tone={deep ? "bud" : "plum"}
    />
  ));

type Bud = readonly [x: number, y: number, r: number];
export const Buds = ({ at }: { readonly at: readonly Bud[] }) => (
  <Cast step={1}>
    {at.map(([x, y, r]) => (
      <Sheet
        key={`${x}/${y}`}
        tone="bud"
        edge={r > 2 ? 0.4 : 0.3}
        d={disc(x, y, r)}
      />
    ))}
  </Cast>
);

/** From the tie at 0 0 down to the band that holds a pair of crackers. */
export const KNOT = 5.2;
const TUBE = polygon(
  [
    [-1.75, 0.8],
    [1.75, 0.8],
    [1.75, 12],
    [-1.75, 12],
  ],
  0.7,
);
const TUBE_ENDS = box(-1.75, 1.8, 3.5, 1.2) + box(-1.75, 10.2, 3.5, 1.1);
/** Two paper tubes on one thread, tied to a gold band. */
export const CrackerPair = ({ lean = 22 }: { readonly lean?: number }) => (
  <>
    <Line tone="thread" width={0.8} d={`M0 -1L0 ${KNOT + 0.8}`} />
    {[lean + 2, 2 - lean].map((turn) => (
      <g key={turn} transform={`translate(0 ${KNOT}) rotate(${turn})`}>
        <Cast step={1}>
          <Sheet tone="skin" d={TUBE} />
          <Sheet tone="gold" edge={0} d={TUBE_ENDS} />
        </Cast>
      </g>
    ))}
    <Sheet tone="gold" edge={0.3} d={disc(0, KNOT, 1.5)} />
  </>
);

interface CloudProps {
  readonly x: number;
  readonly r: number;
  readonly lobes?: 1 | 2 | 3;
}
/** A cloud scroll on an edge, in two sheets. */
export function Cloud({ x, r, lobes }: CloudProps) {
  const { head, back, rolls } = drift(x, r, lobes);
  return (
    <>
      <Cast step={1}>
        <Sheet tone="cloud-back" d={back} />
      </Cast>
      <Cast step={2}>
        <Sheet tone="cloud" d={head} />
        <Line tone="scroll" width={0.5 + r * 0.07} d={rolls} />
      </Cast>
    </>
  );
}
