import type { ComponentType, CSSProperties, ReactNode, SVGProps } from "react";
import type { SeasonalEventId } from "../../calendar";
import type { SeasonalVisuals, SeasonalVisualTheme } from "../theme";
import "./nature.css";

type NatureEventId = Extract<
  SeasonalEventId,
  "easter" | "earth-day" | "cosmonautics-day"
>;

type ArtVariables = CSSProperties & Record<`--${string}`, string | number>;

function Drawing(props: SVGProps<SVGSVGElement>) {
  return <svg aria-hidden="true" focusable="false" {...props} />;
}

function steps(count: number): number[] {
  return Array.from({ length: count }, (_, index) => index);
}

/** Scatter copies of one drawing; coprime steps keep neighbours apart.
 * Beside a transcript the stylesheet folds the places into its two margins. */
function Scatter({
  className,
  count,
  offset,
  viewBox,
  children,
}: {
  className: string;
  count: number;
  offset: number;
  viewBox: string;
  children: ReactNode;
}) {
  return steps(count).map((index) => {
    const place = (index * 61 + offset) % 100;
    return (
      <Drawing
        key={place}
        className={`nature-mote ${className}`}
        viewBox={viewBox}
        style={
          {
            "--nature-place": place / 100,
            "--nature-side": index % 2,
            top: `${(index * 37 + offset * 3) % 100}%`,
            scale: 0.7 + ((index * 5) % 7) / 10,
            animationDelay: `-${index * 3.7}s`,
            animationDuration: `${17 + ((index * 5) % 11)}s`,
          } as ArtVariables
        }
      >
        {children}
      </Drawing>
    );
  });
}

/** The longest run each surface can show, in pixels. */
const runLength = { sidebar: 640, chat: 2200, composer: 800, toast: 640 };

/** Repeats 9px-high motifs in turn. Only whole motifs show, centred on the edge.
 * Rims meet their surface at y=8 and the composer at y=9. */
function run(
  surface: keyof typeof runLength,
  width: number,
  ...motifs: ComponentType[]
) {
  const copies = steps(Math.ceil(runLength[surface] / width));
  return function Run() {
    return (
      <span
        className={`nature-art nature-run nature-${surface}`}
        style={{ "--nature-motif": `${width}px` } as ArtVariables}
      >
        {copies.map((copy) => {
          const Motif = motifs[copy % motifs.length];
          return (
            <Drawing key={copy} viewBox={`0 0 ${width} 9`} style={{ width }}>
              <Motif />
            </Drawing>
          );
        })}
      </span>
    );
  };
}

function Emblem({ tint, children }: { tint: string; children: ReactNode }) {
  return (
    <span
      className="nature-art nature-emblem"
      style={{ "--nature-tint": `var(--nature-${tint})` } as ArtVariables}
    >
      <Drawing viewBox="0 0 28 28">{children}</Drawing>
    </span>
  );
}

function Frame({ kind, children }: { kind: string; children: ReactNode }) {
  return (
    <span className={`nature-art nature-frame nature-frame-${kind}`}>
      <Drawing viewBox="0 0 36 36">{children}</Drawing>
    </span>
  );
}

const sceneDurations = {
  hare: 12_000,
  chick: 12_000,
  maple: 12_500,
  tide: 12_500,
  liftoff: 12_000,
  landing: 12_500,
} as const;

/** Scenes are drawn at 1:1 in the 34px ledge with their ground on y=34.
 * CSS keyframes run on the same clock that removes the scene. */
function Scene({
  name,
  children,
}: {
  name: keyof typeof sceneDurations;
  children: ReactNode;
}) {
  return (
    <Drawing
      className={`nature-art nature-scene nature-scene-${name}`}
      viewBox="0 0 240 34"
      preserveAspectRatio="xMinYMax meet"
      style={{ "--nature-scene": `${sceneDurations[name]}ms` } as ArtVariables}
    >
      {children}
    </Drawing>
  );
}

/** Starts an animation at a fraction of the scene. */
function cue(at: number): CSSProperties {
  return { animationDelay: `calc(var(--nature-scene) * ${at})` };
}

/* Easter: willow, wicker and hidden painted eggs. */

const eggShell =
  "M0-5.5C3-5.5 4.3-1.5 4.3 1 4.3 3.7 2.4 5 0 5S-4.3 3.7-4.3 1C-4.3-1.5-3-5.5 0-5.5Z";

function PaintedEgg({ pattern }: { pattern: "zigzag" | "bands" | "petals" }) {
  return (
    <>
      <path className={`nature-egg nature-egg-${pattern}`} d={eggShell} />
      {pattern === "zigzag" && (
        <path
          className="nature-egg-paint"
          d="m-3.6-.6 1.4-1.4L-.8-.6.8-2 2.2-.6 3.6-2M-3.2 2.4h6.4"
        />
      )}
      {pattern === "bands" && (
        <path
          className="nature-egg-paint"
          d="M-2.9-2.2q2.9 1.4 5.8 0M-3.6 1.4q3.6 1.6 7.2 0"
        />
      )}
      {pattern === "petals" && (
        <path
          className="nature-egg-paint"
          d="M0-2.8v5.2M-2.3-1.5l4.6 2.6m0-2.6-4.6 2.6"
        />
      )}
    </>
  );
}

const catkins = [
  [20, 11, 38],
  [33, 15, 104],
  [45, 24, 48],
  [57, 29, 112],
  [67, 41, 62],
  [80, 47, 118],
] as const;

