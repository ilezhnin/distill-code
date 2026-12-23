import type { CSSProperties, ReactNode } from "react";
import type { SeasonalEventId } from "../../calendar";
import type {
  SeasonalScene,
  SeasonalVisualTheme,
  SeasonalVisuals,
} from "../theme";
import "./play.css";

type PlayEventId = Extract<
  SeasonalEventId,
  "april-fools" | "talk-like-a-pirate-day" | "friday-the-13th"
>;
type Palette = "fools" | "pirate" | "friday";
type Layer = "atmosphere" | "trim" | "frame" | "scene";

function Art({
  palette,
  layer,
  className = "",
  style,
  children,
}: {
  palette: Palette;
  layer: Layer;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <span
      aria-hidden="true"
      className={`play-art play-${palette} play-${layer} ${className}`}
      style={style}
    >
      {children}
    </span>
  );
}

/** CSS keyframes read the same duration that the runtime uses to end the scene. */
function scene(
  palette: Palette,
  id: string,
  durationMs: number,
  children: ReactNode,
): SeasonalScene {
  const style = { "--play-duration": `${durationMs}ms` } as CSSProperties;
  return {
    id,
    durationMs,
    Art: () => (
      <Art palette={palette} layer="scene" style={style}>
        {children}
      </Art>
    ),
  };
}

function drift(
  left: number,
  top: number,
  seconds: number,
  width: number,
): CSSProperties {
  return {
    left: `${left}%`,
    top: `${top}%`,
    width,
    animationDuration: `${seconds}s`,
    animationDelay: `${-((left * 7 + top * 3) % seconds)}s`,
  };
}

/* April Fools: a paper prank shop where scraps fall up. */

const paperFish = (
  <>
    <path
      className="fools-fish-body"
      d="M28 8Q20 0 9 6L2 1 4 8 2 15 9 10Q20 16 28 8Z"
    />
    <path
      className="play-line"
      d="M19 4Q16.4 8 19 12M14.6 5.6q-1.6 2.4 0 4.8M4 8h5"
    />
    <circle className="fools-fish-eye" cx="23" cy="7" r="1" />
  </>
);

const scraps = [
  { d: "M1 8Q4 0 6 5T12 3", tone: "coral" },
  { d: "M2 3 10 2 6 10Z", tone: "teal" },
  { d: "M1 10Q11 9 8 4 5 1 4 5T12 9", tone: "mustard" },
  { d: "M3 2h6v3H6v5H3Z", tone: "ink" },
] as const;
const scrapPlaces = [
  [6, 82, 31, 9],
  [17, 34, 43, 6],
  [28, 66, 35, 8],
  [39, 16, 47, 5],
  [48, 91, 29, 10],
  [57, 45, 41, 6],
  [66, 74, 33, 9],
  [74, 24, 45, 6],
  [83, 58, 37, 8],
  [92, 87, 30, 10],
  [95, 12, 49, 5],
] as const;

function FoolsAtmosphere() {
  return (
    <Art palette="fools" layer="atmosphere">
      {scrapPlaces.map(([left, top, seconds, width], index) => {
        const { d, tone } = scraps[index % scraps.length];
        return (
          <svg
            key={left}
            className="fools-scrap"
            data-tone={tone}
            data-far={width < 7 ? "" : undefined}
            style={drift(left, top, seconds, width)}
            viewBox="0 0 13 12"
            aria-hidden="true"
            focusable="false"
          >
            <path d={d} />
          </svg>
        );
      })}
      <svg
        className="fools-shoal"
        style={drift(12, 52, 67, 30)}
        viewBox="0 0 30 16"
        aria-hidden="true"
        focusable="false"
      >
        {paperFish}
      </svg>
      <svg
        className="fools-shoal"
        style={drift(70, 38, 83, 20)}
        viewBox="0 0 30 16"
        aria-hidden="true"
        focusable="false"
      >
        {paperFish}
      </svg>
    </Art>
  );
}

const flags = Array.from({ length: 80 }, (_, index) => ({
  x: index * 12 + 3,
  tone: (["coral", "teal", "mustard"] as const)[index % 3],
  loose: index % 11 === 4,
}));
const buntingCord = `M0 1${"q12 1.6 24 0".repeat(40)}`;

