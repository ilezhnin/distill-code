// The small paper on the app's edges: snow with fir and holly on the chat, a village
// street on the sidebar, the wings of the composer, the toast and the avatar.
import { type ComponentType, useId } from "react";
import { cn } from "@/shared/lib/cn";
import type { SeasonalStage } from "../../../calendar";
import {
  Cast,
  Firelight,
  Fold,
  fence,
  fir,
  Hang,
  hill,
  house,
  Mat,
  Paper,
  type Point,
  Rim,
  Sheet,
  Smoke,
  Stand,
  star,
  ToastTint,
} from "../../kit";
import type { SeasonalArtProps } from "../../theme";
import {
  Advent,
  AdventFlames,
  Baubles,
  BaubleTwig,
  Cones,
  ConeTwig,
  DressedTree,
  FlagLine,
  Flags,
  Hourglass,
  Lantern,
  LanternFlame,
  Lights,
  LightWire,
  Presents,
  Sled,
  SledFlame,
  Toast,
} from "./figures";
import { Berries, Fir, Holly, Snow, Sprig } from "./green";
import { Bloom } from "./light";
import { LAMPLET, Lamplet, type LampletProps } from "./pins";
import { box } from "./shapes";
import { LAMP } from "./star";
import { WATCH } from "./watch";

const PAPER = "christmas-paper";

interface CottageProps {
  readonly x: number;
  readonly base?: number;
  readonly width: number;
  readonly height: number;
  readonly windows?: 1 | 2;
}

/** A cottage on an edge. Its windows are dark, their light is in CottageLight. */
function Cottage({
  tone,
  chimney,
  base = 0,
  ...size
}: CottageProps & { tone: string; chimney?: boolean }) {
  const parts = house({ base, ...size });
  return (
    <Cast step={1}>
      {chimney && <Sheet tone={tone} d={parts.chimney} />}
      <Sheet tone={tone} d={parts.wall} />
      <Sheet tone="unlit" edge={0} d={parts.panes} />
      <Sheet tone="roof" d={parts.roof} />
    </Cast>
  );
}

/** The fire behind its windows, and what of it falls on the snow before the door. */
function CottageLight({ base = 0, ...size }: CottageProps) {
  const { x, width } = size;
  return (
    <Firelight room={`cottage ${x}`}>
      <Paper viewBox={`${x - width / 2} ${base - 11} ${width} 12`}>
        <Bloom
          color="var(--christmas-pane)"
          strength={0.75}
          r={[10, 6]}
          at={[[x, base - 2.6]]}
        />
        <Sheet tone="window" edge={0} d={house({ base, ...size }).panes} />
      </Paper>
    </Firelight>
  );
}

const STREET = {
  ochre: { x: 29.5, width: 18, height: 14.5, windows: 2 },
  // Lower than its neighbours: over its chimney the slot has to have room for smoke.
  red: { x: 51, width: 17, height: 10.6, windows: 2 },
  slate: { x: 91, width: 17, height: 13.4, windows: 2 },
} as const;

const Street = () => (
  <Stand
    width={206}
    life={
      <>
        <CottageLight {...STREET.ochre} />
        <CottageLight {...STREET.red} />
        <CottageLight {...STREET.slate} />
        <Smoke tone="wisp" x={56.6} y={-11.6} rise={2} drift={21} size={3.2} />
      </>
    }
  >
    <Snow
      tone="drift"
      crest={[
        [0, 1],
        [20, -4],
        [58, -5],
        [112, -3.4],
        [152, -1.8],
        [206, 1],
      ]}
    />
    <Cast step={1}>
      <Fir x={15} height={17.5} />
    </Cast>
    <Cottage tone="wall-ochre" {...STREET.ochre} />
    <Cottage tone="wall-red" chimney {...STREET.red} />
    <Cast step={1}>
      <Fir x={72} height={9.5} />
    </Cast>
    <Cottage tone="wall-slate" {...STREET.slate} />
    <Snow
      crest={[
        [2, 1],
        [30, -2.4],
        [70, -1.6],
        [112, -2.6],
        [156, -0.8],
        [198, 1],
      ]}
    />
  </Stand>
);