function EasterAtmosphere() {
  return (
    <span className="nature-art nature-atmosphere nature-dawn">
      <Drawing className="nature-corner nature-willow" viewBox="0 0 100 76">
        <path
          className="nature-twig"
          d="M0 2C28 6 55 24 88 58M22 7C40 5 57 8 73 17M43 20C46 35 49 47 58 61"
        />
        {catkins.map(([x, y, angle]) => (
          <g key={x} transform={`translate(${x} ${y}) rotate(${angle})`}>
            <path
              className="nature-catkin"
              d="M0 0C-4-4-3-10 0-12 3-10 4-4 0 0Z"
            />
            <path className="nature-twig" d="M-2-3Q0 1 2-3" />
          </g>
        ))}
        <path
          className="nature-catkin"
          d="M73 17q3-6 9-5-2 7-9 5ZM58 61q-1 7 4 10 3-6-4-10ZM88 58q0 7 6 9 2-7-6-9Z"
        />
      </Drawing>
      <Drawing className="nature-corner nature-meadow" viewBox="0 0 110 48">
        <path
          className="nature-blades"
          d="M4 48Q7 30 1 20M13 48Q12 28 22 15M22 48Q24 36 18 27M36 48Q34 34 43 26M50 48Q53 38 48 31M65 48Q63 38 72 33M84 48Q86 42 82 38M98 48q0-4 4-7"
        />
        <g transform="translate(31 40) rotate(-14) scale(1.5)">
          <PaintedEgg pattern="petals" />
        </g>
        <g transform="translate(75 42) rotate(18) scale(1.1)">
          <PaintedEgg pattern="bands" />
        </g>
      </Drawing>
      <Scatter
        className="nature-down"
        count={16}
        offset={9}
        viewBox="0 0 12 12"
      >
        <path d="M6 7.4 6 11M6 7 2 3.5M6 7 4.3 1.8M6 7 7.7 1.8M6 7l4-3.5M6 7 1.4 6.6M6 7l4.6-.4" />
      </Scatter>
    </span>
  );
}

/** Rows of strands that pass over and under the stakes in turn. */
function weave(width: number, top: number, rows: readonly number[]) {
  const strands = rows.map((y, row) =>
    steps(width / 8 + 1)
      .map((pair) => `M${pair * 8 + (row % 2 ? -2.6 : 1.4)} ${y}h3.2`)
      .join(""),
  );
  return (
    <>
      <path className="nature-basket-shade" d={`M0 ${top}H${width}V9H0Z`} />
      <path className="nature-basket-strands" d={strands.join("")} />
    </>
  );
}

function BasketMotif() {
  return (
    <>
      <path
        className="nature-leaf nature-contour"
        d="M31 6Q28.4 4.4 28.4 1.6 31.4 2.4 32 5 32.4 1.8 35.4.8 35.8 4.2 33 6ZM60.4 6Q57.6 4.8 57.4 2 60 2.4 61 4.8 61.6 2 64.4 1.4 64 4.6 61.6 6Z"
      />
      <g transform="translate(12 4.9) rotate(-12) scale(.8)">
        <PaintedEgg pattern="zigzag" />
      </g>
      <g transform="translate(21 5.2) rotate(14) scale(.74)">
        <PaintedEgg pattern="bands" />
      </g>
      <g transform="translate(47 4.9) rotate(10) scale(.8)">
        <PaintedEgg pattern="petals" />
      </g>
      {weave(72, 5.3, [6.4, 8.2])}
    </>
  );
}

function WickerMotif() {
  return weave(24, 1.6, [2.7, 4.5, 6.3, 8.1]);
}

function EggHuntMotif() {
  return (
    <>
      <path
        className="nature-blades"
        d="M9 9Q9 4.6 6 2.6M11 9Q11.4 5 11 1.6M13 9Q13 5.4 16.4 3.4M36 9Q36 5.6 39 3.4M38 9Q39 6.4 42 6M78 9Q78 5.6 75 4M80 9Q80.4 5 80 2.4M82 9Q82.4 5.6 85.4 4"
      />
      <g transform="translate(22 5.4) rotate(-20) scale(.72)">
        <PaintedEgg pattern="bands" />
      </g>
      <g transform="translate(30 5.5) rotate(16) scale(.7)">
        <PaintedEgg pattern="zigzag" />
      </g>
      <g transform="translate(91 5.6) rotate(68) scale(.7)">
        <PaintedEgg pattern="petals" />
      </g>
      <path
        className="nature-blades"
        d="M18 9Q18 7 16.6 6M26 9Q26 7 27 6M86.4 9Q86.4 7.4 85.4 6.6M96 9Q96 6.6 98.4 5"
      />
    </>
  );
}

function WillowFrame() {
  return (
    <Frame kind="willow">
      <path
        className="nature-twig nature-frame-stem"
        d="M4.4 24C2.6 16.6 3.4 9 9 5.2 12.4 3.2 16 3 20 3.2M31.4 13C33 19.6 32 26 27.6 30"
      />
      {[
        [4.4, 19.6, -30],
        [5, 11.6, 14],
        [11.6, 4.4, 62],
        [32, 19.4, 160],
      ].map(([x, y, angle]) => (
        <path
          key={y}
          className="nature-catkin nature-contour"
          transform={`translate(${x} ${y}) rotate(${angle})`}
          d="M0 2C-2.4.4-2-2.8 0-4 2-2.8 2.4.4 0 2Z"
        />
      ))}
      <path
        className="nature-bow nature-contour"
        d="M15 31.2Q9.8 27.6 10.4 31.2T15 31.2Q20.2 27.6 19.6 31.2T15 31.2ZM15 31.4 12.8 34.2M15 31.4 17.2 34.2"
      />
    </Frame>
  );
}