function CrookedBunting() {
  return (
    <Art palette="fools" layer="trim">
      <svg
        className="play-long"
        viewBox="0 0 960 7"
        aria-hidden="true"
        focusable="false"
      >
        <path className="play-line" d={buntingCord} />
        {flags.map(({ x, tone, loose }) => (
          <path
            key={x}
            className={loose ? "fools-flag fools-flag-loose" : "fools-flag"}
            data-tone={tone}
            d={`M${x} 1.5h6.4l-3.2 4.8Z`}
          />
        ))}
      </svg>
    </Art>
  );
}

/* Each coil sits a little farther from the last, as if the spring were pulled. */
const coilStarts = Array.from(
  { length: 15 },
  (_, i) => 3 + i * 4 + i * i * 0.2,
);
const coil = coilStarts
  .map((x, index) => {
    const next = coilStarts[index + 1] ?? x + 10;
    return `M${x} 6C${x + 5} 6 ${x + 6} 1 ${x + 3} 1S${x + 1} 6 ${next} 6`;
  })
  .join("");

function StretchedSpring() {
  return (
    <Art palette="fools" layer="trim">
      <svg width="124" viewBox="0 0 124 7" aria-hidden="true" focusable="false">
        <path className="fools-coil" d={coil} />
        <path
          className="fools-pompom"
          d="m114 1 1 2 2-1-1 2 2 1-2.4.4L114 7l-1.4-1.6L110 5l2-1-1-2 2 1Z"
        />
      </svg>
    </Art>
  );
}

function CrookedFrame() {
  return (
    <Art palette="fools" layer="frame">
      <svg viewBox="0 0 36 36" aria-hidden="true" focusable="false">
        <rect className="fools-mat" x="1" y="1" width="34" height="34" rx="5" />
        <g className="fools-askew">
          <rect
            className="fools-stitch"
            x="2.6"
            y="2.6"
            width="30.8"
            height="30.8"
            rx="4"
          />
          <path
            className="fools-tape"
            d="m1 7 6-6 3 2-7 7ZM28 34l6-6 2 2-6 6Z"
          />
        </g>
        <g transform="translate(20 1.4) scale(.48)">{paperFish}</g>
      </svg>
    </Art>
  );
}

function PartyBlower() {
  return (
    <Art palette="fools" layer="trim">
      <svg width="66" viewBox="0 0 66 7" aria-hidden="true" focusable="false">
        <path className="fools-mouthpiece" d="M1 3h7v2H1Z" />
        <g className="fools-blower-tube">
          <path className="fools-tube" d="M8 2h42v4H8Z" />
          <path
            className="fools-tube-stripe"
            d="M13 2h4l-2 4h-4Zm9 0h4l-2 4h-4Zm9 0h4l-2 4h-4Zm9 0h4l-2 4h-4Z"
          />
        </g>
        <path
          className="fools-blower-curl"
          d="M50 5.6q5 .6 5-2.4T51.6 1.4 52.4 4"
        />
        <path className="fools-toot" d="m59 1.4 3-.6M59.6 3.6H63M59 5.6l3 .8" />
      </svg>
    </Art>
  );
}

