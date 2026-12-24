import type { ComponentType, CSSProperties, ReactNode } from "react";
import { useId } from "react";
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

function vars(values: Record<`--play-${string}`, string | number>) {
  return values as CSSProperties;
}

/** Fixed-size art in a trim. Its base sits on the surface edge at y=8 and the
 * last unit covers the one-pixel overlap. */
function Piece({ width, children }: { width: number; children: ReactNode }) {
  return (
    <svg
      className="play-piece"
      width={width}
      viewBox={`0 0 ${width} 9`}
      preserveAspectRatio="xMidYMax meet"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

const trimRepeats = Array.from({ length: 12 }, (_, index) => index);

/** Repeats whole motifs from edge to edge. Those that do not fit wrap into
 * hidden rows, so no width cuts or stretches one. */
function trim(
  palette: Palette,
  motifs: readonly ComponentType[],
  className = "",
) {
  return function PlayTrim() {
    return (
      <span
        aria-hidden="true"
        className={`play-art play-trim play-${palette} ${className}`}
      >
        {trimRepeats.flatMap((repeat) =>
          motifs.map((Motif) => <Motif key={`${Motif.name}-${repeat}`} />),
        )}
      </span>
    );
  };
}

function Frame({
  palette,
  children,
}: {
  palette: Palette;
  children: ReactNode;
}) {
  return (
    <span aria-hidden="true" className={`play-art play-frame play-${palette}`}>
      <svg viewBox="0 0 36 36" aria-hidden="true" focusable="false">
        {children}
      </svg>
    </span>
  );
}

function Emblem({
  palette,
  children,
}: {
  palette: Palette;
  children: ReactNode;
}) {
  return (
    <span aria-hidden="true" className={`play-art play-emblem play-${palette}`}>
      <svg viewBox="0 0 28 28" aria-hidden="true" focusable="false">
        {children}
      </svg>
    </span>
  );
}

/** CSS keyframes read the same duration that the runtime uses to end the scene.
 * Units 0–240 are always visible and the ground is y=34; wider composers reveal
 * up to -60–300. */
function scene(
  palette: Palette,
  id: string,
  durationMs: number,
  Actors: ComponentType,
): SeasonalScene {
  return {
    id,
    durationMs,
    Art: () => (
      <span
        aria-hidden="true"
        className={`play-art play-scene play-${palette}`}
        style={vars({ "--play-duration": `${durationMs}ms` })}
      >
        <svg
          viewBox="0 0 240 34"
          preserveAspectRatio="xMidYMax meet"
          aria-hidden="true"
          focusable="false"
        >
          <g className="play-stay">
            <Actors />
          </g>
        </svg>
      </span>
    ),
  };
}

/** Places a drifting shape in the left (0) or right (1) margin. The lane is its
 * place across that margin, so no shape can reach the text between them. */
function lane(
  side: 0 | 1,
  across: number,
  top: number,
  size: number,
  seconds: number,
) {
  return vars({
    "--play-side": side,
    "--play-lane": across,
    "--play-top": `${top}%`,
    "--play-size": `${size}px`,
    "--play-time": `${seconds}s`,
    "--play-delay": `${-((across * 53 + top * 3) % seconds)}s`,
  });
}

/** A polyline sampled from a curve, for shapes that arcs cannot describe. */
function sampled(
  turns: number,
  point: (turn: number) => readonly [x: number, y: number],
) {
  const steps = Math.round(turns * 18);
  return `M${Array.from({ length: steps + 1 }, (_, step) =>
    point(step / 18)
      .map((value) => value.toFixed(2))
      .join(" "),
  ).join("L")}`;
}

/** Side view of a coil spring. Its loops stay open because each one leans
 * farther than the spring advances. */
function spring(
  x: number,
  y: number,
  turns: number,
  { pitch, lean, radius }: { pitch: number; lean: number; radius: number },
) {
  return sampled(turns, (turn) => {
    const angle = turn * 2 * Math.PI;
    return [
      x + pitch * turn + lean * Math.sin(angle),
      y - radius + radius * Math.cos(angle),
    ];
  });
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
    <circle className="fools-fish-eye" cx="23" cy="7" r="1.1" />
  </>
);

const scraps = [
  { d: "M1 8Q4 0 6 5T12 3", tone: "coral" },
  { d: "M2 3 10 2 6 10Z", tone: "teal" },
  { d: "M1 10Q11 9 8 4 5 1 4 5T12 9", tone: "mustard" },
  { d: "M3 2h6v3H6v5H3Z", tone: "ink" },
] as const;
const scrapPlaces = [
  [0, 0.1, 82, 9, 31],
  [1, 0.7, 34, 7, 43],
  [0, 0.75, 66, 9, 35],
  [1, 0.2, 18, 6, 47],
  [0, 0.4, 91, 10, 29],
  [1, 0.9, 47, 7, 41],
  [1, 0.45, 74, 9, 33],
  [0, 0.85, 27, 7, 45],
  [1, 0.05, 60, 9, 37],
  [0, 0.2, 48, 8, 39],
  [1, 0.6, 90, 10, 30],
] as const;

function FoolsAtmosphere() {
  return (
    <span className="play-art play-atmosphere play-fools">
      {scrapPlaces.map(([side, across, top, size, seconds], index) => {
        const { d, tone } = scraps[index % scraps.length];
        return (
          <svg
            key={top}
            className="play-lane fools-scrap"
            data-tone={tone}
            data-far={size < 8 ? "" : undefined}
            style={lane(side, across, top, size, seconds)}
            viewBox="0 0 13 12"
            aria-hidden="true"
            focusable="false"
          >
            <path d={d} />
          </svg>
        );
      })}
      <svg
        className="play-lane fools-shoal"
        style={lane(0, 0.5, 38, 28, 61)}
        viewBox="0 0 30 16"
        aria-hidden="true"
        focusable="false"
      >
        {paperFish}
      </svg>
      <svg
        className="play-lane fools-shoal"
        style={lane(1, 0.4, 53, 20, 73)}
        viewBox="0 0 30 16"
        aria-hidden="true"
        focusable="false"
      >
        {paperFish}
      </svg>
    </span>
  );
}

const rimSpring = spring(14, 8.4, 6, { pitch: 7, lean: 3.7, radius: 3.6 });

/** The prank tin on its side, with the spring snake fully out. */
function SpringSnake() {
  return (
    <Piece width={72}>
      <path className="fools-tin" d="M1.4 1.4H12.4V8.6H1.4Z" />
      <path className="fools-coral" d="M4 1.4H9.6V8.6H4Z" />
      <ellipse className="fools-hole" cx="12.6" cy="5" rx="1.4" ry="3.6" />
      <path className="fools-coil" d={rimSpring} />
      <path
        className="fools-snake-head"
        d="M55.4 8.4Q54.6 2 60 1.6 65.8 1.6 65.8 5.2 65.4 8.6 60.6 8.6Z"
      />
      <circle className="fools-snake-eye" cx="61.4" cy="4" r="1" />
      <path
        className="fools-tongue"
        d="M65.8 5.8h2.4l1.6-1.4m-1.6 1.4 1.6 1.3"
      />
    </Piece>
  );
}

function RimFish() {
  return (
    <Piece width={30}>
      <path
        className="fools-fish-body"
        d="M28.2 5Q20.4 -.6 10.6 3.5L3.6.8 5.4 4.8 3.4 8.5 10.6 6.5Q20.4 10.2 28.2 5Z"
      />
      <path
        className="play-line"
        d="M20 2.8Q18 5 20 7.4M15.4 3.4q-1.4 1.8 0 3.6"
      />
      <circle className="fools-fish-eye" cx="23.8" cy="4.2" r=".9" />
    </Piece>
  );
}

function JesterCap() {
  return (
    <Piece width={30}>
      <path
        className="fools-coral"
        d="M7 8.4Q8.4 3.8 2.8 5 7.4 -.2 14 5V8.4Z"
      />
      <path
        className="fools-teal"
        d="M23 8.4Q21.6 3.8 27.2 5 22.6 -.2 16 5V8.4Z"
      />
      <path
        className="fools-mustard"
        d="M10 8.4Q10.4 3.4 15 1.8 19.6 3.4 20 8.4Z"
      />
      <path className="fools-band" d="M6.6 8.2H23.4" />
      <path className="fools-bells" d="M2.6 5.6h.01M15 1.5h.01M27.4 5.6h.01" />
    </Piece>
  );
}

const FoolsRim = trim("fools", [SpringSnake, JesterCap, RimFish], "play-sill");

const bunting = Array.from({ length: 6 }, (_, index) => {
  const x = 8 + index * 11.8;
  const across = (x - 2.6) / 78.8;
  return {
    x,
    y: 1.4 + 6.4 * across * (1 - across),
    tone: (["coral", "teal", "mustard"] as const)[index % 3],
    loose: index === 4,
  };
});

/** One swag between two straws. Each repeat is complete on its own. */
function Bunting() {
  return (
    <Piece width={84}>
      <path className="fools-straw" d="M2.6 1.2V8.8M81.4 1.2V8.8" />
      <path className="fools-cord" d="M2.6 1.4Q42 4.6 81.4 1.4" />
      {bunting.map(({ x, y, tone, loose }) => (
        <g key={x} transform={`translate(${x.toFixed(1)} ${y.toFixed(2)})`}>
          <path
            className={loose ? "fools-flag fools-flag-loose" : "fools-flag"}
            data-tone={tone}
            d="M0 0H7.6L3.8 5Z"
          />
        </g>
      ))}
    </Piece>
  );
}

function PartyHat() {
  return (
    <Piece width={14}>
      <path className="fools-teal" d="M7 1.6 11.8 8.6H2.2Z" />
      <path className="fools-paper-line" d="M5.2 5 9.6 6M3.8 7.2 8 8.3" />
      <path className="fools-bells" d="M7 1.5h.01" />
    </Piece>
  );
}

const FoolsComposer = trim("fools", [Bunting, PartyHat]);

function CrookedFrame() {
  return (
    <Frame palette="fools">
      {/* The seam stops short of the fish, so its outline stays whole. */}
      <path
        className="fools-stitch"
        d="M32.8 14V21.5Q32.8 32.8 21.5 32.8H14.5Q3.2 32.8 3.2 21.5V14.5Q3.2 3.2 13 3.2"
      />
      <path className="fools-mustard" d="m4.4 27.8 5.4 4.6-1.9 1.8-5.2-4.4Z" />
      <g
        transform="translate(15.4 1.4) scale(.52)"
        className="fools-frame-fish"
      >
        {paperFish}
      </g>
    </Frame>
  );
}

const blowerRoll = sampled(1.5, (turn) => {
  const angle = turn * 2 * Math.PI - 2.9;
  const radius = 0.6 + turn * 2.5;
  return [18.6 + radius * Math.cos(angle), 12.8 + radius * Math.sin(angle)];
});

function BlowerEmblem() {
  return (
    <Emblem palette="fools">
      <g className="fools-blower">
        <path className="fools-blower-edge" d="M4.2 21.6 16.5 10.4" />
        <circle className="fools-blower-roll" cx="18.6" cy="12.8" r="5.9" />
        <path className="fools-blower-tube" d="M7.6 18.5 16.5 10.4" />
        <path className="fools-blower-stripes" d="M8.6 17.6 16.2 10.7" />
        <path className="fools-blower-spiral" d={blowerRoll} />
        <path className="fools-blower-mouth" d="M4.2 21.6 6.6 19.4" />
        <path
          className="fools-toot"
          d="M21.4 21.2l1.6 2.8M16.6 21.8l.2 3M24.6 18.6l2 1.4"
        />
      </g>
    </Emblem>
  );
}

const rimRoll = sampled(1.6, (turn) => {
  const angle = turn * 2 * Math.PI + 2;
  const radius = 0.4 + turn * 1.6;
  return [50 + radius * Math.cos(angle), 5 + radius * Math.sin(angle)];
});

function PartyBlower() {
  return (
    <Piece width={64}>
      <path className="fools-teal" d="M1.4 4.8H9V8.2H1.4Z" />
      <path className="fools-coral" d="M9 4H48V8.6H9Z" />
      <path
        className="fools-tube-stripe"
        d="M13 4.5h4l-2 3.6h-4Zm9 0h4l-2 3.6h-4Zm9 0h4l-2 3.6h-4Zm9 0h4l-2 3.6h-4Z"
      />
      <circle className="fools-coral" cx="50" cy="5" r="3.6" />
      <path className="fools-roll-line" d={rimRoll} />
      <path
        className="fools-toot"
        d="m56 2.6 2.8-.9M56.6 5.2H60M56 7.7l2.8.6"
      />
    </Piece>
  );
}

function Streamer() {
  return (
    <Piece width={44}>
      <path
        className="fools-streamer"
        d={spring(3, 8.2, 4, { pitch: 9, lean: 2.6, radius: 3.1 })}
      />
    </Piece>
  );
}

const FoolsToastRim = trim("fools", [PartyBlower, Streamer]);

const snakeSpring = spring(-27, -1.5, 4, { pitch: 9.6, lean: 5, radius: 5.9 });

function SpringCan() {
  return (
    <>
      <g className="fools-leap-x">
        <g className="fools-leap-y">
          <g className="fools-boing">
            <path className="fools-snake-edge" d={snakeSpring} />
            <path className="fools-snake-body" d={snakeSpring} />
            <path className="fools-snake-bands" d={snakeSpring} />
            <g className="fools-snake-look">
              <path
                className="fools-snake-head"
                d="M9.6-3Q7.4-13.6 15.6-15 24.6-15.4 24.4-9.8 24-4.6 16.6-4.4 13-4.2 12.4-2Z"
              />
              <circle className="fools-snake-eye" cx="18.2" cy="-11" r="1.7" />
              <circle className="fools-hole" cx="18.7" cy="-10.8" r=".8" />
              <path
                className="fools-tongue"
                d="M24.2-8.6h3l2-1.7m-2 1.7 2 1.6"
              />
            </g>
          </g>
        </g>
      </g>
      <g className="fools-peek">
        <path
          className="fools-snake-head"
          d="M29 22V14.6Q29 10.6 34 10.6T39 14.6V22Z"
        />
        <circle className="fools-snake-eye" cx="32.2" cy="14.4" r="1.5" />
        <circle className="fools-snake-eye" cx="36.4" cy="14.4" r="1.5" />
        <path className="fools-pupils" d="M32.6 14.5h.01M36.8 14.5h.01" />
      </g>
      <g className="fools-can">
        <path className="fools-tin" d="M25.6 16.6H42.4V32Q34 35.4 25.6 32Z" />
        <path
          className="fools-label"
          d="M25.6 20.2Q34 23 42.4 20.2V28.4Q34 31.2 25.6 28.4Z"
        />
        <path
          className="fools-nut"
          d="M29.2 25.6a2 2 0 0 1 3.7-1.2q1 .7 2 .1a2 2 0 1 1 .4 3q-1.2-1-2.4-.2a2 2 0 0 1-3.7-1.7Z"
        />
      </g>
      <g transform="translate(34 15.4)">
        <path
          className="fools-burst"
          d="m-8-3-3.4-3M-3.6-5-5-9.4M3.6-5 5-9.4M8-3l3.4-3"
        />
        <path className="fools-lid" d="M-9-1.2Q0-3 9-1.2V1.2Q0 3-9 1.2Z" />
      </g>
    </>
  );
}

const springCan = scene("fools", "spring-can", 11500, SpringCan);

/** The paper fish as it hangs from its line: nose on the tape at the origin. */
const tag = (
  <>
    <g transform="translate(-19.8 -5.6) scale(.7)">{paperFish}</g>
    <path className="fools-tape" d="m-3.4-2.8 6.6 1.4-.6 2.9-6.6-1.4Z" />
  </>
);

function StowawayFish() {
  const fade = useId();
  return (
    <>
      <linearGradient id={`${fade}-top`} x2="0" y2="1">
        <stop offset=".04" stopColor="#fff" stopOpacity="0" />
        <stop offset=".3" stopColor="#fff" />
      </linearGradient>
      <mask
        id={fade}
        maskUnits="userSpaceOnUse"
        x="40"
        y="0"
        width="70"
        height="34"
      >
        <rect fill={`url(#${fade}-top)`} x="40" width="70" height="34" />
      </mask>
      <g className="fools-snail-path">
        <g className="fools-snail">
          <path
            className="fools-snail-foot"
            d="M0 33.4Q6 28.4 13 28.8H28Q33.5 28.3 33 21.3 34 16.8 38 18.3 41 20.3 39.5 25.3 38 32.3 32 33.4Z"
          />
          <g className="fools-snail-stalks">
            <path
              className="fools-snail-stalk"
              d="M35.5 19.3 34.6 12.8M38 19.3l2.6-5.6"
            />
            <path className="fools-snail-eyes" d="M34.5 12.3h.01M41 13.3h.01" />
          </g>
          <path
            className="fools-shell"
            d="M9 29.8Q6 16.3 18 14.8 29.5 15.3 28.5 26.3 28 30.3 24 30.3Z"
          />
          <path
            className="fools-shell-line"
            d="M25.5 28.3Q29 18.3 19 17.3 11 17.8 12 24.3 14 29.3 19.5 27.3 23 24.3 19.5 21.8 16 21.3 16.5 24.3"
          />
        </g>
        <g className="fools-tagged">
          <g transform="translate(9 21)">
            <g className="fools-flap">{tag}</g>
          </g>
        </g>
      </g>
      <g mask={`url(#${fade})`}>
        <g className="fools-line-x">
          <g className="fools-line">
            <path className="fools-thread" d="M-6-40V-6.4" />
            <path className="fools-hook" d="M-6-6.4V-3.4q0 2.2 2 2.2t1.8-2" />
          </g>
          <g className="fools-hanging">{tag}</g>
        </g>
      </g>
    </>
  );
}

const stowawayFish = scene("fools", "stowaway-paper-fish", 12500, StowawayFish);

/* Talk Like a Pirate Day: a brass-and-rope chart room above a rolling sea. */

const rhumbs = Array.from({ length: 16 }, (_, index) => {
  const angle = (index * Math.PI) / 8;
  const point = (radius: number) =>
    `${(50 + Math.cos(angle) * radius).toFixed(1)} ${(50 + Math.sin(angle) * radius).toFixed(1)}`;
  return `M${point(index % 2 ? 41 : 37)}L${point(index % 4 ? 46 : 49)}`;
}).join("");

function SeaChart() {
  return (
    <span className="play-art play-atmosphere play-pirate">
      {/* Both chart motifs are whole and narrower than the margin they sit in. */}
      <svg
        className="play-lane pirate-compass"
        style={lane(1, 0.5, 58, 92, 1)}
        viewBox="0 0 100 100"
        aria-hidden="true"
        focusable="false"
      >
        <path className="pirate-rhumb" d={rhumbs} />
        <circle className="pirate-rhumb" cx="50" cy="50" r="32" />
        <circle className="pirate-ticks" cx="50" cy="50" r="35" />
        <g className="pirate-rose">
          <path
            className="pirate-rose-minor"
            d="m35 35 12 9-3 3Zm30 0-12 9 3 3Zm0 30-12-9 3-3Zm-30 0 12-9-3-3Z"
          />
          <path
            className="pirate-rose-major"
            d="m50 22 4.4 23.6L78 50l-23.6 4.4L50 78l-4.4-23.6L22 50l23.6-4.4Z"
          />
          <path
            className="pirate-rose-half"
            d="m50 22 4.4 23.6L50 50Zm28 28-23.6 4.4L50 50ZM50 78l-4.4-23.6L50 50ZM22 50l23.6-4.4L50 50Z"
          />
        </g>
      </svg>
      <svg
        className="play-lane pirate-route"
        style={lane(0, 0.5, 30, 78, 1)}
        viewBox="0 0 80 200"
        aria-hidden="true"
        focusable="false"
      >
        <path className="pirate-dashes" d="M40 152Q70 136 48 112T24 74 46 32" />
        <path className="pirate-cross" d="m42 12 14 14m0-14-14 14" />
        <path
          className="pirate-isle"
          d="M8 176q8-20 28-16 12-14 24-2 16 0 14 14-8 14-28 10-26 12-38-6Zm12-2q8-10 20-6 10-8 16 0"
        />
      </svg>
      <svg
        className="play-lane pirate-gull"
        style={lane(0, 0.2, 14, 20, 37)}
        viewBox="0 0 22 8"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M1 3Q6 0 10.5 5.5 15 0 21 2" />
      </svg>
      <svg
        className="play-lane pirate-gull"
        style={lane(1, 0.7, 22, 14, 43)}
        viewBox="0 0 22 8"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M1 2Q7 1 11 6 15 1 21 4" />
      </svg>
      <span className="pirate-swell pirate-swell-far" />
      <span className="pirate-swell" />
    </span>
  );
}

function Cutlass() {
  return (
    <Piece width={84}>
      <path
        className="pirate-blade"
        d="M19 3.6Q48 3.4 82 .8 68 8.4 46 8.5H19Z"
      />
      <path className="pirate-glint" d="M24 5.4Q46 5.2 66 3.7" />
      <path className="pirate-grip" d="M5.6 4.2H18V7.8H5.6Z" />
      <path
        className="pirate-binding"
        d="M8.6 4.6V7.4M11.6 4.6V7.4M14.6 4.6V7.4"
      />
      <path className="pirate-guard" d="M18.6 1.2V8.4M18.4 1.4Q8.6.4 4.4 4.2" />
      <circle className="pirate-brass" cx="3.8" cy="6" r="2.2" />
    </Piece>
  );
}

/** Three coins stacked on their sides and one leaning against them. */
function Doubloons() {
  return (
    <Piece width={28}>
      <path
        className="pirate-brass"
        d="M3.4 5.2H15V8.6H3.4ZM2.2 1.8H13.8V5.2H2.2Z"
      />
      <circle className="pirate-brass" cx="21.4" cy="5" r="3.6" />
      <path
        className="pirate-coin-star"
        d="M21.4 3.2V6.8M19.6 5H23.2M5 2.6V4.4M8 2.6V4.4M11 2.6V4.4M6.2 6V7.8M9.2 6V7.8M12.2 6V7.8"
      />
    </Piece>
  );
}

const PirateRim = trim("pirate", [Cutlass, Doubloons], "play-sill");

const lay = Array.from(
  { length: 16 },
  (_, index) => `M${4 + index * 5} 8.3 ${8 + index * 5} 4.1`,
).join("");

/** A short rope with whipped ends and one hitch, so every repeat is whole. */
function RopeLength() {
  return (
    <Piece width={90}>
      <path className="pirate-rope" d="M3 6.2H87" />
      <path className="pirate-strands" d={lay} />
      <path className="pirate-whipping" d="M3.6 4.4V8M86.4 4.4V8" />
      <path
        className="pirate-hitch-edge"
        d="M40.6 3V7.2M45 2.6V7.2M49.4 3V7.2"
      />
      <path className="pirate-hitch" d="M40.6 3V7.2M45 2.6V7.2M49.4 3V7.2" />
    </Piece>
  );
}

function Anchor() {
  return (
    <Piece width={16}>
      <path
        className="pirate-anchor"
        d="M8 3.2V8.2M5.2 4.2H10.8M2.6 5.4Q3.6 8.2 8 8.2T13.4 5.4"
      />
      <circle className="pirate-anchor" cx="8" cy="2" r="1.2" />
    </Piece>
  );
}

const PirateComposer = trim("pirate", [RopeLength, Anchor]);

function PortholeFrame() {
  return (
    <Frame palette="pirate">
      <rect
        className="pirate-ring"
        x="1.6"
        y="1.6"
        width="32.8"
        height="32.8"
        rx="12.4"
      />
      <rect
        className="pirate-ring-lip"
        x="3.2"
        y="3.2"
        width="29.6"
        height="29.6"
        rx="10.8"
      />
      <path
        className="pirate-rivets"
        d="M18 1.6h.01M18 34.4h.01M1.6 18h.01M34.4 18h.01M5.3 5.3h.01M30.7 5.3h.01M5.3 30.7h.01M30.7 30.7h.01"
      />
      <path className="pirate-waterline" d="M8 28.2q2.5-1.8 5 0t5 0 5 0 5 0" />
    </Frame>
  );
}

function SpyglassEmblem() {
  return (
    <Emblem palette="pirate">
      <g transform="translate(13.7 14.6) rotate(-40) scale(0.93)">
        <path
          className="pirate-tube-keyline"
          d="M-12.6-2.4H-6.6V-3.3H1V-4.6H11.4L13.6-1.6V1.6L11.4 4.6H1V3.3H-6.6V2.4H-12.6Z"
        />
        <path className="pirate-tube" d="M-12.6-2.4H-6V2.4H-12.6Z" />
        <path className="pirate-tube-wood" d="M-6.6-3.3H1.6V3.3H-6.6Z" />
        <path className="pirate-tube" d="M1-4.6H11.4V4.6H1Z" />
        <path className="pirate-tube-band" d="M3.6-4V4M-4.4-2.8V2.8" />
        <ellipse className="pirate-lens" cx="11.6" rx="2" ry="4.7" />
      </g>
      <path
        className="pirate-sparkle"
        d="M22.2 17.2Q22.5 20.5 25.6 20.8 22.5 21.1 22.2 24.4 21.9 21.1 18.8 20.8 21.9 20.5 22.2 17.2Z"
      />
    </Emblem>
  );
}

function Spyglass() {
  return (
    <Piece width={52}>
      <path className="pirate-tube" d="M2 4.2H15V8.4H2Z" />
      <path className="pirate-tube-wood" d="M14 3H31V8.5H14Z" />
      <path className="pirate-tube" d="M30 1.6H48V8.6H30Z" />
      <path className="pirate-tube-band" d="M33.6 2.2V8M44.4 2.2V8M17 3.6V8" />
      <ellipse className="pirate-lens" cx="48" cy="5.1" rx="1.5" ry="3.5" />
    </Piece>
  );
}

function MessageBottle() {
  return (
    <Piece width={36}>
      <path
        className="pirate-bottle"
        d="M4.4 1.6H19Q22 1.8 24 3.6H29V6.8H24Q22 8.5 19 8.6H4.4Q3 8.6 3 7.2V3Q3 1.6 4.4 1.6Z"
      />
      <path className="pirate-letter" d="M6.4 3.5H16.8V6.7H6.4Z" />
      <path className="pirate-grip" d="M29.2 3.2H32.8V7.2H29.2Z" />
    </Piece>
  );
}

const PirateToastRim = trim("pirate", [Spyglass, MessageBottle], "play-sill");

function KrakenCourtesy() {
  return (
    <>
      <g className="pirate-ship-path">
        <g className="pirate-bob">
          <path className="pirate-ship-mast" d="M20 23V3.6M29 22V8M33 21l5-3" />
          <g className="pirate-ship-sail">
            <path d="M18.6 5Q12 12 7 20q6-1.6 11.6.4ZM21.4 6Q28 10 27 19.6q-3-1-5.6 0ZM30 10q5 3 4.6 9-2.6-.8-4.6 0Z" />
          </g>
          <path className="pirate-red" d="m20 2.6-7 1.2 2 1.4-2 1.6 7-.8Z" />
          <path
            className="pirate-ship-hull"
            d="M4 20.5 9 22.5H33l3.5-1.5Q35 29.5 30 32H11Q5.5 28 4 20.5Z"
          />
          <path
            className="pirate-ship-plank"
            d="M8 25.4H33.5M12.5 28.4h.01M18 28.4h.01M23.5 28.4h.01M29 28.4h.01"
          />
        </g>
        <path className="pirate-ripple" d="M1 32.6q4-2.4 8 0t8 0 8 0 8 0 6-1" />
      </g>
      <g transform="translate(74.8 0)">
        <g className="pirate-rise">
          <g className="pirate-nudge">
            <path
              className="pirate-tentacle"
              d="M2 46C1 27 4 15 12 9 18 4.5 26 6 25.6 11.5 25 16 19 15.6 19.4 12 14.5 15 13 25 15 46Z"
            />
            <path
              className="pirate-suckers"
              d="M12 35.6h.01M11.3 30.4h.01M11.3 25.6h.01M11.9 21h.01M13.4 16.8h.01M16 13.2h.01M19.4 10.4h.01"
            />
          </g>
        </g>
        <path
          className="pirate-ripple pirate-swirl"
          d="M-4 32.8q3-2.2 6 0t6 0 6 0 6 0"
        />
      </g>
    </>
  );
}

const krakenCourtesy = scene(
  "pirate",
  "kraken-courtesy",
  12500,
  KrakenCourtesy,
);

const trail = "M8 26Q20 14 34 21T62 27 90 19 116 24Q128 29 145 27.3";

function BuriedTreasure() {
  const reveal = useId();
  return (
    <>
      <mask
        id={reveal}
        maskUnits="userSpaceOnUse"
        x="0"
        y="0"
        width="150"
        height="34"
      >
        <path className="pirate-reveal" pathLength="1" d={trail} />
      </mask>
      <path
        className="pirate-trail"
        pathLength="139"
        mask={`url(#${reveal})`}
        d={trail}
      />
      <path className="pirate-mark" d="m143.5 23 11 8.6m0-8.6-11 8.6" />
      <g className="pirate-chest">
        <g className="pirate-chest-lid">
          <path className="pirate-chest-box" d="M136 17q0-8 7-8h13q7 0 7 8Z" />
          <path
            className="pirate-chest-iron"
            d="M141 17q0-6.5 3-8M158 17q0-6.5-3-8"
          />
        </g>
        <path
          className="pirate-loot"
          d="M140 17.5Q142 11 146 13q3-5 6-1 5-3 7 5.5Z"
        />
        <path className="pirate-chest-box" d="M136 17H163V31H136Z" />
        <path
          className="pirate-chest-iron"
          d="M141 17V31M158 17V31M136 21.5H163"
        />
        <path className="pirate-brass" d="M147 18.8H152V24.2H147Z" />
      </g>
      <path
        className="pirate-rays"
        d="M138.5 7.5 134.5 4M146 6 145 2M154 6l1.5-4M161.5 7.5 165.5 4"
      />
      <g transform="translate(150 14)">
        <circle className="pirate-coin" r="2.8" />
      </g>
      <path
        className="pirate-mound"
        d="M128 34q5-5.5 11-3 5-3.5 11-1 7-2.5 11 1.2 7-1.5 11 2.8Z"
      />
      <path
        className="pirate-spray"
        d="m139 27-4-5m8 3-2-7m21 9 5-5m-9 3 2-7"
      />
      <g transform="translate(153 30)">
        <g className="pirate-shovel">
          <path className="pirate-shovel-handle" d="M0-6V-21.5M-3.2-21.5H3.2" />
          <path
            className="pirate-shovel-blade"
            d="M-3.8-8H3.8V-3.2Q3-.6 0 .8-3-.6-3.8-3.2Z"
          />
        </g>
      </g>
    </>
  );
}

const buriedTreasure = scene(
  "pirate",
  "buried-treasure",
  12500,
  BuriedTreasure,
);

/* Friday the 13th: superstition minding its own business under thin moonlight. */

const thirteenStars = [
  [1, 0.1, 8],
  [0, 0.6, 12],
  [1, 0.8, 17],
  [0, 0.15, 24],
  [0, 0.9, 33],
  [0, 0.4, 41],
  [1, 0.3, 58],
  [0, 0.75, 52],
  [1, 0.9, 63],
  [0, 0.2, 64],
  [1, 0.55, 71],
  [0, 0.65, 77],
  [1, 0.15, 82],
] as const;

function MoonlitMirror() {
  return (
    <span className="play-art play-atmosphere play-friday">
      <span className="friday-fog" />
      <span className="friday-fog friday-fog-high" />
      {thirteenStars.map(([side, across, top], index) => (
        <svg
          key={top}
          className={`play-lane friday-star ${index === 12 ? "friday-star-odd" : ""}`}
          style={lane(side, across, top, 5 + (index % 3) * 1.5, 9)}
          viewBox="0 0 8 8"
          aria-hidden="true"
          focusable="false"
        >
          <path d="M4 0Q4.3 3.7 8 4 4.3 4.3 4 8 3.7 4.3 0 4 3.7 3.7 4 0Z" />
        </svg>
      ))}
      <svg
        className="play-lane friday-glass"
        style={lane(1, 1, 24, 94, 1)}
        viewBox="0 0 94 140"
        aria-hidden="true"
        focusable="false"
      >
        <path
          className="friday-crack"
          d="M62 68 48 54 38 24 30 6M62 68 34 66 8 52M62 68 40 86 24 118M62 68 66 100 54 134M62 68 70 36 62 2M62 68 92 58M62 68 90 92M48 54 34 66M38 24 8 52M40 86 34 66M66 100 40 86"
        />
        <path className="friday-shard" d="M62 68 48 54 38 24 62 2 70 36Z" />
        <path
          className="friday-shard friday-shard-late"
          d="M34 66 8 52 38 24 48 54Z"
        />
        <path
          className="friday-shard friday-shard-last"
          d="M62 68 66 100 40 86Z"
        />
        <path
          className="friday-sliver"
          d="m4 70 9 3-6 9ZM12 96l6-5-1 11ZM6 32l8-2-3 6Z"
        />
      </svg>
    </span>
  );
}

function SleepingCat() {
  return (
    <Piece width={50}>
      <path className="friday-tail-edge" d="M9 7.6Q2.4 7.8 3 4.6" />
      <path className="friday-tail" d="M9 7.6Q2.4 7.8 3 4.6" />
      <g className="friday-breath">
        <path
          className="friday-cat"
          d="M6.4 8.5Q5.4 3.6 13.6 2 23 .4 30.6 3.2L31.6.8 34.6 2.5Q36.8 2 39 2.5L42 .8 42.8 4.2Q44.2 6.8 41.6 8.5Z"
        />
        <path className="friday-haunch" d="M13 8.2Q12 4.8 17.4 4.4" />
        <path
          className="friday-lids"
          d="M33.2 5.3q1.2 1.1 2.4 0M38 5.3q1.2 1.1 2.4 0"
        />
      </g>
    </Piece>
  );
}

/** Opened indoors, of course. */
function Umbrella() {
  return (
    <Piece width={30}>
      <path className="friday-shaft" d="M15 5V7.2Q15 8.5 16.6 8.5T18.2 7.4" />
      <path
        className="friday-canopy"
        d="M2 6Q4 1.2 15 1.2T28 6Q25.6 4.8 23.6 6 19.4 4.7 15 6 10.6 4.7 6.4 6 4.4 4.8 2 6Z"
      />
      <path
        className="friday-ribs"
        d="M15 1.6V5.4M11 1.9Q8 3.2 6.8 5.3M19 1.9Q22 3.2 23.2 5.3"
      />
    </Piece>
  );
}

const FridayRim = trim("friday", [SleepingCat, Umbrella], "play-sill");

/** An orchard ladder on its side. It tapers, so it does not read as a track. */
function FallenLadder() {
  return (
    <Piece width={86}>
      <path
        className="friday-rung"
        d="M9 2V8M18 2.4V8M27 2.8V8M36 3.2V8M45 3.6V8M54 4V8M72 4.7V8"
      />
      <path className="friday-ladder" d="M2 8H84M2 1.7 84 5.2" />
      <path className="friday-rung friday-rung-loose" d="M62 4.6 67.6 7.8" />
    </Piece>
  );
}

function SaltShaker() {
  return (
    <Piece width={38}>
      <path className="friday-shaker" d="M2 2.2H11.6V8.4H2Z" />
      <path
        className="friday-iron-fill"
        d="M11.6 2.2Q16.4 2.6 16.4 5.3T11.6 8.4Z"
      />
      <path className="friday-salt" d="M17.6 8.6Q21.6 5 26 6.6T34.6 8.6Z" />
      <path className="friday-grains" d="M19 5.2h.01M23.6 4.2h.01M29.6 5h.01" />
    </Piece>
  );
}

const FridayComposer = trim("friday", [FallenLadder, SaltShaker]);

function CrackedFrame() {
  return (
    <Frame palette="friday">
      <path
        className="friday-pane"
        d="M20 1.2H21.5Q34.8 1.2 34.8 14.5V17L28.4 13.4 26.4 9.4Z"
      />
      <rect
        className="friday-bevel"
        x="1.2"
        y="1.2"
        width="33.6"
        height="33.6"
        rx="12.8"
      />
      <path
        className="friday-bevel-inner"
        d="M3.8 23V14.5Q3.8 3.8 14.5 3.8H17M32.2 20V21.5Q32.2 32.2 21.5 32.2H13"
      />
      <path
        className="friday-crack"
        d="M31 5 26.4 9.4 28.4 13.4 34.8 17M26.4 9.4 20 1.4M28.4 13.4 28.2 18"
      />
    </Frame>
  );
}

const cloverLeaf =
  "M0 0C-4.4-.8-4.8-5-2.3-5.7-1-6 0-5 0-4.2 0-5 1-6 2.3-5.7 4.8-5 4.4-.8 0 0Z";
const cloverLeaves = [40, 130, 220, 310].map((turn) => (
  <path key={turn} d={cloverLeaf} transform={`rotate(${turn})`} />
));

const shoe = "M6.6 5Q2.2 16.4 7.4 20.8 14 25.6 20.6 20.8 25.8 16.4 21.4 5";

function HorseshoeEmblem() {
  return (
    <Emblem palette="friday">
      <g className="friday-horseshoe">
        <path className="friday-iron-edge" d={shoe} />
        <path className="friday-iron" d={shoe} />
        <path
          className="friday-iron-edge friday-heel"
          d="M4.6 4.6 8.8 5.8M23.4 4.6 19.2 5.8"
        />
        <path
          className="friday-nails"
          d="M5.7 10.2h.01M5.9 15h.01M8.8 19.5h.01M22.3 10.2h.01M22.1 15h.01M19.2 19.5h.01"
        />
      </g>
      <g
        className="friday-clover-green"
        transform="translate(14 11.4) scale(.62)"
      >
        {cloverLeaves}
      </g>
    </Emblem>
  );
}

function RimHorseshoe() {
  return (
    <Piece width={16}>
      <path
        className="friday-iron-edge friday-small"
        d="M4.6 1.9Q2.2 7.2 8 7.2T11.4 1.9"
      />
      <path
        className="friday-iron friday-small"
        d="M4.6 1.9Q2.2 7.2 8 7.2T11.4 1.9"
      />
    </Piece>
  );
}

function RimClover() {
  return (
    <Piece width={14}>
      <path className="friday-clover-stem" d="M7 4Q7.8 6.6 6.8 8.8" />
      <g className="friday-clover-green" transform="translate(7 4) scale(.6)">
        {cloverLeaves}
      </g>
    </Piece>
  );
}

const FridayToastRim = trim("friday", [RimHorseshoe, RimClover], "play-sill");

/** One leg in two strokes, so black fur keeps its moonlit edge. */
function CatLeg({ x, pair }: { x: number; pair: "a" | "b" }) {
  return (
    <g transform={`translate(${x} 22.4)`}>
      <g className={`friday-leg-${pair}`}>
        <path className="friday-leg-edge" d="M0-2V9.8H1.4" />
        <path className="friday-leg" d="M0-2V9.8H1.4" />
      </g>
    </g>
  );
}

function LadderCat() {
  return (
    <>
      <g className="friday-ladder-apex">
        <g className="friday-prop">
          <path className="friday-ladder" d="M0 0V30" />
        </g>
      </g>
      <g className="friday-cat-path">
        <g className="friday-tail-walk">
          <path
            className="friday-tail-edge"
            d="M8 17Q1.6 16.4 3 10 3.8 6.6 1.8 4.6"
          />
          <path
            className="friday-tail"
            d="M8 17Q1.6 16.4 3 10 3.8 6.6 1.8 4.6"
          />
        </g>
        <CatLeg x={12.5} pair="b" />
        <CatLeg x={24.5} pair="a" />
        <CatLeg x={9.5} pair="a" />
        <CatLeg x={27.5} pair="b" />
        <path
          className="friday-cat"
          d="M6 18.6Q6 13.4 12 13.2 20 12.4 27 13.2 31.6 14 31 19.4 30 23.8 25 24.2 17 22.8 11 24.2 6 23.6 6 18.6Z"
        />
      </g>
      <g className="friday-ladder-apex">
        <g className="friday-steps">
          <path className="friday-ladder" d="M0 0V30" />
          <path
            className="friday-rung"
            d="M0 9l4.8-2.8M0 14.5l4.8-2.8M0 20l4.8-2.8M0 25.5l4.8-2.8"
          />
        </g>
        <path className="friday-ladder" d="M-4.6 0H4.6" />
      </g>
      {/* The head stays above the near rail, so the eyes are never crossed. */}
      <g className="friday-cat-path">
        <g className="friday-look">
          <path
            className="friday-cat"
            d="M25.6 10.6 25.8 3.6 29.4 6.6Q31.4 6 33.4 6.6L37 3.6 37.2 10.6Q37.2 16.2 31.4 16.2T25.6 10.6Z"
          />
          <g className="friday-eyes">
            <path d="M27.6 10.4q1.5-2 3 0-1.5 1.4-3 0ZM32.6 10.4q1.5-2 3 0-1.5 1.4-3 0Z" />
          </g>
        </g>
      </g>
      <path
        className="friday-dust"
        d="M108 31.6h.01M112 29.6h.01M128 29.6h.01M132 31.6h.01"
      />
    </>
  );
}

const ladderCat = scene("friday", "cat-under-ladder", 12500, LadderCat);

/* The far shards leave first, so none of them overlap in flight. */
const mirrorShards = [
  {
    d: "M23 12 15.1 9A8 8 0 0 1 25.4 5.8Z",
    x: -24,
    y: 13.2,
    turn: -70,
    delay: 0.44,
  },
  {
    d: "M23 12 25.4 5.8A8 8 0 0 1 29.5 15.7Z",
    x: 26,
    y: 12.5,
    turn: 130,
    delay: 0.6,
  },
  {
    d: "M23 12 29.5 15.7A8 8 0 0 1 19.3 20.5Z",
    x: 46,
    y: 7.5,
    turn: -80,
    delay: 0.14,
  },
  {
    d: "M23 12 19.3 20.5A8 8 0 0 1 15.1 9Z",
    x: -44,
    y: 8.4,
    turn: 200,
    delay: 0,
  },
] as const;

function MendingMirror() {
  return (
    <>
      <g transform="translate(96 14.2) scale(1.15) translate(-22 -13)">
        <path
          className="friday-mirror-handle"
          d="M20.4 22H23.6L24.6 29.6Q22 30.8 19.4 29.6Z"
        />
        <circle className="friday-mirror-back" cx="22" cy="13" r="10" />
        {mirrorShards.map(({ d, x, y, turn, delay }) => (
          <path
            key={d}
            className="friday-mirror-shard"
            style={vars({
              "--play-x": `${x}px`,
              "--play-y": `${y}px`,
              "--play-turn": `${turn}deg`,
              "--play-delay": `${delay}s`,
            })}
            d={d}
          />
        ))}
        <path
          className="friday-mirror-crack"
          pathLength="1"
          d="M15.1 9 23 12l2.4-6.2M23 12l6.5 3.7M23 12l-3.7 8.5"
        />
        <g className="friday-reflection">
          <g
            className="friday-clover-green"
            transform="translate(22 13.4) scale(1.06)"
          >
            {cloverLeaves}
          </g>
        </g>
        <path className="friday-mirror-sheen" d="m17 15 7-7m-4 10 8-8" />
      </g>
      <path
        className="friday-clover-stem friday-sprout"
        pathLength="1"
        d="M176 34Q178.4 27 176 17"
      />
      <g transform="translate(176 14.4)">
        <g className="friday-clover-head">
          <g className="friday-clover-green" transform="scale(1.5)">
            {cloverLeaves}
          </g>
        </g>
      </g>
    </>
  );
}

const mendingMirror = scene("friday", "mending-mirror", 12000, MendingMirror);

/* Stage does not change these one-day events: automatic and manual selection
   both resolve to the same stable celebration artwork. */
const aprilFools: SeasonalVisuals = {
  Atmosphere: FoolsAtmosphere,
  ornaments: {
    composer: FoolsComposer,
    "sidebar-rim": FoolsRim,
    "chat-rim": FoolsRim,
    avatar: CrookedFrame,
    "toast-rim": FoolsToastRim,
    "toast-emblem": BlowerEmblem,
  },
  scenes: [springCan, stowawayFish],
};

const pirateDay: SeasonalVisuals = {
  Atmosphere: SeaChart,
  ornaments: {
    composer: PirateComposer,
    "sidebar-rim": PirateRim,
    "chat-rim": PirateRim,
    avatar: PortholeFrame,
    "toast-rim": PirateToastRim,
    "toast-emblem": SpyglassEmblem,
  },
  scenes: [krakenCourtesy, buriedTreasure],
};

const fridayThe13th: SeasonalVisuals = {
  Atmosphere: MoonlitMirror,
  ornaments: {
    composer: FridayComposer,
    "sidebar-rim": FridayRim,
    "chat-rim": FridayRim,
    avatar: CrackedFrame,
    "toast-rim": FridayToastRim,
    "toast-emblem": HorseshoeEmblem,
  },
  scenes: [ladderCat, mendingMirror],
};

export const play: Readonly<Record<PlayEventId, SeasonalVisualTheme>> = {
  "april-fools": () => aprilFools,
  "talk-like-a-pirate-day": () => pirateDay,
  "friday-the-13th": () => fridayThe13th,
};