function BasketEmblem() {
  return (
    <Emblem tint="gold">
      <path
        className="nature-emblem-hoop-edge"
        d="M5.4 15.4C5.4-.4 22.6-.4 22.6 15.4"
      />
      <path
        className="nature-emblem-hoop"
        d="M5.4 15.4C5.4-.4 22.6-.4 22.6 15.4"
      />
      <g transform="translate(8.8 13.6) rotate(-18) scale(.86)">
        <PaintedEgg pattern="bands" />
      </g>
      <g transform="translate(19.2 13.6) rotate(18) scale(.86)">
        <PaintedEgg pattern="petals" />
      </g>
      <g transform="translate(14 11.8) scale(1.16)">
        <PaintedEgg pattern="zigzag" />
      </g>
      <path
        className="nature-basket nature-contour"
        d="M4.4 15.4H23.6L21.4 25H6.6Z"
      />
      <path
        className="nature-basket-lines"
        d="M6 18.6H22M6.6 21.8H21.4M10 16v2.4M14 16v2.4M18 16v2.4M8.2 19v2.6M12 19v2.6M16 19v2.6M19.8 19v2.6M10.2 22v2.6M14 22v2.6M17.8 22v2.6"
      />
      <rect
        className="nature-basket nature-contour"
        x="3.2"
        y="13.8"
        width="21.6"
        height="2.8"
        rx="1.4"
      />
    </Emblem>
  );
}

function HareHidesEgg() {
  return (
    <Scene name="hare">
      <path
        className="nature-blades nature-stage"
        d="M139 34q0-6-4-9M143 34q1-9-1-14M160 34q-1-8 4-12M164 34q0-4 5-7"
      />
      <g className="nature-rolling-egg">
        <g className="nature-rolling-rest">
          <g className="nature-rolling-turn">
            <g transform="scale(1.15)">
              <PaintedEgg pattern="zigzag" />
            </g>
          </g>
        </g>
      </g>
      <g className="nature-hare">
        <path
          className="nature-fur-shade"
          d="M8-11C5-15 1-19-1-18.5 0-15 4-12 7-10Z"
        />
        <g className="nature-hare-ear">
          <path
            className="nature-fur"
            d="M10-11C8-16 6-20.5 4-21 3.5-17 6-13 8.5-10Z"
          />
          <path className="nature-ear-lining" d="M8.2-12.8Q6.5-16 5.2-18" />
        </g>
        <circle className="nature-catkin" cx="-11" cy="-5.5" r="2.3" />
        <path
          className="nature-fur"
          d="M-10 0C-13-4-11-10-5-10-1-10 2-9 4-8 5-11 8-13 11-12 14-11 15-9 14.5-8 14-6.5 12-6 10-6 9-3 9-2 8.5 0H5L4.5-3C2-2 1-1.5 1 0Z"
        />
        <path
          className="nature-fur-line"
          d="M-7-7Q-1-8-1-3-2-1-6-1M12-7l3 .6M12-6.6l2.4 1.3"
        />
        <circle className="nature-ink" cx="11" cy="-9.3" r=".8" />
      </g>
      <g className="nature-tuft">
        <path
          className="nature-leaf"
          d="M140 34Q140 25 136 22 143 25 144 29 145 22 143 17 149 22 149 28 150 21 155 17 153 23 154 28 157 23 163 22 158 27 158 34Z"
        />
      </g>
    </Scene>
  );
}

const crack = "L-5-10.5-2.5-7.5 0-10.5 2.5-7.5 5-10.5 7.5-8";

function ChickHatches() {
  return (
    <Scene name="chick">
      <g className="nature-stage">
        <path
          className="nature-nest"
          d="M58 29q32 7 64 0-3 5-8 5H66q-5 0-8-5Z"
        />
        <path
          className="nature-nest-straw"
          d="M58 29q32 6 64 0M61 31.6q29 4.6 58 0M61 29l5 4m5-3 5 4m4-3 5 3m5-3 5 3m4-3 5 2.4m4-3.4-5 4M118 28l-4 4"
        />
        <g transform="translate(70 26.6) rotate(-16) scale(1.15)">
          <PaintedEgg pattern="bands" />
        </g>
        <g transform="translate(110 26.6)">
          <g className="nature-egg-answer">
            <g transform="rotate(14) scale(1.15)">
              <PaintedEgg pattern="petals" />
            </g>
            <path
              className="nature-crack nature-crack-answer"
              pathLength="1"
              d="M-4.6-1.6-2.4-3.6-1.2-1 .8-3.4 2.4-.8 4.8-2.4"
            />
          </g>
        </g>
      </g>
      <g className="nature-stage" transform="translate(90 33)">
        <g className="nature-hatching">
          <g className="nature-chick">
            <path
              className="nature-chick-body nature-chick-wing"
              d="M-5.5-7Q-9-10-7.5-13-5-12-4-9Z"
            />
            <path
              className="nature-chick-body nature-chick-wing nature-chick-wing-right"
              d="M5.5-7Q9-10 7.5-13 5-12 4-9Z"
            />
            <path
              className="nature-chick-body"
              d="M-6.2-13C-6.2-21.2 6.2-21.2 6.2-13V-4H-6.2Z"
            />
            <path
              className="nature-beak"
              d="M-1.7-12.4 0-13.6l1.7 1.2L0-10.6Z"
            />
            <g className="nature-chick-eyes">
              <circle className="nature-ink" cx="-2.9" cy="-13.7" r=".95" />
              <circle className="nature-ink" cx="2.9" cy="-13.7" r=".95" />
            </g>
          </g>
          <path
            className="nature-shell"
            d={`M-7.5-8${crack}C7.8-3 4.5 0 0 0S-7.8-3-7.5-8Z`}
          />
          <path className="nature-egg-paint" d="M-6.5-4.5q6.5 2.8 13 0" />
          <g className="nature-shell-cap">
            <path
              className="nature-shell"
              d={`M-7.5-8${crack}C7-14.5 4-20 0-20S-7-14.5-7.5-8Z`}
            />
            <path
              className="nature-egg-paint"
              d="M-5.6-14q5.6 2.8 11.2 0M-2-17h.1M2-17h.1"
            />
          </g>
          <path className="nature-crack" pathLength="1" d={`M-7.5-8${crack}`} />
        </g>
      </g>
    </Scene>
  );
}