const springCan = scene(
  "fools",
  "spring-can",
  6200,
  <>
    <svg
      className="fools-can"
      viewBox="0 0 24 34"
      aria-hidden="true"
      focusable="false"
    >
      <g className="fools-can-body">
        <path className="fools-tin" d="M4 14h15v15q-7.5 3-15 0Z" />
        <path className="fools-can-label" d="M4 18q7.5 3 15 0v7q-7.5 3-15 0Z" />
        <path className="fools-can-nuts" d="M7 22.5q2-3 4 0t4 .2 2-1.4" />
        <ellipse
          className="fools-can-mouth"
          cx="11.5"
          cy="14"
          rx="7.5"
          ry="2"
        />
      </g>
      <path
        className="fools-can-lid"
        d="M3.4 12.4q8-3 16.2 0v2q-8.2 3-16.2 0Z"
      />
      <path className="fools-can-burst" d="m3 9-2-3m6 1L6 3m10 4 1-4m2 7 3-3" />
    </svg>
    <span className="play-track fools-leap-x">
      <span className="play-track fools-leap-y">
        <svg
          className="fools-snake"
          viewBox="0 0 46 18"
          aria-hidden="true"
          focusable="false"
        >
          <path
            className="fools-snake-body"
            d="M3 14C4 3 8 3 9.5 13S15 3 16.5 13 22 3 23.5 13 29 4 33 8"
          />
          <path
            className="fools-snake-bands"
            d="M3 14C4 3 8 3 9.5 13S15 3 16.5 13 22 3 23.5 13 29 4 33 8"
          />
          <path
            className="fools-snake-head"
            d="M31 7Q32 2.5 37 3.4 42 4.5 41 8.2 39.5 11.6 35 11 30.5 10.4 31 7Z"
          />
          <circle className="fools-fish-eye" cx="36.6" cy="6" r="1" />
          <path
            className="fools-snake-tongue"
            d="M41 8.4h2.6l1.4-1.2m-1.4 1.2 1.2 1.4"
          />
        </svg>
      </span>
    </span>
  </>,
);

const stowawayFish = scene(
  "fools",
  "stowaway-paper-fish",
  8400,
  <span className="play-track fools-snail-path">
    <svg
      className="fools-snail"
      viewBox="0 0 46 34"
      aria-hidden="true"
      focusable="false"
    >
      <g className="fools-snail-body">
        <path
          className="fools-snail-foot"
          d="M3 31Q9 26 15 27H30Q35.5 26 35 19 36 14.5 40 16 43 18 41.5 23 40 30 34 31Z"
        />
        <g className="fools-snail-stalks">
          <path
            className="fools-snail-stalk"
            d="M37.5 17 36.6 10.5M40 17l2.6-5.6"
          />
          <circle className="fools-fish-eye" cx="36.5" cy="10" r="1.2" />
          <circle className="fools-fish-eye" cx="43" cy="11" r="1.2" />
        </g>
        <path
          className="fools-shell"
          d="M11 27.5Q8 14 20 12.5 31.5 13 30.5 24 30 28 26 28Z"
        />
        <path
          className="play-line"
          d="M27.5 26Q31 16 21 15 13 15.5 14 22 16 27 21.5 25 25 22 21.5 19.5 18 19 18.5 22"
        />
      </g>
      <g className="fools-fish-line">
        <path className="play-line" d="M12-34V16" />
      </g>
      <g className="fools-fish-drop">
        <g className="fools-fish-flap">
          <g transform="translate(16.5 15) rotate(97) scale(.56)">
            <g transform="translate(0 -8)">{paperFish}</g>
          </g>
          <path className="fools-tape" d="m9 15.4 8-2 .6 2.6-8 2Z" />
        </g>
      </g>
    </svg>
  </span>,
);

/* Talk Like a Pirate Day: a brass-and-rope chart room above a rolling sea. */

const rhumbs = Array.from({ length: 16 }, (_, index) => {
  const angle = (index * Math.PI) / 8;
  const x = Math.cos(angle);
  const y = Math.sin(angle);
  const point = (radius: number) =>
    `${(180 + x * radius).toFixed(1)} ${(180 + y * radius).toFixed(1)}`;
  return `M${point(index % 2 ? 58 : 48)}L${point(178)}`;
}).join("");