/** The light answer at the other end of the street: the wood begins. */
const Wood = () => (
  <Stand side="right" width={150}>
    <Snow
      tone="drift"
      crest={[
        [0, 1],
        [30, -2.6],
        [74, -4],
        [118, -1.8],
        [150, 1],
      ]}
    />
    <Cast step={1}>
      <Fir x={76} height={12.5} />
      <Fir x={88} height={18} />
    </Cast>
    <Snow
      crest={[
        [22, 1],
        [60, -1.6],
        [96, -2.4],
        [142, 1],
      ]}
    />
  </Stand>
);

export const SidebarRim = () => (
  <Rim className={PAPER}>
    <Street />
    <Wood />
  </Rim>
);

/** Snow that hangs over the edge, with drops of `[x, length, width]`. */
function overhang(
  crest: readonly Point[],
  drops: readonly (readonly [number, number, number])[],
) {
  const lap = 2.2;
  const p = (x: number, y: number) => `${x.toFixed(2)} ${y.toFixed(2)}`;
  const [left, right] = [crest[0][0], (crest.at(-1) as Point)[0]];
  let d = `${hill(crest, 0).split("L")[0]}Q${p(right - 3, lap * 0.6)} ${p(right - 8, lap)}`;
  for (const [x, length, width] of drops.toReversed()) {
    const [a, b] = [x - width / 2, x + width / 2];
    d += `L${p(b + 2.6, lap)}C${p(b + 0.6, lap)} ${p(b, lap + length * 0.2)} ${p(b - width * 0.08, length * 0.62)}C${p(b - width * 0.16, length)} ${p(a + width * 0.16, length)} ${p(a + width * 0.08, length * 0.62)}C${p(a, lap + length * 0.2)} ${p(a - 0.6, lap)} ${p(a - 2.6, lap)}`;
  }
  return `${d}L${p(left + 8, lap)}Q${p(left + 3, lap * 0.6)} ${p(left, crest[0][1])}Z`;
}
const SNOW = overhang(
  [
    [0, 0.4],
    [14, -2.2],
    [40, -3.8],
    [68, -2.4],
    [104, -3.6],
    [150, -1.8],
    [200, -3],
    [250, -1.2],
    [312, 0.4],
  ],
  [
    [18, 6, 6],
    [30, 11, 7],
    [44, 7, 6],
    [61, 13.5, 8],
    [78, 6.5, 6],
    [97, 9.5, 7],
    [116, 5, 6],
    [168, 7, 7],
    [184, 4.6, 5],
    [248, 5, 6],
  ],
);

/** The slots begin 12 px inside the panel. */
const STAR_X = LAMP.x - 12;
const WATCH_X = WATCH.x - 12;

/** The snow of the chat's edge with the light of the lamp that hangs at `lamp` below,
 * or of the small one. */
const EdgeSnow = ({ lamp }: { lamp: number }) => (
  <>
    <Sheet tone="snow" d={SNOW} />
    <g className="christmas-lamplight">
      <Sheet tone="warm" edge={0} lamp={[lamp, 46, 128]} d={SNOW} />
    </g>
    <g className="christmas-lamplet">
      <Sheet tone="warm" edge={0} lamp={[LAMPLET.x, LAMPLET.y, 34]} d={SNOW} />
    </g>
  </>
);

/** What of it lies above the edge. The other slot has the drops, and both draw the
 * whole piece, so that no seam shows between them. */
function Crest({ lamp }: { lamp: number }) {
  const id = useId();
  return (
    <>
      <clipPath id={id}>
        <path d={box(-2, -18, 334, 19)} />
      </clipPath>
      <g clipPath={`url(#${id})`}>
        <EdgeSnow lamp={lamp} />
      </g>
    </>
  );
}