/* Earth Day: contours, maple keys and the tide line. */

const samara =
  "M2.6 11.2C.6 11 .6 8.6 2.4 8.2 3.4 8 4 8 4.5 8.3 4.7 5 6.8 1.5 11 .6 13.2.3 13 2.8 11.6 4.6 9.6 7.2 6.8 8 5 9.5 4.6 10.8 3.6 11.4 2.6 11.2Z";

function EarthAtmosphere() {
  return (
    <span className="nature-art nature-atmosphere nature-canopy">
      <Drawing className="nature-corner nature-contours" viewBox="0 0 130 100">
        <path d="M130 12C108 8 104 26 86 27S62 45 68 61 52 84 48 100M130 25c-15-3-21 12-34 14S76 53 80 67 68 89 64 100M130 39c-10-1-16 8-25 11S90 61 93 73 84 92 81 100M130 53c-7 0-11 5-17 8S103 70 106 79 101 94 98 100M130 68c-5 0-8 4-9 9s4 9 9 9" />
        <path
          className="nature-river"
          d="M130 1C99-2 94 14 76 16S46 38 53 56 36 80 29 100"
        />
      </Drawing>
      <Drawing className="nature-corner nature-fern" viewBox="0 0 70 80">
        <path d="M0 78C16 66 31 48 36 27 38 16 48 13 51 20S43 31 40 24M8 71Q7 60 1 56M16 63Q15 50 8 44M23 54Q23 41 17 34M29 44Q30 34 26 26M12 68q10 0 16 6M20 59q11-1 18 4M27 48q9-2 16 2M33 37q6-2 11 0" />
      </Drawing>
      <Scatter
        className="nature-samara"
        count={9}
        offset={13}
        viewBox="0 0 13 12"
      >
        <path d={samara} />
        <path className="nature-vein" d="M4 7.5Q7 4 10.5 2.5" />
      </Scatter>
      <Scatter
        className="nature-spore"
        count={11}
        offset={38}
        viewBox="0 0 4 4"
      >
        <circle cx="2" cy="2" r="1.1" />
      </Scatter>
    </span>
  );
}

/** Two crests that start and end in a trough, so repeats join. */
const swell = "M0 6.4c4 0 6-3.2 10-3.2s4 3.2 10 3.2 6-3.2 10-3.2 4 3.2 10 3.2";

function Leaves({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <path className="nature-stem nature-shoot" d="M0 4V-1" />
      <path
        className="nature-leaf nature-contour"
        d="M0 0Q-4.2.4-5-3.6-.8-4 0 0ZM0 0Q4.2.4 5-3.6.8-4 0 0Z"
      />
    </g>
  );
}

function Swell() {
  return (
    <>
      <path className="nature-swell" d={`${swell}V9H0Z`} />
      <path className="nature-crest" d={swell} />
      <path className="nature-ripple" d="M6 7.6h8M26 7.6h8" />
    </>
  );
}

function FishMotif() {
  return (
    <>
      <Swell />
      <g transform="translate(16 3.6) rotate(-10)">
        <path
          className="nature-fish nature-contour"
          d="M2.4 0C4.6-3 9.4-2.8 12 0 9.4 2.8 4.6 3 2.4 0L-1-2.4Q0 0-1 2.4Z"
        />
        <circle className="nature-ink" cx="9.2" cy="-.5" r=".7" />
      </g>
    </>
  );
}

function SproutMotif() {
  return (
    <>
      <Leaves x={20} y={4.6} />
      <Swell />
    </>
  );
}

function SeedlingMotif() {
  return (
    <>
      <path
        className="nature-soil"
        d="M8 9Q14 6.6 20 9ZM39 9Q46 6.4 53 9ZM71 9Q76 6.8 81 9Z"
      />
      <path
        className="nature-stem nature-shoot"
        d="M46 8Q46.4 4 45.6 2.4M76 8Q76 3 79.4 2.6 82 3 80.6 5"
      />
      <Leaves x={14} y={4.6} />
      <path
        className="nature-leaf nature-contour"
        d="M45.8 3.2Q42.6 3.4 41.4.6 45 .2 45.8 3.2ZM45.8 3.2Q49 3.2 50 0 46.4 0 45.8 3.2ZM46 6.4Q50 6.8 51.4 3.8 47.6 3.2 46 6.4Z"
      />
    </>
  );
}