function SeaChart() {
  return (
    <Art palette="pirate" layer="atmosphere">
      <svg
        className="pirate-chart"
        viewBox="0 0 360 360"
        aria-hidden="true"
        focusable="false"
      >
        <path className="pirate-rhumb" d={rhumbs} />
        <circle className="pirate-rhumb" cx="180" cy="180" r="48" />
        <circle className="pirate-ticks" cx="180" cy="180" r="53" />
        <path className="pirate-route" d="M20 70Q58 22 100 66T168 78 262 62" />
        <path className="pirate-cross" d="m266 52 12 12m0-12-12 12" />
        <path
          className="pirate-isle"
          d="M36 262q8-20 28-16 12-14 26-2 20 0 18 16-10 14-32 10-28 12-40-8Zm12-2q8-10 20-6 10-8 18 0"
        />
        <g className="pirate-rose">
          <path
            className="pirate-rose-minor"
            d="m150 150 24 18-6 6Zm60 0-24 18 6 6Zm0 60-24-18 6-6Zm-60 0 24-18-6-6Z"
          />
          <path
            className="pirate-rose-major"
            d="m180 136 7 37 37 7-37 7-7 37-7-37-37-7 37-7Z"
          />
          <path
            className="pirate-rose-half"
            d="m180 136 7 37-7 7Zm44 44-37 7-7-7Zm-44 44-7-37 7-7Zm-44-44 37-7 7 7Z"
          />
        </g>
      </svg>
      <svg
        className="pirate-gull"
        style={drift(18, 14, 71, 20)}
        viewBox="0 0 22 8"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M1 3Q6 0 10.5 5.5 15 0 21 2" />
      </svg>
      <svg
        className="pirate-gull"
        style={drift(31, 21, 89, 13)}
        viewBox="0 0 22 8"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M1 2Q7 1 11 6 15 1 21 4" />
      </svg>
      <span className="pirate-swell pirate-swell-far" />
      <span className="pirate-swell" />
    </Art>
  );
}

const ropeStrands = Array.from(
  { length: 138 },
  (_, index) =>
    `M${index * 7} 6C${index * 7 + 4} 6 ${index * 7 + 3} 2 ${index * 7 + 8} 2`,
).join("");

function RopeTrim() {
  return (
    <Art palette="pirate" layer="trim">
      <svg
        className="play-long"
        viewBox="0 0 960 7"
        aria-hidden="true"
        focusable="false"
      >
        <path className="pirate-rope" d="M0 4h960" />
        <path className="pirate-strands" d={ropeStrands} />
        <g className="pirate-hitch">
          <path d="M43 .8q4-.8 5 2.8T46 6.5M50 .8q4-.8 5 2.8T53 6.5M57 .8q4-.8 5 2.8T60 6.5" />
        </g>
      </svg>
    </Art>
  );
}

function CutlassLedge() {
  return (
    <Art palette="pirate" layer="trim" className="pirate-rail">
      <svg width="104" viewBox="0 0 104 7" aria-hidden="true" focusable="false">
        <path className="pirate-blade" d="M25 2.4Q62 .2 101 5.6 66 6.8 25 5Z" />
        <path className="pirate-edge" d="M29 4.4Q64 5.6 92 5.2" />
        <path className="pirate-glint" d="M40 2.6Q62 1.6 78 3" />
        <path className="pirate-grip" d="M9 2.7h14v2.4H9Z" />
        <path
          className="pirate-binding"
          d="m11.5 2.7-1 2.4m4-2.4-1 2.4m4-2.4-1 2.4m4-2.4-1 2.4"
        />
        <path className="pirate-guard" d="M25 .6v6M25 6.4Q14 7 8 4" />
        <circle className="pirate-pommel" cx="7.4" cy="3.7" r="1.7" />
      </svg>
    </Art>
  );
}

function PortholeFrame() {
  return (
    <Art palette="pirate" layer="frame">
      <svg viewBox="0 0 36 36" aria-hidden="true" focusable="false">
        <rect
          className="pirate-ring"
          x="1.7"
          y="1.7"
          width="32.6"
          height="32.6"
          rx="9"
        />
        <rect
          className="pirate-ring-lip"
          x="3.7"
          y="3.7"
          width="28.6"
          height="28.6"
          rx="7.4"
        />
        <path
          className="pirate-rivets"
          d="M18 1.7h.01M18 34.3h.01M1.7 18h.01M34.3 18h.01M4.4 4.4h.01M31.6 4.4h.01M4.4 31.6h.01M31.6 31.6h.01"
        />
        <path className="pirate-waterline" d="M4 30q3.5-2.4 7 0t7 0 7 0 7-.6" />
      </svg>
    </Art>
  );
}