/** The answer on the chat: the garden fence and the last fir behind it. */
const Garden = () => (
  <Stand side="right" width={150}>
    <Snow
      tone="drift"
      crest={[
        [0, 1],
        [34, -2.2],
        [82, -4],
        [122, -2],
        [150, 1],
      ]}
    />
    <Cast step={1}>
      <Fir x={98} height={17} />
      <Sheet
        tone="wood"
        d={fence({
          from: 52,
          to: 84,
          base: 0,
          height: 9.5,
          step: 5.4,
          slat: 2,
          wild: 0.5,
          seed: "garden",
        })}
      />
    </Cast>
    <Snow
      crest={[
        [18, 1],
        [58, -1.8],
        [100, -2.4],
        [140, 1],
      ]}
    />
  </Stand>
);

/** The snow, the sprig and the garden are the same all season. On the snow stands what
 * the stage is about, and `Flames` is what of it burns. */
const chatRim = (
  evening: string,
  lamp: number,
  Figure: ComponentType,
  Flames?: ComponentType,
) =>
  function ChatRim() {
    return (
      <Rim className={cn(PAPER, evening)}>
        <Stand width={330} life={Flames && <Flames />}>
          <Snow
            tone="drift"
            crest={[
              [2, 1],
              [18, -4.6],
              [50, -8.2],
              [92, -5.4],
              [134, -6.6],
              [186, -3.2],
              [226, -4.4],
              [280, -1.4],
              [326, 1],
            ]}
          />
          <Cast step={1}>
            <Sprig x={76} y={-2} turn={73} length={40} />
            <Sprig x={72} y={-2} turn={-70} length={35} />
            <Sprig x={72} y={2} turn={32} length={24} />
            <Sprig x={66} y={2} turn={-30} length={23} />
          </Cast>
          <Cast step={1}>
            <Holly x={71} y={-3} turn={62} length={17} />
            <Holly x={68} y={-3} turn={-54} length={17} />
          </Cast>
          <Berries
            at={[
              [66.4, -5, 2.5],
              [73.2, -4.6, 2.5],
              [69.8, -9.2, 2.6],
            ]}
          />
          <Figure />
          <Crest lamp={lamp} />
        </Stand>
        <Garden />
      </Rim>
    );
  };

export const chatRims: Readonly<
  Record<SeasonalStage, ComponentType<SeasonalArtProps>>
> = {
  ambient: chatRim("christmas-ambient", STAR_X, Advent, AdventFlames),
  buildup: chatRim("christmas-buildup", STAR_X, Presents),
  celebration: chatRim("christmas-feast", STAR_X, DressedTree),
  "new-year-countdown": chatRim("christmas-midnight", WATCH_X, Hourglass),
  "new-year": chatRim("christmas-midnight", WATCH_X, Toast),
  afterglow: chatRim("christmas-afterglow", STAR_X, Sled, SledFlame),
};

/** `Line` is what is tied to the edge, and `Strung` hangs from it and sways. */
const chatHang = (
  evening: string,
  lamp: number,
  lamplet: LampletProps,
  Line?: ComponentType,
  Strung?: ComponentType,
) =>
  function ChatHang() {
    return (
      <Hang className={cn(PAPER, evening)}>
        <Lamplet {...lamplet} />
        <Paper viewBox="0 0 446 16">
          {Line && <Line />}
          <Cast step={2}>
            <EdgeSnow lamp={lamp} />
          </Cast>
        </Paper>
        {Strung && <Strung />}
      </Hang>
    );
  };

export const chatHangs: Readonly<
  Record<SeasonalStage, ComponentType<SeasonalArtProps>>
> = {
  ambient: chatHang(
    "christmas-ambient",
    STAR_X,
    { strength: 0.6 },
    ConeTwig,
    Cones,
  ),
  buildup: chatHang(
    "christmas-buildup",
    STAR_X,
    { strength: 0.75 },
    LightWire,
    Lights,
  ),
  celebration: chatHang(
    "christmas-feast",
    STAR_X,
    { strength: 0.9 },
    BaubleTwig,
    Baubles,
  ),
  "new-year-countdown": chatHang(
    "christmas-midnight",
    WATCH_X,
    { strength: 0.75, left: 4 },
    FlagLine,
    Flags,
  ),
  "new-year": chatHang(
    "christmas-midnight",
    WATCH_X,
    { strength: 0.9, left: 0 },
    FlagLine,
    Flags,
  ),
  afterglow: chatHang("christmas-afterglow", STAR_X, { strength: 0.42 }),
};