function VineFrame() {
  return (
    <Frame kind="vine">
      <path
        className="nature-stem nature-frame-stem"
        d="M10 32.4C4.4 30.4 2.6 25 2.8 19S3.4 7.6 9 4 17 2.8 22 3"
      />
      <path
        className="nature-leaf nature-contour"
        d="M2.6 24Q6.4 24 6.8 19.6 2.6 19.8 2.6 24ZM2.8 14.6Q6.6 14.6 6.8 10.2 3 10.4 2.8 14.6ZM10.6 3.2Q11.6 7 15.8 6.2 15.2 2.2 10.6 3.2ZM20.4 2.6Q21.6 6.4 25.8 5.6 25 1.8 20.4 2.6ZM9.6 32.4Q11 28.8 15 29.8 14 33.6 9.6 32.4Z"
      />
      <g transform="translate(32 21.6) rotate(-8)">
        <path
          className="nature-beetle-legs"
          d="M-2.8-.8 2.8-.8M-2.6 1.6 2.6 1.6"
        />
        <circle className="nature-ink" cy="-2.6" r="1.4" />
        <path
          className="nature-beetle"
          d="M0-2.4C3.2-2.4 3.4 3.4 0 3.6-3.4 3.4-3.2-2.4 0-2.4Z"
        />
        <path className="nature-beetle-marks" d="M0-2.2v5.6" />
      </g>
    </Frame>
  );
}

function GlobeEmblem() {
  return (
    <Emblem tint="sky">
      <path className="nature-stem nature-emblem-stem" d="M14 8V4.6" />
      <path
        className="nature-leaf nature-contour"
        d="M14 5.6Q8.8 6.2 7.6 1.4 13.2.8 14 5.6ZM14 5.6Q19.2 6.2 20.4 1.4 14.8.8 14 5.6Z"
      />
      <circle className="nature-ocean nature-contour" cx="14" cy="16" r="9.6" />
      <path
        className="nature-land"
        d="M6.6 11.4Q9 7.6 13.4 7.2L15 9 12.6 11 13.2 13 10.6 14.4 9.2 13.2 7.4 14.8 5.6 14ZM16.6 11.4 20.4 9.6Q23 12.4 22.9 16.4L21 20.4 18.4 19.6 18 16.6 15.8 14.8ZM9 17 13 17.4 14 19.6 11.8 24.6Q8.4 23.6 6.6 20.6Z"
      />
      <path className="nature-glint" d="M7 13Q8 10.6 10 9.4" />
    </Emblem>
  );
}

const crown = [
  {
    d: "M108 18Q99 20 97 15 95 10 101 10 102 5 108 7 114 12 108 18Z",
    at: 0.55,
  },
  {
    d: "M112 18Q111 9 116 7 122 5 124 10 130 12 126 17 121 21 112 18Z",
    at: 0.59,
  },
  {
    d: "M101 12Q102 4 109 6 112 2 118 6 123 9 118 14 110 19 101 12Z",
    at: 0.63,
  },
] as const;

/** The seed stays put while the wing turns, so a key never thins to nothing. */
function SpinningKey({ size = 1 }: { size?: number }) {
  return (
    <g transform={`scale(${size})`}>
      <g className="nature-spinning-key">
        <path
          className="nature-key"
          transform="translate(-2.6 -9.8)"
          d={samara}
        />
      </g>
      <circle className="nature-key-seed" r="1.7" />
    </g>
  );
}

function MapleKeyGrows() {
  return (
    <Scene name="maple">
      <g className="nature-falling-key">
        <SpinningKey size={1.15} />
      </g>
      <g className="nature-stage">
        <g className="nature-sprout">
          <path className="nature-stem nature-shoot" d="M110 33V27" />
          <path
            className="nature-leaf"
            d="M110 28.4Q103 28.4 102 23.4 109 22.6 110 28.4ZM110 28.4Q117 28.4 118 23.4 111 22.6 110 28.4Z"
          />
        </g>
        <path
          className="nature-trunk"
          pathLength="1"
          d="M110 34Q109 25 111 15"
        />
        <path
          className="nature-branch"
          pathLength="1"
          d="M110 24Q106 20 103 15M110.3 22Q116 19 119 13"
        />
        {crown.map(({ d, at }) => (
          <path
            key={at}
            className="nature-leaf nature-crown"
            d={d}
            style={cue(at)}
          />
        ))}
        <path
          className="nature-vein nature-crown"
          d="M105 12l2 2 3-4M117 11l1 3 3-2M111 8v3"
          style={cue(0.66)}
        />
      </g>
      <path
        className="nature-soil nature-stage"
        d="M76 34Q94 31.4 104 32T120 31.8Q132 31.8 148 34Z"
      />
      {[0.7, 0.77].map((at) => (
        <g key={at} className="nature-leaving-key" style={cue(at)}>
          <SpinningKey size={0.8} />
        </g>
      ))}
    </Scene>
  );
}

/** Prints appear just behind the hatchling, at its pace across the sand. */
const flipperPrints = steps(12).map((index) => ({
  x: 14 + index * 8,
  at: 0.05 + index * 0.037,
}));