function SpyglassToast() {
  return (
    <Art palette="pirate" layer="trim">
      <svg width="62" viewBox="0 0 62 7" aria-hidden="true" focusable="false">
        <path className="pirate-tube" d="M2 2.6h12v2.2H2Z" />
        <path className="pirate-tube pirate-tube-middle" d="M13 2h14v3.4H13Z" />
        <g className="pirate-tube-front">
          <path className="pirate-tube" d="M26 1.2h17v5H26Z" />
          <path className="pirate-tube-band" d="M29 1.2v5M40.5 1.2v5" />
          <path className="pirate-lens" d="M43 .8q2.4 2.9 0 5.8Z" />
          <path
            className="pirate-lens-glint"
            d="M50 .6q.4 2.7 3 3-2.6.4-3 3-.4-2.6-3-3 2.6-.3 3-3Z"
          />
        </g>
      </svg>
    </Art>
  );
}

const krakenCourtesy = scene(
  "pirate",
  "kraken-courtesy",
  8200,
  <>
    <span className="play-track pirate-kraken-place">
      <svg
        className="pirate-kraken"
        viewBox="0 0 32 34"
        aria-hidden="true"
        focusable="false"
      >
        <g className="pirate-tentacle">
          <g className="pirate-tentacle-bend">
            <path
              className="pirate-tentacle-skin"
              d="M3 38C2 25 5 15 12 9 18 4.5 26 6 25.6 11.5 25 16 19 15.6 19.4 12 14.5 15 13 23 14 38Z"
            />
            <path
              className="pirate-suckers"
              d="M12 31h.01M11.3 26h.01M11.8 21.4h.01M13.4 17h.01M16 13.4h.01M19.4 10.6h.01"
            />
          </g>
        </g>
        <path
          className="pirate-ripple pirate-swirl"
          d="M1 31q3-2 6 0t6 0 6 0"
        />
      </svg>
    </span>
    <span className="play-track pirate-ship-path">
      <svg
        className="pirate-ship"
        viewBox="0 0 40 34"
        aria-hidden="true"
        focusable="false"
      >
        <path className="pirate-ship-mast" d="M20 23V3M29 22V8M33 21l5-3" />
        <path
          className="pirate-ship-sail"
          d="M18.6 5Q12 12 7 20q6-1.6 11.6.4ZM21.4 6Q28 10 27 19.6q-3-1-5.6 0ZM30 10q5 3 4.6 9-2.6-.8-4.6 0Z"
        />
        <path className="pirate-ship-flag" d="m20 3-7 1.2 2 1.4-2 1.6 7-.8Z" />
        <path
          className="pirate-ship-hull"
          d="M4 20.5 9 22.5H33l3.5-1.5Q35 29.5 30 31H11Q5.5 28 4 20.5Z"
        />
        <path
          className="pirate-ship-plank"
          d="M8 25.4H33.5M12.5 28h.01M18 28h.01M23.5 28h.01M29 28h.01"
        />
        <path className="pirate-ripple" d="M2 32q4-2.4 8 0t8 0 8 0 8 0 5-1" />
      </svg>
    </span>
  </>,
);

