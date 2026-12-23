import type { CSSProperties, ReactNode, SVGProps } from "react";
import type { SeasonalEventId } from "../../calendar";
import type { SeasonalVisuals, SeasonalVisualTheme } from "../theme";
import "./nature.css";

type NatureEventId = Extract<
  SeasonalEventId,
  "easter" | "earth-day" | "cosmonautics-day"
>;

function Drawing(props: SVGProps<SVGSVGElement>) {
  return <svg aria-hidden="true" focusable="false" {...props} />;
}

function delay(seconds: number): CSSProperties {
  return { animationDelay: `${seconds}s` };
}

/** Scatter copies of one drawing; coprime steps keep neighbours apart. */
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
  return Array.from({ length: count }, (_, index) => {
    const left = (index * 61 + offset) % 100;
    const size = 0.7 + ((index * 5) % 7) / 10;
    return (
      <Drawing
        key={left}
        className={className}
        viewBox={viewBox}
        style={{
          left: `${left}%`,
          top: `${(index * 37 + offset * 3) % 100}%`,
          scale: size,
          animationDelay: `-${index * 3.7}s`,
          animationDuration: `${17 + ((index * 5) % 11)}s`,
        }}
      >
        {children}
      </Drawing>
    );
  });
}

function Scene({
  className,
  children,
}: {
  className: string;
  children: ReactNode;
}) {
  return (
    <Drawing
      className={`nature-art nature-scene ${className}`}
      viewBox="0 0 180 34"
      preserveAspectRatio="xMinYMax meet"
    >
      {children}
    </Drawing>
  );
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
          d="m-4-.6 1.6-1.6L-.8-.6.8-2.2 2.4-.6 4-2M-3.6 2.6h7.2"
        />
      )}
      {pattern === "bands" && (
        <path
          className="nature-egg-paint"
          d="M-3.4-2.2q3.4 1.6 6.8 0M-4.2 1.4q4.2 1.8 8.4 0M-2 0h.1M0 .4h.1M2 0h.1"
        />
      )}
      {pattern === "petals" && (
        <path
          className="nature-egg-paint"
          d="M0-2.8v5.2M-2.3-1.5l4.6 2.6m0-2.6-4.6 2.6M-1.4 3.8h2.8"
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
        <g transform="translate(75 43) rotate(18) scale(1.1)">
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

function EggHuntTrim() {
  return (
    <span className="nature-art nature-trim nature-trim-grass">
      <Drawing viewBox="0 0 44 7">
        <path
          className="nature-blades"
          d="M2 7Q3 4 1 2M6 7Q6 3 9 1.5M10 7Q11 5 10 3M29 7Q28 4 31 2M33 7q1-3 0-5M38 7q0-2 3-3.5"
        />
        <g transform="translate(17 4) rotate(-22) scale(.66)">
          <PaintedEgg pattern="bands" />
        </g>
        <path
          className="nature-blades"
          d="M13 7q0-2 2-3M20 7q0-2 2.5-3.4M24 7V5"
        />
      </Drawing>
      <Drawing viewBox="0 0 64 7">
        <path
          className="nature-blades"
          d="M1 7Q2 5 0 4M5 7Q4 3 7 1M9 7q1-2 0-4M27 7q-1-3 2-5M31 7q1-2 0-3M49 7q-1-3 2-5.5M53 7q1-3 0-4M58 7q0-2 3-3"
        />
        <g transform="translate(17 3.9) rotate(16) scale(.66)">
          <PaintedEgg pattern="petals" />
        </g>
        <g transform="translate(40 4.2) rotate(-70) scale(.62)">
          <PaintedEgg pattern="zigzag" />
        </g>
        <path
          className="nature-blades"
          d="M13 7q0-2-1-3M20 7q0-2 2-3M36 7q0-1-1-2M44 7q0-2 1-3"
        />
      </Drawing>
    </span>
  );
}

const wickerOver = Array.from(
  { length: 22 },
  (_, i) => `M${i * 12} 5.6q3-5 6-2.6t6-1.2`,
).join("");
const wickerUnder = Array.from(
  { length: 22 },
  (_, i) => `M${i * 12} 1.8q3 5 6 2.4M${i * 12 + 8} 4.8l4 .8`,
).join("");

function WickerLedge() {
  return (
    <span className="nature-art nature-trim nature-trim-fade">
      <Drawing viewBox="0 0 264 7">
        <path className="nature-wicker-under" d={wickerUnder} />
        <path className="nature-wicker" d={wickerOver} />
      </Drawing>
    </span>
  );
}

function WillowFrame() {
  return (
    <span className="nature-art nature-frame nature-frame-willow">
      <Drawing viewBox="0 0 36 36">
        <path
          className="nature-twig"
          d="M2 25C.8 16 2 6 10 2.4 16 .4 21 1.4 26 1.8M34 11c1 9 0 17-7 21.6-5 2-10 1.4-16 1.2M1.4 20C3 11 6 5 14 1.2M34.6 16c-1.6 9-5 15-13 18.8"
        />
        <path
          className="nature-catkin"
          d="M3 14Q.2 11 2 8.4 5 10.6 3 14ZM8.5 4.5Q7 .8 10.3.5 12 3.3 8.5 4.5ZM20 1.7Q22.5-.7 25.3 1 23.2 4 20 1.7ZM33 22q2.8 3 1 5.6Q31 25.4 33 22ZM27.5 31.5q1.5 3.7-1.8 4-1.7-2.8 1.8-4ZM16 34.3q-2.5 2.4-5.3.7 2.1-3 5.3-.7Z"
        />
        <path
          className="nature-ribbon"
          d="M4.5 31.5Q0 27.5.5 32T4.5 31.5Q9 27.5 8.5 32T4.5 31.5l-2 4m2-4 2.5 4"
        />
      </Drawing>
    </span>
  );
}

function EasterToast() {
  return (
    <span className="nature-art nature-trim nature-trim-toast">
      <Drawing viewBox="0 0 34 7">
        <path
          className="nature-wicker"
          d="M7 3.2Q17 8 27 3.2M9 5l2 1.6m1-1 2 1.2m2-1 2 1.2m2-1.8 2 .8m1-2 2 .6"
        />
        <g transform="translate(13 3) rotate(-18) scale(.52)">
          <PaintedEgg pattern="zigzag" />
        </g>
        <g transform="translate(20 3) rotate(20) scale(.52)">
          <PaintedEgg pattern="petals" />
        </g>
      </Drawing>
    </span>
  );
}

function HareHidesEgg() {
  return (
    <Scene className="nature-scene-hare">
      <g transform="translate(0 2)">
        <path
          className="nature-blades nature-stage"
          d="M100 32q0-6-4-9M104 32q1-9-1-14M121 32q-1-8 4-12M125 32q0-4 5-7"
        />
        <g className="nature-rolling-egg">
          <g className="nature-rolling-turn">
            <PaintedEgg pattern="zigzag" />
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
            d="M101 32Q101 23 97 20 104 23 105 27 106 20 104 15 110 20 110 26 111 19 116 15 114 21 115 26 118 21 124 20 119 25 119 32Z"
          />
        </g>
      </g>
    </Scene>
  );
}

const crack = "L-5-10.5-2.5-7.5 0-10.5 2.5-7.5 5-10.5 7.5-8";

function ChickHatches() {
  return (
    <Scene className="nature-scene-chick">
      <g className="nature-stage">
        <path
          className="nature-wicker"
          d="M34 29q26 6 53 0M37 31.5q23 4 47 0M36 27l5 5m4-3 5 4m3-3 5 3m4-3 5 3m4-4 5 3M85 27l-5 5m-4-3-5 4m-4-3-5 3m-4-3-5 3m-5-3-4 2"
        />
        <g transform="translate(43 25) rotate(-16) scale(1.15)">
          <PaintedEgg pattern="bands" />
        </g>
        <g transform="translate(78 25)">
          <g className="nature-egg-answer">
            <g transform="rotate(14) scale(1.15)">
              <PaintedEgg pattern="petals" />
            </g>
          </g>
        </g>
      </g>
      <g className="nature-stage" transform="translate(60 31)">
        <g className="nature-hatching">
          <g className="nature-chick">
            <path
              className="nature-chick-body"
              d="M-5.5-7Q-9-10-7.5-13-5-12-4-9M5.5-7Q9-10 7.5-13 5-12 4-9"
            />
            <circle className="nature-chick-body" cx="0" cy="-13" r="6.2" />
            <path className="nature-beak" d="M-1.5-12.4 0-13.4l1.5 1L0-10.8Z" />
            <g className="nature-chick-eyes">
              <circle className="nature-ink" cx="-2.9" cy="-13.7" r=".85" />
              <circle className="nature-ink" cx="2.9" cy="-13.7" r=".85" />
            </g>
          </g>
          <path
            className="nature-shell"
            d={`M-7.5-8${crack}C7.8-3 4.5 0 0 0S-7.8-3-7.5-8Z`}
          />
          <path className="nature-egg-paint" d="M-6.7-4.5q6.7 3 13.4 0" />
          <g className="nature-shell-cap">
            <path
              className="nature-shell"
              d={`M-7.5-8${crack}C7-14.5 4-20 0-20S-7-14.5-7.5-8Z`}
            />
            <path
              className="nature-egg-paint"
              d="M-5.8-14q5.8 3 11.6 0M-2-17h.1M2-17h.1"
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

function RootsTrim() {
  return (
    <span className="nature-art nature-trim nature-trim-soil">
      <Drawing viewBox="0 0 40 7">
        <path
          className="nature-root"
          d="M9 4.5q-1 1.5-4 2M9 4.5l1 2.5M9 4.5q3 1 5 2M29 4.5l-2 2.5M29 4.5q3 .5 4 2"
        />
        <path className="nature-stem" d="M9 4.5V2M29 4.5Q29 1 32 1t1 2-1.5 0" />
        <path
          className="nature-leaf"
          d="M9 2.5Q6 3 5 .8 8 .2 9 2.5ZM9 2.5Q12 2.8 13 .3 10 0 9 2.5Z"
        />
      </Drawing>
      <Drawing viewBox="0 0 62 7">
        <path
          className="nature-root"
          d="M10 4.5 7 7M10 4.5l3 2M31 4.5q-3 .5-5 2.5M31 4.5v2.5M31 4.5q4 .5 6 2.5M52 4.5l-3 2M52 4.5l2 2.5"
        />
        <path className="nature-stem" d="M10 4.5V2.6M31 4.5 30 .8M52 4.5V2" />
        <path
          className="nature-leaf"
          d="M10 2.7Q7 3.5 7 1.7T10 2.7Q8.5 0 10 0T10 2.7Q13 0 13 1.7T10 2.7ZM30 1.5 27 .3l1 1.6 2 .8ZM30.5 2.6l3-1.8-.6 1.9-2.2.9ZM52 2.5Q48.5 3 47.5.7 51 0 52 2.5ZM52 2.5Q55.5 3 56.5.7 53 0 52 2.5Z"
        />
      </Drawing>
    </span>
  );
}

const riverLines = [1.3, 3.5, 5.7]
  .map(
    (y, line) =>
      `M${line * 9} ${y}${Array.from({ length: 11 }, () => "q6-2.2 12 0t12 0").join("")}`,
  )
  .join("");

function RiverLedge() {
  return (
    <span className="nature-art nature-trim nature-trim-fade">
      <Drawing viewBox="0 0 264 7">
        <path className="nature-river-lines" d={riverLines} />
        <path
          className="nature-fish"
          d="M31 3.6q5-3.3 10 0l3-2v4l-3-2q-5 3.3-10 0ZM60 4.2q3.5-2.4 7 0l2-1.4v2.8l-2-1.4q-3.5 2.4-7 0Z"
        />
      </Drawing>
    </span>
  );
}

function VineFrame() {
  return (
    <span className="nature-art nature-frame nature-frame-vine">
      <Drawing viewBox="0 0 36 36">
        <path
          className="nature-stem"
          d="M7 35C-1 35 2 27 1.5 21S2.5 11 1.5 7 5 1 10 1.5 19 .5 24 1.5 30-.5 32 2.5 28 6 28.5 3"
        />
        <path
          className="nature-leaf"
          d="M1.5 27Q6 27 6.5 22.5 2 22.5 1.5 27ZM1.5 17Q6 17 6 12.5 1.8 13 1.5 17ZM5 2.5Q6 7.5 10.5 6.5 10 2 5 2.5ZM16 1Q17.5 5.5 21.5 4.5 20.5.7 16 1ZM7 35q1-4.5 5-4.3Q12 35 7 35Z"
        />
        <path
          className="nature-vein"
          d="M2 26.5l3-3M2 16.5l3-3M6 3l3 2.6M17 1.5l3 2M8 34.5l3-3"
        />
        <g transform="translate(33 31) rotate(-28)">
          <path
            className="nature-beetle"
            d="M0-2.6C3-2.6 3 2.4 0 2.4S-3-2.6 0-2.6Z"
          />
          <path
            className="nature-beetle-marks"
            d="M0-2.5v4.8M-1.2-.6h.1M1.1-.6h.1M-1 1.2h.1M.9 1.2H1"
          />
        </g>
      </Drawing>
    </span>
  );
}

function EarthToast() {
  return (
    <span className="nature-art nature-trim nature-trim-toast">
      <Drawing viewBox="0 0 34 7">
        <path className="nature-stem" d="M1 5.5Q7 3 12 5M22 5q5-2 11 .5" />
        <path
          className="nature-leaf"
          d="M6 4.2Q3 4 2.5 1.5 6 1.3 6 4.2ZM28 4.2Q31 4 31.5 1.5 28 1.3 28 4.2Z"
        />
        <circle className="nature-ocean" cx="17" cy="3.5" r="3.2" />
        <path
          className="nature-leaf"
          d="M15 .9Q17 .2 18 1.2L16.5 2.5 17 3.6 15.5 4.2 14.2 2.7ZM18.5 3l1.5.2Q20 5 18.5 6L17.8 4.5Z"
        />
      </Drawing>
    </span>
  );
}

const crown = [
  { d: "M68 15Q59 17 57 12 55 7 61 7 62 2 68 4 74 9 68 15Z", at: 3.7 },
  { d: "M72 15Q71 6 76 4 82 2 84 7 90 9 86 14 81 18 72 15Z", at: 4 },
  { d: "M61 9Q62 1 69 3 72-1 78 3 83 6 78 11 70 16 61 9Z", at: 4.3 },
] as const;

function MapleKeyGrows() {
  return (
    <Scene className="nature-scene-maple">
      <path
        className="nature-soil nature-stage"
        d="M42 32Q55 30 63 30.5T77 30.3Q89 30 103 32Z"
      />
      <g className="nature-falling-key">
        <g className="nature-spinning-key">
          <path
            className="nature-key"
            transform="translate(-3 -9)"
            d={samara}
          />
        </g>
      </g>
      <g className="nature-tree">
        <g className="nature-sprout">
          <path className="nature-stem" d="M70 31V25" />
          <path
            className="nature-leaf"
            d="M70 26Q64 26 63 21.5 69 21 70 26ZM70 26Q76 26 77 21.5 71 21 70 26Z"
          />
        </g>
        <path className="nature-trunk" pathLength="1" d="M70 31Q69 22 71 12" />
        <path
          className="nature-branch"
          pathLength="1"
          d="M70 21Q66 17 63 12M70.3 19Q76 16 79 10"
        />
        {crown.map(({ d, at }) => (
          <path
            key={at}
            className="nature-leaf nature-crown"
            d={d}
            style={delay(at)}
          />
        ))}
        <path
          className="nature-vein nature-crown"
          d="M65 9l2 2 3-4M77 8l1 3 3-2M71 5v3"
          style={delay(4.5)}
        />
      </g>
      {[0, 1].map((index) => (
        <g
          key={index}
          className="nature-leaving-key"
          style={delay(5.4 + index * 0.6)}
        >
          <g className="nature-spinning-key">
            <path
              className="nature-key"
              transform="translate(-3 -9) scale(.7)"
              d={samara}
            />
          </g>
        </g>
      ))}
    </Scene>
  );
}

const flipperPrints = Array.from({ length: 10 }, (_, index) => ({
  x: 13 + index * 8,
  at: 0.45 + index * 0.33,
}));

function HatchlingMeetsTide() {
  return (
    <Scene className="nature-scene-tide">
      <path
        className="nature-sand nature-stage"
        d="M0 32Q24 28 52 30T104 30.5 180 33V34H0Z"
      />
      <path
        className="nature-broken-shell nature-stage"
        d="M7 29q0-5 4-6l1.5 2 1.5-1.5Q17 25 16 29ZM17 29.5l3-1.6 1.5 1.8Z"
      />
      {flipperPrints.map(({ x, at }) => (
        <path
          key={x}
          className="nature-print"
          d={`M${x} 29.5l-2-1.5M${x + 1} 31.5l-2 1.3`}
          style={delay(at)}
        />
      ))}
      <g className="nature-turtle">
        <g className="nature-turtle-rock">
          <path
            className="nature-turtle-skin"
            d="M-7-2-11 .5-6 0ZM8-5Q9-8.5 13-8 16.5-7 15.5-4.5 13-2.5 8-2.5Z"
          />
          <path
            className="nature-turtle-shell"
            d="M-9-2C-7-9 3-11 9-3Q3-.5-9-2Z"
          />
          <path
            className="nature-turtle-scutes"
            d="M-4-2-3-6 1-8 5-5.5 4-2M-3-6-6.5-4.5M1-8V-5.5L5-5.5M1-5.5-3-6"
          />
          <circle className="nature-ink" cx="13" cy="-6.2" r=".7" />
          <path
            className="nature-turtle-skin nature-flipper"
            d="M5-3Q9-1 7 3.5 2 2 2-2.5Z"
          />
        </g>
      </g>
      <g className="nature-tide">
        <path
          className="nature-water"
          d="M0 33C9 31 11 24 19 20 26 17 32 20 32 24 29 22 26 23 27 26 40 20 52 25 65 22S90 24 105 21 145 23 200 21V36H0Z"
        />
        <path
          className="nature-foam"
          d="M0 33C9 31 11 24 19 20 26 17 32 20 32 24 29 22 26 23 27 26M36 25q10-3 18-.5M71 24q9-1 15 .5M44 29q8-2 15 0M12 30l2-2M17 30.5l1.5-1.5"
        />
      </g>
    </Scene>
  );
}

/* Cosmonautics Day: lift-off, orbit and the steppe landing. */

const sparkle = "M4 0Q4 4 8 4 4 4 4 8 4 4 0 4 4 4 4 0Z";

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
      <span className="nature-planet">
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

function TrajectoryTrim() {
  return (
    <span className="nature-art nature-trim nature-trim-orbit">
      <Drawing viewBox="0 0 74 7">
        <path
          className="nature-trajectory"
          d="M0 6.5C22 6.5 32 1 50 1.5S68 4 74 6.5"
        />
        <path
          className="nature-star-fill"
          transform="translate(16 0) scale(.42)"
          d={sparkle}
        />
        <path
          className="nature-star-fill"
          transform="translate(60 3.5) scale(.36)"
          d={sparkle}
        />
        <g transform="translate(37 .3) scale(.42)">
          <Beacon />
        </g>
      </Drawing>
      <Drawing viewBox="0 0 40 7">
        <path
          className="nature-planet-body nature-solid"
          d="M8 7Q9 1 17 1T26 7Z"
        />
        <path className="nature-planet-bands" d="M11 4q4 1.5 7 .3t6 .5" />
        <path className="nature-ring" d="M4 6.5Q17 7 31 1.5" />
        <circle className="nature-metal" cx="35" cy="2" r="1.2" />
      </Drawing>
    </span>
  );
}

const trussBays = Array.from(
  { length: 22 },
  (_, i) => `M${i * 12} 1v5l6-5 6 5M${i * 12 + 6} 1v5`,
).join("");

function GantryLedge() {
  return (
    <span className="nature-art nature-trim nature-trim-fade">
      <Drawing viewBox="0 0 264 7">
        <path className="nature-truss-web" d={trussBays} />
        <path className="nature-truss" d="M0 1h264M0 6h264" />
        <path className="nature-lamp" d="M30 1h.1M102 1h.1M174 1h.1" />
      </Drawing>
    </span>
  );
}

function PortholeFrame() {
  return (
    <span className="nature-art nature-frame nature-frame-porthole">
      <Drawing viewBox="0 0 36 36">
        <rect
          className="nature-truss"
          x="2.2"
          y="2.2"
          width="31.6"
          height="31.6"
          rx="6"
        />
        <path
          className="nature-hatch"
          d="M12 .7h12M12 35.3h12M.7 12v12M35.3 12v12"
        />
        <path className="nature-glint" d="M4.3 13Q4.3 5 12 4.3M4.2 16.5v.1" />
        <g transform="translate(26 1) scale(.62)">
          <Beacon />
        </g>
      </Drawing>
    </span>
  );
}

function CosmosToast() {
  return (
    <span className="nature-art nature-trim nature-trim-toast">
      <Drawing viewBox="0 0 44 7">
        <path className="nature-trajectory" d="M0 6.5Q12 1.5 23 3.5" />
        <g transform="translate(24 3.5) rotate(90) scale(.33)">
          <path className="nature-hull" d="M-3 8V-4Q-3-10 0-13 3-10 3-4V8Z" />
          <path
            className="nature-hull-red"
            d="M-3 1-7 9h4ZM3 1l4 8H3ZM-2.7-7Q-2-11 0-13 2-11 2.7-7Z"
          />
        </g>
        <path
          className="nature-star-fill"
          transform="translate(34 1) scale(.5)"
          d={sparkle}
        />
      </Drawing>
    </span>
  );
}

const exhaust = [
  { x: 60, r: 4.5, drift: 0 },
  { x: 54, r: 4, drift: -17 },
  { x: 66, r: 4, drift: 18 },
  { x: 51, r: 3.2, drift: -30 },
  { x: 69, r: 3.2, drift: 32 },
] as const;

function Liftoff() {
  return (
    <Scene className="nature-scene-liftoff">
      <path className="nature-truss nature-stage" d="M38 32h44M46 32v-2h28v2" />
      <g className="nature-first-star">
        <path
          className="nature-star-fill"
          transform="translate(113 5)"
          d={sparkle}
        />
        <circle className="nature-orbit-line" cx="117" cy="9" r="7" />
      </g>
      <g className="nature-rocket">
        <g className="nature-flame">
          <path
            className="nature-fire"
            d="M56.5 29Q56 34 60 40 64 34 63.5 29Z"
          />
          <path
            className="nature-fire-core"
            d="M58.5 29Q58.5 32 60 35 61.5 32 61.5 29Z"
          />
        </g>
        <path
          className="nature-hull"
          d="M57 29V13Q57 7 60 3.5 63 7 63 13V29Z"
        />
        <path
          className="nature-hull-red"
          d="M57.3 10.5Q58 6 60 3.5 62 6 62.7 10.5ZM56.8 17 52.5 29h4.3ZM63.2 17l4.3 12h-4.3Z"
        />
        <circle className="nature-window" cx="60" cy="14" r="1.3" />
        <path className="nature-hull-line" d="M57 19h6M60 21v8" />
      </g>
      <path
        className="nature-truss nature-arm nature-arm-left"
        d="M48 30V13M52 30V13M48 13h4l4 2M48 30l4-4-4-4 4-4-4-5"
      />
      <path
        className="nature-truss nature-arm nature-arm-right"
        d="M72 30V13M68 30V13M72 13h-4l-4 2M72 30l-4-4 4-4-4-4 4-5"
      />
      {exhaust.map(({ x, r, drift }) => (
        <g key={x} transform={`translate(${x} 29.5) scale(${r / 4})`}>
          <path
            className="nature-exhaust"
            d="M-5 3C-7.5 2-6.5-1.5-4-1.5-4.5-4.5 0-5.5 1-3 4-4.5 6.5-1.5 5 0 7 1.5 5.5 3.5 3.5 3Z"
            style={
              { "--nature-drift": `${(drift * 4) / r}px` } as CSSProperties
            }
          />
        </g>
      ))}
    </Scene>
  );
}

function CapsuleReturns() {
  return (
    <Scene className="nature-scene-landing">
      <path
        className="nature-steppe nature-stage"
        d="M36 32Q62 30.5 82 31T146 32M48 31l-1-3M50 31l1-4M125 31.5l1-3M128 31.5l2-2.5M131 31.5l-1-3"
      />
      <g className="nature-descent">
        <g className="nature-sway">
          <g className="nature-canopy-fold">
            <path
              className="nature-antenna"
              d="M72 12 85 22M81 13l5 9M99 13l-5 9M108 12 95 22"
            />
            <path
              className="nature-chute"
              d="M72 12Q73 1 90 1T108 12Q104 10 99 13 95 10 90 12.5 85 10 81 13 76 10 72 12Z"
            />
            <path
              className="nature-chute-stripe"
              d="M81 13Q80 4 90 1 100 4 99 13 95 10 90 12.5 85 10 81 13Z"
            />
          </g>
          <g className="nature-pilot">
            <g className="nature-wave">
              <path className="nature-suit-limb" d="M92 21 96.5 16" />
            </g>
            <path className="nature-suit" d="M86.5 26Q86 19 90 19T93.5 26Z" />
            <circle className="nature-hull" cx="90" cy="15.5" r="3.7" />
            <path
              className="nature-window"
              d="M87.6 15Q90 12.8 92.5 15 92.3 17.7 90 17.7T87.6 15Z"
            />
          </g>
          <path
            className="nature-capsule"
            d="M84.5 22.5Q90 20.5 95.5 22.5 97.5 31 90 31.5 82.5 31 84.5 22.5Z"
          />
          <path
            className="nature-capsule-mark"
            d="M84 25.5q6 2 12 0M84.5 29q5.5 1.5 11 0"
          />
          <g className="nature-hatch-lid">
            <path className="nature-hull" d="M86 22.3q4-3 8 0Z" />
          </g>
        </g>
      </g>
      <path
        className="nature-dust"
        d="M82 31q-5-4-8-1M98 31q5-4 8-1M79 28l-3-2M101 28l3-2"
      />
    </Scene>
  );
}

const easter: SeasonalVisuals = {
  Atmosphere: EasterAtmosphere,
  ornaments: {
    composer: EggHuntTrim,
    ledge: WickerLedge,
    avatar: WillowFrame,
    toast: EasterToast,
  },
  scenes: [
    { id: "hare-hides-egg", durationMs: 7600, Art: HareHidesEgg },
    { id: "chick-hatches", durationMs: 7200, Art: ChickHatches },
  ],
};

const earthDay: SeasonalVisuals = {
  Atmosphere: EarthAtmosphere,
  ornaments: {
    composer: RootsTrim,
    ledge: RiverLedge,
    avatar: VineFrame,
    toast: EarthToast,
  },
  scenes: [
    { id: "maple-key-grows", durationMs: 8200, Art: MapleKeyGrows },
    { id: "hatchling-meets-tide", durationMs: 7800, Art: HatchlingMeetsTide },
  ],
};

const cosmonauticsDay: SeasonalVisuals = {
  Atmosphere: CosmosAtmosphere,
  ornaments: {
    composer: TrajectoryTrim,
    ledge: GantryLedge,
    avatar: PortholeFrame,
    toast: CosmosToast,
  },
  scenes: [
    { id: "liftoff", durationMs: 6600, Art: Liftoff },
    { id: "capsule-returns", durationMs: 8200, Art: CapsuleReturns },
  ],
};

export const nature: Readonly<Record<NatureEventId, SeasonalVisualTheme>> = {
  easter: () => easter,
  "earth-day": () => earthDay,
  "cosmonautics-day": () => cosmonauticsDay,
};