function HatchlingMeetsTide() {
  return (
    <Scene name="tide">
      <path
        className="nature-sand nature-stage"
        d="M0 32Q24 28.6 60 30.4T130 31 240 33V34H0Z"
      />
      <path
        className="nature-broken-shell nature-stage"
        d="M7 30.4q0-6 4.6-7l1.5 2 1.8-1.6Q18 26 17 30.4ZM19 30.8l3.4-2 1.8 2.2Z"
      />
      {flipperPrints.map(({ x, at }) => (
        <path
          key={x}
          className="nature-print"
          d={`M${x} 31l-2.2-1.4M${x + 1} 33l-2.2 1`}
          style={cue(at)}
        />
      ))}
      <g className="nature-tide">
        <path
          className="nature-water"
          d="M0 34C9 32 11 25 19 21 26 18 32 21 32 25 29 23 26 24 27 27 40 21 52 26 65 23S90 25 105 22 145 24 240 22V44H0Z"
        />
        <path
          className="nature-foam"
          d="M0 34C9 32 11 25 19 21 26 18 32 21 32 25 29 23 26 24 27 27M71 25q9-1 15 .5M104 28q9-2 16 0"
        />
      </g>
      <g className="nature-turtle">
        <g className="nature-turtle-rock">
          <path
            className="nature-turtle-skin"
            d="M-7-2-11.6.8-6 .6ZM8-5Q9-9 13.4-8.4 17.4-7.4 16.2-4.6 13.4-2.2 8-2.2Z"
          />
          <path
            className="nature-turtle-shell"
            d="M-9-1.8C-7.4-10.4 4-11.6 9.4-2.8Q3-.2-9-1.8Z"
          />
          <path
            className="nature-turtle-scutes"
            d="M-4-2.2-3-6.4 1-8.4 5-5.9 4-2.2M-3-6.4-6.4-4.8M1-8.4V-5.8L5-5.9M1-5.8-3-6.4"
          />
          <circle className="nature-ink" cx="13.4" cy="-6.4" r=".85" />
          <path
            className="nature-turtle-skin nature-flipper"
            d="M5-3Q9-1 7 3.5 2 2 2-2.5Z"
          />
        </g>
      </g>
      <g className="nature-tide">
        <path
          className="nature-water-front"
          d="M12 34Q20 27 30 28.6T50 28 72 28.6 96 27.6 122 28.6 240 28V44H12Z"
        />
        <path
          className="nature-foam"
          d="M20 29.4Q25 27.8 30 28.6T50 28M60 28.8Q66 29.4 72 28.6T84 27.6"
        />
      </g>
    </Scene>
  );
}

/* Cosmonautics Day: lift-off, orbit and the steppe landing. */

const sparkle = "M4 0Q4 4 8 4 4 4 4 8 4 4 0 4 4 4 4 0Z";
const star = "M0-4Q.8-.8 4 0 .8.8 0 4-.8.8-4 0-.8-.8 0-4Z";

function Beacon() {
  return (
    <>
      <path
        className="nature-antenna"
        d="M5 5 14 1M5 6 14 5M4 6.5 11 11M3.5 7 7 14"
      />
      <circle className="nature-metal" cx="4" cy="5" r="3.2" />
      <path className="nature-glint" d="M2.3 4.3Q2.8 3 4 2.9" />
    </>
  );
}

function CosmosAtmosphere() {
  return (
    <span className="nature-art nature-atmosphere nature-night">
      <Drawing className="nature-corner nature-chart" viewBox="0 0 120 90">
        <path d="M12 18 34 9 52 27 80 21 104 42M52 27 47 55 70 70" />
        <path
          className="nature-chart-stars"
          d="M12 18h.1M34 9h.1M52 27h.1M80 21h.1M104 42h.1M47 55h.1M70 70h.1"
        />
        <path
          className="nature-chart-grid"
          d="M0 62Q48 58 58 0M0 88Q82 80 96 0M0 36Q27 33 33 0"
        />
      </Drawing>
      <span className="nature-corner nature-planet">
        <Drawing viewBox="0 0 200 200">
          <circle className="nature-planet-body" cx="100" cy="100" r="38" />
          <path
            className="nature-planet-bands"
            d="M65 85q20 8 36 1t34 2M62 99q18 6 40 0t36 3M66 116q20 6 34 0"
          />
          <circle className="nature-orbit-line" cx="100" cy="100" r="62" />
          <circle className="nature-orbit-line" cx="100" cy="100" r="88" />
        </Drawing>
        <span className="nature-orbit nature-orbit-near">
          <Drawing viewBox="0 0 15 15">
            <Beacon />
          </Drawing>
        </span>
        <span className="nature-orbit nature-orbit-far">
          <Drawing viewBox="0 0 15 15">
            <circle className="nature-metal" cx="7.5" cy="7.5" r="2.5" />
          </Drawing>
        </span>
      </span>
      <Scatter className="nature-star" count={22} offset={5} viewBox="0 0 8 8">
        <path d={sparkle} />
      </Scatter>
    </span>
  );
}

/** Four wide bays with a red lamp over every other post. */
function GantryMotif() {
  return (
    <>
      <path className="nature-truss-panel" d="M-.3 3.2H48.3V8.4H-.3Z" />
      <path
        className="nature-truss"
        d="M0 8.2 6 3.4 12 8.2 18 3.4 24 8.2 30 3.4 36 8.2 42 3.4 48 8.2"
      />
      <path className="nature-truss nature-chord" d="M0 3.2H48M0 8.3H48" />
      <path className="nature-lamp-post" d="M18 3V1.4M42 3V1.4" />
      <path
        className="nature-lamp"
        d="M16.2 2.6Q16.2.2 18 .2T19.8 2.6ZM40.2 2.6Q40.2.2 42 .2T43.8 2.6Z"
      />
    </>
  );
}