const buriedTreasure = scene(
  "pirate",
  "buried-treasure",
  8000,
  <>
    <span className="pirate-trail">
      <svg viewBox="0 0 320 34" aria-hidden="true" focusable="false">
        <path d="M0 22q16-18 32 0t32 0 32 0 32 0 32 0 32 0 32 0 32 0 32 0 32 4" />
      </svg>
    </span>
    <svg
      className="pirate-dig"
      viewBox="0 0 54 34"
      aria-hidden="true"
      focusable="false"
    >
      <path className="pirate-mark" d="m20 24 9 6m0-6-9 6" />
      <svg
        x="0"
        y="0"
        width="54"
        height="30"
        viewBox="0 0 54 30"
        aria-hidden="true"
        focusable="false"
      >
        <g className="pirate-chest">
          <path
            className="pirate-loot"
            d="M15 19Q17 13 21 15q3-5 6-1 4-3 7 5Z"
          />
          <path className="pirate-chest-box" d="M13 19h23v11H13Z" />
          <path className="pirate-chest-iron" d="M17 19v11M32 19v11M13 23h23" />
          <path className="pirate-lock" d="M22.6 20.4h4v4.4h-4Z" />
          <g className="pirate-chest-lid">
            <path className="pirate-chest-box" d="M13 19q0-7 6-7h11q6 0 6 7Z" />
            <path
              className="pirate-chest-iron"
              d="M17 19q0-6 3-7M32 19q0-6-3-7"
            />
          </g>
        </g>
      </svg>
      <path className="pirate-rays" d="M16 9 13 5m8 2-1-5m8 5 1-5m5 7 3-4" />
      <circle className="pirate-coin" cx="25" cy="14" r="2.3" />
      <path
        className="pirate-mound"
        d="M7 31q4-4 9-2 4-3 9-1 6-2 9 1 6-1 9 2Z"
      />
      <path className="pirate-spray" d="m12 25-3-4m7 2-1-5m19 6 4-4m-8 2 1-5" />
      <g className="pirate-shovel">
        <path className="pirate-shovel-handle" d="M41 2 30 19M38.5.8l5 3" />
        <path
          className="pirate-shovel-blade"
          d="m27.5 17.5 5 3.2Q30 27 24 28q-.6-6 3.5-10.5Z"
        />
      </g>
    </svg>
  </>,
);

/* Friday the 13th: superstition minding its own business under thin moonlight. */

const thirteenStars = [
  [5, 18],
  [13, 61],
  [21, 9],
  [27, 78],
  [36, 33],
  [43, 88],
  [50, 14],
  [58, 57],
  [64, 7],
  [71, 82],
  [79, 41],
  [88, 68],
  [94, 10],
] as const;

function MoonlitMirror() {
  return (
    <Art palette="friday" layer="atmosphere">
      <span className="friday-fog" />
      <span className="friday-fog friday-fog-high" />
      {thirteenStars.map(([left, top], index) => (
        <svg
          key={left}
          className={
            index === 12 ? "friday-star friday-star-odd" : "friday-star"
          }
          style={{
            left: `${left}%`,
            top: `${top}%`,
            width: 4 + (index % 3) * 1.5,
            animationDelay: `${-index * 0.7}s`,
          }}
          viewBox="0 0 8 8"
          aria-hidden="true"
          focusable="false"
        >
          <path d="M4 0Q4.3 3.7 8 4 4.3 4.3 4 8 3.7 4.3 0 4 3.7 3.7 4 0Z" />
        </svg>
      ))}
      <svg
        className="friday-glass"
        viewBox="0 0 180 240"
        aria-hidden="true"
        focusable="false"
      >
        <path
          className="friday-crack"
          d="M136 116 112 92 96 40 82 12M136 116 88 112 40 88 8 92M136 116 96 148 70 204M136 116 142 170 122 232M136 116 150 62 136 6M136 116 180 98M136 116 180 152M112 92 88 112M96 40 40 88M96 148 88 112M142 170 96 148"
        />
        <path
          className="friday-shard"
          d="M136 116 112 92 96 40 136 6 150 62Z"
        />
        <path
          className="friday-shard friday-shard-late"
          d="M88 112 40 88 96 40 112 92Z"
        />
        <path
          className="friday-shard friday-shard-last"
          d="M136 116 142 170 96 148Z"
        />
        <path
          className="friday-sliver"
          d="m30 116 14 5-9 15ZM52 156l9-8-1 17ZM20 60l12-3-5 9Z"
        />
      </svg>
    </Art>
  );
}

/* Twelve true rungs and a thirteenth that came loose. */
const rungs = Array.from(
  { length: 12 },
  (_, index) => `M${17 + index * 13} 1.5l-2 4.2`,
).join("");

function FallenLadder() {
  return (
    <Art palette="friday" layer="trim" className="friday-sill">
      <svg width="190" viewBox="0 0 190 7" aria-hidden="true" focusable="false">
        <path className="friday-ladder" d="M6 1.4H183M4 5.8H181" />
        <path className="friday-rung" d={rungs} />
        <path className="friday-rung friday-rung-loose" d="M173 1.5l4.6 4" />
      </svg>
    </Art>
  );
}