/** The left wing of the composer. The scenes draw it once more in front of their
 * puppets, so it brings its own colours. */
export const ComposerWing = () => (
  <Rim className={PAPER}>
    <Stand width={300}>
      <Snow
        tone="drift"
        crest={[
          [0, 1],
          [12, -4],
          [34, -6],
          [78, -3.8],
          [136, -2.2],
          [220, -2.4],
          [298, 1],
        ]}
      />
      <Cast step={1}>
        <Fir x={35} height={12.5} />
        <Fir x={24} height={18} />
        <Fir x={11} height={26} />
      </Cast>
      <Snow
        crest={[
          [4, 1],
          [24, -3.2],
          [60, -2],
          [110, -1],
          [180, -1.6],
          [262, 1],
        ]}
      />
    </Stand>
  </Rim>
);

/** The last house on the way home, and the lantern before it. They are no part of the
 * wing, so in a scene the puppets pass in front of them. */
const HOME = { x: 60, base: -2.6, width: 15.4, height: 11.4 } as const;
const LANTERN = { x: 80, top: -15.6 } as const;

export const Composer = () => (
  <>
    <Rim className={PAPER}>
      <Stand width={90}>
        <Cottage tone="wall-red" chimney {...HOME} />
        <Lantern {...LANTERN} />
      </Stand>
    </Rim>
    <ComposerWing />
    <Rim className={PAPER}>
      <Stand
        width={90}
        life={
          <>
            <CottageLight {...HOME} />
            <LanternFlame {...LANTERN} />
            <Smoke
              tone="wisp"
              x={64.9}
              y={-15.2}
              rise={4.6}
              drift={17}
              size={3.8}
            />
          </>
        }
      >
        {null}
      </Stand>
    </Rim>
    <Rim className={PAPER}>
      <Stand side="right" width={240}>
        <Snow
          tone="drift"
          crest={[
            [0, 1],
            [70, -1.4],
            [130, -2.2],
            [178, -4.8],
            [212, -3.4],
            [240, 1],
          ]}
        />
        <Cast step={1}>
          <Sprig x={182} y={-1.8} turn={-76} length={27} />
          <Sprig x={181} y={-1.8} turn={72} length={23} />
        </Cast>
        <Berries
          at={[
            [179.4, -3.6, 2.2],
            [184.2, -3, 2],
          ]}
        />
        <Snow
          crest={[
            [40, 1],
            [110, -1],
            [160, -1.8],
            [200, -2.2],
            [234, 1],
          ]}
        />
      </Stand>
    </Rim>
  </>
);

export const ToastCard = () => (
  <ToastTint
    className={PAPER}
    tint="var(--christmas-tint)"
    line="var(--christmas-line)"
  />
);

export const ToastRim = () => (
  <Rim className={PAPER}>
    <Stand width={128}>
      <Snow
        tone="drift"
        crest={[
          [0, 1],
          [14, -2.6],
          [40, -3.6],
          [84, -1.6],
          [128, 1],
        ]}
      />
      <Cast step={1}>
        <Sprig x={31} y={-1.2} turn={-74} length={17} />
        <Sprig x={31} y={-1.2} turn={70} length={20} />
      </Cast>
      <Berries at={[[30.6, -3, 1.9]]} />
      <Snow
        crest={[
          [4, 1],
          [34, -1.5],
          [70, -1.2],
          [112, 1],
        ]}
      />
    </Stand>
  </Rim>
);

export const Avatar = () => (
  <Mat className={PAPER} tone="mat">
    <Cast step={1}>
      <Sheet tone="fir" d={fir({ x: 28.6, base: 32, height: 12, width: 8 })} />
    </Cast>
    <Cast step={1}>
      <Sheet
        tone="snow"
        d={hill(
          [
            [-1, 33],
            [6, 31.4],
            [14, 32.2],
            [22, 32.8],
            [30, 30.6],
            [37, 30],
          ],
          37,
        )}
      />
    </Cast>
    <Cast step={1}>
      <Fold tone="gold" {...star({ x: 6.4, y: 6.8, r: 4 })} />
    </Cast>
  </Mat>
);