function TrajectoryMotif() {
  return (
    <>
      <path
        className="nature-planet-solid nature-contour"
        d="M10 9Q11 1.4 20 1.4T30 9Z"
      />
      <path className="nature-planet-stripe" d="M13 5.4q4 1.6 7.4.2t6.8.2" />
      <path className="nature-ring" d="M5 8.4Q20 8 35 2.8" />
      <path
        className="nature-trajectory"
        d="M40 7.4Q56 2.4 73 3M91 4Q105 5.2 112 8.2"
      />
      <g transform="translate(76.4 .1) scale(.8)">
        <Beacon />
      </g>
      <path
        className="nature-star-fill"
        transform="translate(126 4.6) scale(.9)"
        d={star}
      />
    </>
  );
}

function PortholeFrame() {
  return (
    <Frame kind="porthole">
      <path className="nature-hatch" d="M3.6 13v10M32.4 13v10M13 32.4h10" />
      <path className="nature-porthole-glint" d="M5.2 9.8Q6.4 6.4 9.8 5.2" />
      <g transform="translate(26.2 4.4) scale(-1 1)">
        <path
          className="nature-antenna nature-frame-stem"
          d="M1 .2 8.6-1.6M1 .8 9 1.6"
        />
        <circle className="nature-metal nature-contour" r="2.2" />
      </g>
    </Frame>
  );
}

/** Hull and fins as one shape. */
const rocketOutline =
  "M-3 9.6V-2.6Q-3-7.6 0-10.4 3-7.6 3-2.6V9.6ZM-2.6 2-7 10H-2.2ZM2.6 2 7 10H2.2Z";

/** Nose up, 20 units long with its centre on the origin. */
function Rocket() {
  return (
    <>
      <path
        className="nature-hull-red nature-rocket-edge"
        d="M-2.6 2-7 10H-2.2ZM2.6 2 7 10H2.2Z"
      />
      <path
        className="nature-hull nature-rocket-edge"
        d="M-3 9.6V-2.6Q-3-7.6 0-10.4 3-7.6 3-2.6V9.6Z"
      />
      <path
        className="nature-hull-red"
        d="M-2.7-4.6Q-2-8.2 0-10.2 2-8.2 2.7-4.6Z"
      />
      <circle className="nature-window" cy="-1" r="1.5" />
      <path className="nature-hull-line" d="M-2.8 3.4H2.8" />
    </>
  );
}

function RocketEmblem() {
  return (
    <Emblem tint="star">
      <g transform="translate(15.4 12.3) rotate(42)">
        <path
          className="nature-fire"
          d="M-2.8 9.6Q-3 13 0 16.8 3 13 2.8 9.6Z"
        />
        <path
          className="nature-fire-core"
          d="M-1.4 9.6Q-1.4 12 0 14 1.4 12 1.4 9.6Z"
        />
        <path className="nature-rocket-keyline" d={rocketOutline} />
        <Rocket />
      </g>
      <path
        className="nature-star-fill"
        d="M6 3.4Q6.6 5.8 9 6.4 6.6 7 6 9.4 5.4 7 3 6.4 5.4 5.8 6 3.4ZM22 19.4Q22.4 21.2 24.2 21.6 22.4 22 22 23.8 21.6 22 19.8 21.6 21.6 21.2 22 19.4Z"
      />
    </Emblem>
  );
}

const exhaust = [
  { x: 60, r: 4.5, drift: 0 },
  { x: 54, r: 4, drift: -14 },
  { x: 66, r: 4, drift: 15 },
  { x: 51, r: 3.2, drift: -24 },
  { x: 69, r: 3.2, drift: 27 },
] as const;

function Liftoff() {
  return (
    <Scene name="liftoff">
      <path
        className="nature-truss nature-stage"
        d="M38 33.4h44M46 33.4v-1.6h28v1.6"
      />
      <path
        className="nature-contrail"
        pathLength="1"
        d="M60 20Q59 12 70 11.6 100 12.6 124 12.6T200 10"
      />
      <g className="nature-first-star">
        <path
          className="nature-star-fill"
          transform="translate(208 12) scale(1.3)"
          d={star}
        />
        <circle className="nature-orbit-line" cx="208" cy="12" r="8.4" />
      </g>
      <g className="nature-rocket">
        <g className="nature-flame">
          <path
            className="nature-fire"
            d="M-3 9.4Q-3.2 13 0 17.6 3.2 13 3 9.4Z"
          />
          <path
            className="nature-fire-core"
            d="M-1.5 9.4Q-1.5 12 0 14.4 1.5 12 1.5 9.4Z"
          />
        </g>
        <Rocket />
      </g>
      <path
        className="nature-truss nature-arm nature-arm-left"
        d="M48 31.8V14M52 31.8V14M48 14h4l3 2M48 31.8l4-4.4-4-4.4 4-4.4-4-4.6"
      />
      <path
        className="nature-truss nature-arm nature-arm-right"
        d="M72 31.8V14M68 31.8V14M72 14h-4l-3 2M72 31.8l-4-4.4 4-4.4-4-4.4 4-4.6"
      />
      {exhaust.map(({ x, r, drift }) => (
        <g key={x} transform={`translate(${x} 30.6) scale(${r / 4.4})`}>
          <path
            className="nature-exhaust"
            d="M-5 3C-7.5 2-6.5-1.5-4-1.5-4.5-4.5 0-5.5 1-3 4-4.5 6.5-1.5 5 0 7 1.5 5.5 3.5 3.5 3Z"
            style={
              { "--nature-drift": `${(drift * 4.4) / r}px` } as ArtVariables
            }
          />
        </g>
      ))}
    </Scene>
  );
}