function SleepingCat() {
  return (
    <Art palette="friday" layer="trim" className="friday-shelf">
      <svg width="64" viewBox="0 0 64 7" aria-hidden="true" focusable="false">
        <path
          className="friday-cat-tail friday-tail-idle"
          d="M24 5.8Q17 6.6 12 5.4T4 4.2"
        />
        <path
          className="friday-cat friday-breath"
          d="M22 6.8Q20 2.4 28 1.7 36 .4 44 2.8L45.6.5 47.8 2.2 50.8.7 51.8 3.2Q54 6 50.5 6.8Z"
        />
        <path
          className="friday-whisker"
          d="M47.2 4.4q.8.7 1.6 0M50 4.4q.6.7 1.3 0"
        />
      </svg>
    </Art>
  );
}

function CrackedFrame() {
  return (
    <Art palette="friday" layer="frame">
      <svg viewBox="0 0 36 36" aria-hidden="true" focusable="false">
        <path className="friday-pane" d="M35 1v15l-7-4-3-4-6-7Z" />
        <rect
          className="friday-bevel"
          x="1"
          y="1"
          width="34"
          height="34"
          rx="5"
        />
        <path
          className="friday-bevel-inner"
          d="M3.5 25V6.5q0-3 3-3H18M32.5 17v12.5q0 3-3 3H11"
        />
        <path
          className="friday-crack"
          d="m35 1-7 11 7 4M28 12l-3-4-6-7M25 8l-5 1.5-3-1.5M28 12l-1 5 2.5 4"
        />
      </svg>
    </Art>
  );
}

function HorseshoeToast() {
  return (
    <Art palette="friday" layer="trim">
      <svg width="54" viewBox="0 0 54 7" aria-hidden="true" focusable="false">
        <g className="friday-horseshoe">
          <path className="friday-iron" d="M3.6 1.2Q2.2 5.7 7 5.7t3.4-4.5" />
          <path
            className="friday-nails"
            d="M3.5 2.8h.01M4.8 5h.01M9.2 5h.01M10.5 2.8h.01"
          />
        </g>
        <path
          className="friday-salt"
          d="M17 5.8h.01M20 4.4h.01M22.5 5.9h.01M26 5h.01M29.5 6h.01M33 4.7h.01M36 5.9h.01M41 5.4h.01M46 6h.01"
        />
      </svg>
    </Art>
  );
}

const ladderCat = scene(
  "friday",
  "cat-under-ladder",
  8400,
  <>
    <span className="play-track friday-cat-path">
      <svg
        className="friday-walker"
        viewBox="0 0 44 28"
        aria-hidden="true"
        focusable="false"
      >
        <path
          className="friday-cat-tail friday-tail-walk"
          d="M10.5 13Q3 13 4.5 6 5 3 2.5 2.5"
        />
        <path className="friday-leg friday-leg-a" d="M13.5 16l-1 9.5h2" />
        <path className="friday-leg friday-leg-b" d="M17 16l.6 9.5h2" />
        <path className="friday-leg friday-leg-b" d="M28.5 16l-.6 9.5h2" />
        <path className="friday-leg friday-leg-a" d="M32 15l.6 10.5h2" />
        <path
          className="friday-cat"
          d="M9.5 12.5Q17 8.5 28 11 31 10 32 6.5L32.4 1.5 35.6 4.2 38.2 4.2 41 1.8 41.5 7Q42 11.5 37.5 12.6 35.5 17 31.5 18.5 21 16.5 13 19 7.5 17 9.5 12.5Z"
        />
        <g className="friday-eyes">
          <path d="M34 8q1.2-1.6 2.4 0-1.2 1-2.4 0ZM37.8 8q1.2-1.6 2.4 0-1.2 1-2.4 0Z" />
        </g>
      </svg>
    </span>
    <span className="play-track friday-ladder-place">
      <svg
        className="friday-stepladder"
        viewBox="0 0 48 34"
        aria-hidden="true"
        focusable="false"
      >
        <g className="friday-ladder-back">
          <path className="friday-ladder" d="M25 3 42 31" />
        </g>
        <g className="friday-ladder-front">
          <path className="friday-ladder" d="M22 3 5 31M26 3 9 31" />
          <path
            className="friday-rung"
            d="M19 8h4M16 13h4M13 18h4M10 23h4M7 28h4"
          />
        </g>
        <path className="friday-ladder" d="M20 2.6h8" />
      </svg>
    </span>
  </>,
);

const mirrorShards = [
  { d: "M23 12 15.1 9A8 8 0 0 1 25.4 5.8Z", x: 14, y: -4, turn: 50 },
  { d: "M23 12 25.4 5.8A8 8 0 0 1 29.5 15.7Z", x: 58, y: -1, turn: 130 },
  { d: "M23 12 29.5 15.7A8 8 0 0 1 19.3 20.5Z", x: 40, y: 8, turn: -80 },
  { d: "M23 12 19.3 20.5A8 8 0 0 1 15.1 9Z", x: 74, y: 7, turn: 200 },
] as const;
const cloverLeaf =
  "M0 0C-4.4-.8-4.8-5-2.3-5.7-1-6 0-5 0-4.2 0-5 1-6 2.3-5.7 4.8-5 4.4-.8 0 0Z";
const cloverLeaves = [40, 130, 220, 310].map((turn) => (
  <path key={turn} d={cloverLeaf} transform={`rotate(${turn})`} />
));

const mendingMirror = scene(
  "friday",
  "mending-mirror",
  8600,
  <svg
    className="friday-mending"
    viewBox="0 0 116 34"
    aria-hidden="true"
    focusable="false"
  >
    <g>
      <path
        className="friday-mirror-handle"
        d="M20.6 22h3.2l.8 8q-2.4 2-4.8 0Z"
      />
      <circle className="friday-mirror-back" cx="22" cy="13" r="10" />
    </g>
    {mirrorShards.map(({ d, x, y, turn }) => (
      <path
        key={d}
        className="friday-mirror-shard"
        style={
          {
            "--play-x": `${x}px`,
            "--play-y": `${y}px`,
            "--play-turn": `${turn}deg`,
          } as CSSProperties
        }
        d={d}
      />
    ))}
    <path
      className="friday-mirror-crack"
      d="M15.1 9 23 12l2.4-6.2M23 12l6.5 3.7M23 12l-3.7 8.5"
    />
    <g className="friday-reflection">
      <g transform="translate(22 13) scale(1)">{cloverLeaves}</g>
    </g>
    <path className="friday-mirror-sheen" d="m17 15 7-7m-4 10 8-8" />
    <g className="friday-clover">
      <path className="friday-clover-stem" d="M52 31.5Q54 26 52 19" />
      <g className="friday-clover-head">
        <g transform="translate(52 16) scale(1.2)">{cloverLeaves}</g>
      </g>
    </g>
  </svg>,
);

/* Stage does not change these one-day events: automatic and manual selection
   both resolve to the same stable celebration artwork. */
const aprilFools: SeasonalVisuals = {
  Atmosphere: FoolsAtmosphere,
  ornaments: {
    composer: CrookedBunting,
    ledge: StretchedSpring,
    avatar: CrookedFrame,
    toast: PartyBlower,
  },
  scenes: [springCan, stowawayFish],
};

const pirateDay: SeasonalVisuals = {
  Atmosphere: SeaChart,
  ornaments: {
    composer: RopeTrim,
    ledge: CutlassLedge,
    avatar: PortholeFrame,
    toast: SpyglassToast,
  },
  scenes: [krakenCourtesy, buriedTreasure],
};

const fridayThe13th: SeasonalVisuals = {
  Atmosphere: MoonlitMirror,
  ornaments: {
    composer: FallenLadder,
    ledge: SleepingCat,
    avatar: CrackedFrame,
    toast: HorseshoeToast,
  },
  scenes: [ladderCat, mendingMirror],
};

export const play: Readonly<Record<PlayEventId, SeasonalVisualTheme>> = {
  "april-fools": () => aprilFools,
  "talk-like-a-pirate-day": () => pirateDay,
  "friday-the-13th": () => fridayThe13th,
};