function CapsuleReturns() {
  return (
    <Scene name="landing">
      <path
        className="nature-steppe nature-stage"
        d="M62 33.4Q100 32.4 120 32.8T184 33.4M76 32.8l-1-3.4M78.4 32.8l1-4.4M164 33l1-3.4M167 33l2-2.8M170 33l-1-3.4"
      />
      <g className="nature-descent">
        <g className="nature-sway">
          <g className="nature-canopy-fold">
            <path
              className="nature-shroud"
              d="M-14.4-15-4.4-9.6M-7.4-14.6-2.6-9.8M7.4-14.6 2.6-9.8M14.4-15 4.4-9.6"
            />
            <path
              className="nature-chute"
              d="M-15-15Q-13.6-23 0-23T15-15Q11-17 7.5-14.5 3.6-16.6 0-14.8-3.6-16.6-7.5-14.5-11-17-15-15Z"
            />
            <path
              className="nature-chute-stripe"
              d="M-7.5-14.5Q-7.4-21 0-23 7.4-21 7.5-14.5 3.6-16.6 0-14.8-3.6-16.6-7.5-14.5Z"
            />
          </g>
          <g className="nature-pilot">
            <g className="nature-wave">
              <path className="nature-suit-limb" d="M2-10.5 6.6-15.6" />
            </g>
            <path
              className="nature-suit"
              d="M-3.8-5.5Q-4.2-12.5 0-12.5T3.8-5.5Z"
            />
            <circle className="nature-hull" cy="-15.8" r="3.8" />
            <path
              className="nature-window"
              d="M-2.5-16.3Q0-18.6 2.6-16.3 2.4-13.5 0-13.5T-2.5-16.3Z"
            />
          </g>
          <path
            className="nature-capsule"
            d="M-5.6-9Q0-11 5.6-9 7.8-.4 0 0-7.8-.4-5.6-9Z"
          />
          <path
            className="nature-capsule-mark"
            d="M-6-6q6 2 12 0M-5.6-2.6q5.6 1.5 11.2 0"
          />
          <g className="nature-hatch-lid">
            <path className="nature-hatch-plate" d="M-4.2-9.3q4.2-3 8.4 0Z" />
          </g>
        </g>
      </g>
      <path
        className="nature-dust"
        d="M112 33q-6-5-9-1M128 33q6-5 9-1M108 29l-3.4-2.4M132 29l3.4-2.4"
      />
    </Scene>
  );
}

const easter: SeasonalVisuals = {
  Atmosphere: EasterAtmosphere,
  ornaments: {
    composer: run("composer", 104, EggHuntMotif),
    "sidebar-rim": run("sidebar", 72, BasketMotif),
    "chat-rim": run("chat", 72, BasketMotif),
    avatar: WillowFrame,
    "toast-rim": run("toast", 24, WickerMotif),
    "toast-emblem": BasketEmblem,
  },
  scenes: [
    {
      id: "hare-hides-egg",
      durationMs: sceneDurations.hare,
      Art: HareHidesEgg,
    },
    {
      id: "chick-hatches",
      durationMs: sceneDurations.chick,
      Art: ChickHatches,
    },
  ],
};

const earthDay: SeasonalVisuals = {
  Atmosphere: EarthAtmosphere,
  ornaments: {
    composer: run("composer", 92, SeedlingMotif),
    "sidebar-rim": run("sidebar", 40, FishMotif, SproutMotif),
    "chat-rim": run("chat", 40, FishMotif, SproutMotif),
    avatar: VineFrame,
    "toast-rim": run("toast", 40, SproutMotif),
    "toast-emblem": GlobeEmblem,
  },
  scenes: [
    {
      id: "maple-key-grows",
      durationMs: sceneDurations.maple,
      Art: MapleKeyGrows,
    },
    {
      id: "hatchling-meets-tide",
      durationMs: sceneDurations.tide,
      Art: HatchlingMeetsTide,
    },
  ],
};

const cosmonauticsDay: SeasonalVisuals = {
  Atmosphere: CosmosAtmosphere,
  ornaments: {
    composer: run("composer", 140, TrajectoryMotif),
    "sidebar-rim": run("sidebar", 48, GantryMotif),
    "chat-rim": run("chat", 48, GantryMotif),
    avatar: PortholeFrame,
    "toast-rim": run("toast", 48, GantryMotif),
    "toast-emblem": RocketEmblem,
  },
  scenes: [
    { id: "liftoff", durationMs: sceneDurations.liftoff, Art: Liftoff },
    {
      id: "capsule-returns",
      durationMs: sceneDurations.landing,
      Art: CapsuleReturns,
    },
  ],
};

export const nature: Readonly<Record<NatureEventId, SeasonalVisualTheme>> = {
  easter: () => easter,
  "earth-day": () => earthDay,
  "cosmonautics-day": () => cosmonauticsDay,
};
