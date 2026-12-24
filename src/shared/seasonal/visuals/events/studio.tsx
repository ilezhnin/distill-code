import type { ComponentType, CSSProperties, ReactNode } from "react";
import type { SeasonalEventId } from "../../calendar";
import type { SeasonalVisualTheme, SeasonalVisuals } from "../theme";
import "./studio.css";

function vars(values: Record<`--${string}`, string | number>) {
  return values as CSSProperties;
}

type Family = "code" | "flock";

/** The longest run each surface can show, in pixels. */
const runLength = { sidebar: 640, chat: 2200, composer: 1000, toast: 640 };

/** Repeats a 9px-high motif. Only whole motifs show, centred on the edge.
 * Rims meet their surface at y=8 and the composer at y=9. */
function run(
  family: Family,
  surface: keyof typeof runLength,
  width: number,
  Motif: ComponentType,
) {
  const keys = Array.from(
    { length: Math.ceil(runLength[surface] / width) },
    (_, index) => `${surface}-${index}`,
  );
  return function Run() {
    return (
      <span className={`studio-art studio-${family} studio-run`}>
        {keys.map((key) => (
          <svg
            key={key}
            viewBox={`0 0 ${width} 9`}
            width={width}
            aria-hidden="true"
            focusable="false"
          >
            <Motif />
          </svg>
        ))}
      </span>
    );
  };
}

function Emblem({ family, children }: { family: Family; children: ReactNode }) {
  return (
    <span className={`studio-art studio-${family} studio-emblem`}>
      <svg viewBox="0 0 28 28" aria-hidden="true" focusable="false">
        {children}
      </svg>
    </span>
  );
}

/** Every scene runs this long. `--studio-run` in studio.css is the same value,
 * so keyframes, exit fade and composer trim follow the clock of the director. */
const sceneMs = 12_000;

/** Scenes are drawn 1:1 in the 34px ledge and stand on its lower edge. */
function Stage({ family, children }: { family: Family; children: ReactNode }) {
  return (
    <svg
      className={`studio-art studio-${family} studio-scene`}
      viewBox="0 0 240 34"
      aria-hidden="true"
      focusable="false"
    >
      <g className="studio-life">{children}</g>
    </svg>
  );
}

/* Programmers' Day: punched tape, copper traces and day 256 as a carried bit. */

const chads = Array.from({ length: 16 }, (_, index) => ({
  key: `chad-${index}`,
  far: index % 3 === 0,
  style: {
    left: `${(index * 41 + 5) % 100}%`,
    top: `${(index * 59 + 13) % 100}%`,
    animationDelay: `-${(index * 2.7).toFixed(1)}s`,
    animationDuration: `${15 + (index % 5) * 2.5}s`,
  } satisfies CSSProperties,
}));

const boardTraces = [
  "M0 18H34L50 34V62L62 74H96",
  "M0 32H27L38 43V78L54 94H78",
  "M0 46H18L26 54V108",
  "M58 0V20L74 36H112",
];

function BoardCorner({ className }: { className: string }) {
  return (
    <svg
      className={`studio-board ${className}`}
      viewBox="0 0 120 112"
      aria-hidden="true"
      focusable="false"
    >
      {boardTraces.map((d) => (
        <path key={d} d={d} />
      ))}
      {boardTraces.slice(0, 2).map((d) => (
        <path key={d} className="studio-board-pulse" pathLength="100" d={d} />
      ))}
      <path
        className="studio-board-vias"
        d="M99 71.5a2.5 2.5 0 1 1-.1 0ZM81 91.5a2.5 2.5 0 1 1-.1 0ZM115 33.5a2.5 2.5 0 1 1-.1 0Z"
      />
    </svg>
  );
}

function MachineRoom() {
  return (
    <span className="studio-art studio-code studio-atmosphere">
      <span className="studio-drift">
        <BoardCorner className="studio-board-low" />
        <BoardCorner className="studio-board-high" />
        {chads.map(({ key, far, style }) => (
          <i
            key={key}
            className={far ? "studio-chad studio-chad-far" : "studio-chad"}
            style={style}
          />
        ))}
      </span>
    </span>
  );
}

/** Two tracks of holes, eight columns to a repeat. */
const punches = [
  [3, 3.2],
  [3, 5.7],
  [12, 5.7],
  [21, 3.2],
  [30, 3.2],
  [30, 5.7],
  [48, 3.2],
  [57, 5.7],
  [66, 3.2],
]
  .map(([x, y]) => `M${x} ${y}h3.6v1.6h-3.6Z`)
  .join("");

const tapeRepeats = Array.from({ length: 8 }, (_, index) => `tape-${index}`);

function PunchedTape() {
  return (
    <span className="studio-art studio-code studio-composer">
      <span className="studio-tape">
        <svg viewBox="0 0 14 9" width="14" aria-hidden="true" focusable="false">
          <path className="studio-tape-body" d="M5 1.5H14V8.5H5Z" />
          <path className="studio-tape-edge" d="M5 1.5H14M5 8.5H14" />
          <circle className="studio-tape-roll" cx="4.9" cy="4.9" r="4" />
          <path className="studio-tape-edge" d="M5 2.9a1.8 1.8 0 1 1-1.8 1.8" />
        </svg>
        {tapeRepeats.map((key) => (
          <svg
            key={key}
            viewBox="0 0 72 9"
            width="72"
            aria-hidden="true"
            focusable="false"
          >
            <path className="studio-tape-body" d="M0 1.5H72V8.5H0Z" />
            <path className="studio-tape-edge" d="M0 1.5H72M0 8.5H72" />
            <path className="studio-tape-punch" d={punches} />
          </svg>
        ))}
      </span>
    </span>
  );
}

/** A populated board edge: chip, lit diode, resistor and capacitor. */
function BoardMotif() {
  return (
    <>
      <path
        className="studio-lead-out"
        d="M12 5.6V8M17 5.6V8M22 5.6V8M27 5.6V8M32 5.6V8M46.8 6V8M49.4 6V8M59.5 4.4H57.4V8M71.5 4.4h2.1V8M83.6 6.4V8M86.6 6.4V8"
      />
      <path className="studio-solder" d="M0 8.2H96" />
      <path
        className="studio-chip"
        d="M8.4 1.3H35.6V5.7H8.4V4.7a1.2 1.2 0 0 0 0-2.4Z"
      />
      <path className="studio-chip-print" d="M15 3.5H25M28 3.5h3" />
      <path
        className="studio-lit"
        d="M45.4 5.2V3.6a2.7 2.7 0 0 1 5.4 0v1.6h.8v1h-7v-1Z"
      />
      <path
        className="studio-resistor"
        d="M59.5 3.6q0-1.4 1.6-1.4 1 0 1.8.6h5.2q.8-.6 1.8-.6 1.6 0 1.6 1.4v1.6q0 1.4-1.6 1.4-1 0-1.8-.6h-5.2q-.8.6-1.8.6-1.6 0-1.6-1.4Z"
      />
      <path className="studio-band" d="M63.6 2.9v3" />
      <path className="studio-band studio-band-two" d="M66 2.9v3" />
      <path className="studio-band" d="M68.3 2.9v3" />
      <path className="studio-can" d="M81.6 1h7v5.6h-7Z" />
      <path className="studio-chip-print" d="M86.8 1.8v4" />
    </>
  );
}

/** The bends follow the avatar's own corner radius, so its clip cannot cut them. */
function BracketFrame() {
  return (
    <span className="studio-art studio-code studio-frame">
      <span className="studio-bracket" />
      <svg viewBox="0 0 40 40" aria-hidden="true" focusable="false">
        <path className="studio-frame-fine" d="M32 9.8V15M8 30.2V25" />
        <circle className="studio-frame-via" cx="32" cy="8" r="1.8" />
        <circle className="studio-frame-via" cx="8" cy="32" r="1.8" />
      </svg>
    </span>
  );
}

const byte = [0, 1, 2, 3, 4, 5, 6, 7];

/** One byte of lamps switching on in place order. */
function ByteMotif() {
  return (
    <>
      <path className="studio-solder" d="M0 8.2H84" />
      {byte.map((bit) => (
        <g key={bit} transform={`translate(${7 + bit * 10} 0)`}>
          <path
            className="studio-glass"
            d="M-2.6 6.2V3.6a2.6 2.6 0 0 1 5.2 0v2.6Z"
          />
          <path
            className="studio-lit studio-toast-lit"
            style={vars({ "--studio-at": `${250 + bit * 110}ms` })}
            d="M-2.6 6.2V3.6a2.6 2.6 0 0 1 5.2 0v2.6Z"
          />
          <path className="studio-socket" d="M-2.2 6h4.4v2.2h-4.4Z" />
        </g>
      ))}
    </>
  );
}

function ChipEmblem() {
  return (
    <Emblem family="code">
      <path
        className="studio-emblem-pins"
        d="M9.5 7V3M14 7V3M18.5 7V3M9.5 25v-4M14 25v-4M18.5 25v-4M7 9.5H3M7 14H3M7 18.5H3M25 9.5h-4M25 14h-4M25 18.5h-4"
      />
      <rect
        className="studio-emblem-chip"
        x="6.2"
        y="6.2"
        width="15.6"
        height="15.6"
        rx="2.6"
      />
      <circle className="studio-lit" cx="14" cy="14" r="4.4" />
      <path className="studio-emblem-one" d="m12.6 12.6 1.7-1.2v5.2" />
    </Emblem>
  );
}

const bulb = "M-4 0c0-2-1.2-2.8-1.2-5a5.2 5.2 0 0 1 10.4 0c0 2.2-1.2 3-1.2 5Z";

/** Eight lamps in place order. The beetle keeps the third one dark. */
const lamps = byte.map((bit) => ({
  bit,
  x: 206 - bit * 19,
  on: bit === 2 ? 5450 : 800 + bit * 220,
  off: 7300 + bit * 150,
}));

function Lamp({ on, off }: { on: number; off?: number }) {
  return (
    <>
      <path className="studio-glass" d={bulb} />
      <path className="studio-filament" d="M-1.6 0v-3.6l1.6-1.6 1.6 1.6V0" />
      <g
        className={off === undefined ? undefined : "studio-lamp-off"}
        style={vars({ "--studio-at": `${off ?? 0}ms` })}
      >
        <g
          className="studio-lamp-on"
          style={vars({ "--studio-at": `${on}ms` })}
        >
          <circle className="studio-halo" cy="-5" r="7.6" />
          <path className="studio-lit" d={bulb} />
          <path className="studio-shine" d="M-2.6-6q.5-2 2.3-2.5" />
        </g>
      </g>
      <path className="studio-socket" d="M-4 0h8v1.4l-1 1.4h-6l-1-1.4Z" />
    </>
  );
}

/** A beetle stalls the count at 255. Once it leaves, the carry lights bit nine. */
function CarryScene() {
  return (
    <Stage family="code">
      <path className="studio-rail" d="M14 32.9H226" />
      {lamps.map(({ bit, x, on, off }) => (
        <g key={bit} transform={`translate(${x} 29) scale(1.15)`}>
          <Lamp on={on} off={off} />
        </g>
      ))}
      <circle className="studio-carry" cx="206" cy="31" r="2.3" />
      <g transform="translate(36 27.9) scale(1.6)">
        <path
          className="studio-ninth-rays"
          d="M-7.6-5h-2.6M7.6-5h2.6M-5.4-10.6l-1.8-2M5.4-10.6l1.8-2M0-12.8v-2.6"
        />
        <Lamp on={8500} />
      </g>
      <g transform="translate(168 17.2)">
        <g className="studio-beetle">
          <g className="studio-beetle-fidget">
            <path
              className="studio-beetle-leg"
              d="M-3-.5-4 1M0-.5V1M3-.5 4 1M6.4-3.2q1-2.4 2.8-2.2M5.8-3.6q0-2.4 1.6-3"
            />
            <path
              className="studio-beetle-wing"
              d="M2.6-4Q-4.6-11.4-9.4-8.2q0 3.4 12 4.2Z"
            />
            <path
              className="studio-beetle-belly"
              d="M-5.4-.5Q-5-3 3-3.4 5-2 4.6-.5Z"
            />
            <path
              className="studio-beetle-shell"
              d="M-6-.7C-5.8-6.6 3-7.6 4.2-.7Z"
            />
            <circle className="studio-beetle-spot" cx="-2.4" cy="-3" r="1" />
            <circle className="studio-beetle-spot" cx="1.2" cy="-3.4" r=".8" />
            <path
              className="studio-beetle-belly"
              d="M4-.7V-4q3.4-.4 3.5 2 0 1.3-1.4 1.3Z"
            />
          </g>
        </g>
      </g>
    </Stage>
  );
}

/** Listening duck, tangled thread: two patient tugs and the signal gets through. */
function DuckScene() {
  return (
    <Stage family="code">
      <path className="studio-rail" d="M14 32.9H226" />
      <path
        className="studio-thread"
        d="M60 19C82 19 92 19 108 19S138 19 148 19 166 19 174 19 192 19 207 19"
      />
      <path className="studio-thread-signal" pathLength="100" d="M60 19H207" />
      <g transform="translate(213 19)">
        <circle className="studio-halo studio-plug-halo" r="9" />
        <path
          className="studio-plug-rays"
          d="M0-9.4v-3M-6.6-6.6l-2-2.2M6.6-6.6l2-2.2"
        />
        <path className="studio-plug" d="M-6-1.4h2v2.8h-2ZM0 6v7.4M-4 13.4h8" />
        <circle className="studio-glass" r="5.4" />
        <circle className="studio-plug-lit" r="5.4" />
      </g>
      <g transform="translate(42 32.6) scale(1.08)">
        <g className="studio-duck">
          <path
            className="studio-duck-body"
            d="M-19-14q3 3 7 2.4C-9-14-4-14.5-1-13c5 2.4 11 .6 11 5.5C10-2.5 5 0-3 0-13 0-19-5-19-14Z"
          />
          <path
            className="studio-duck-wing"
            d="M-10-8q6-3 11 0-1 5-6 5-4-.6-5-5Z"
          />
          <g className="studio-duck-head">
            <path
              className="studio-duck-bill"
              d="M11.5-15.5q3 .2 5.5 2.7-2.5 2-6 1.3Z"
            />
            <circle className="studio-duck-body" cx="5" cy="-15.5" r="8" />
            <path
              className="studio-duck-tuft"
              d="M2-23q-1-3-4-3M4-23.4q.4-2.6-1.2-4"
            />
            <circle className="studio-duck-glass" cx="8.4" cy="-16.6" r="3" />
            <path className="studio-duck-temple" d="M5.4-16.8-1.8-17.8" />
            <circle className="studio-duck-eye" cx="8.8" cy="-16.5" r="1.2" />
          </g>
        </g>
      </g>
      <path className="studio-duck-hum" d="M66 9q3-2 3-5M70 11q5-2 5.5-7" />
    </Stage>
  );
}

const programmersDay: SeasonalVisuals = {
  Atmosphere: MachineRoom,
  ornaments: {
    composer: PunchedTape,
    avatar: BracketFrame,
    "sidebar-rim": run("code", "sidebar", 96, BoardMotif),
    "chat-rim": run("code", "chat", 96, BoardMotif),
    "toast-rim": run("code", "toast", 84, ByteMotif),
    "toast-emblem": ChipEmblem,
  },
  scenes: [
    { id: "carry-the-one", durationMs: sceneMs, Art: CarryScene },
    { id: "duck-untangles", durationMs: sceneMs, Art: DuckScene },
  ],
};

/* Flock anniversary: Flock's own dart birds gather, celebrate and fly as one. */

/** Dart bird from the Flock mark, centered and heading up to the right. */
const dart = "M7-4.6-7-1.8-2 .9-2.3 6.6Z";

const skeins = [
  { top: "14%", size: 74, duration: 88, delay: 21 },
  { top: "43%", size: 46, duration: 124, delay: 88 },
  { top: "71%", size: 58, duration: 104, delay: 60 },
];

const formation = [
  { x: 60, y: 14, lead: true },
  { x: 42, y: 13 },
  { x: 24, y: 11 },
  { x: 53, y: 30 },
  { x: 46, y: 46 },
];

const plumes = Array.from({ length: 9 }, (_, index) => ({
  key: `plume-${index}`,
  style: {
    left: `${(index * 47 + 9) % 100}%`,
    top: `${(index * 31 + 6) % 100}%`,
    width: 9 + (index % 3) * 3,
    animationDelay: `-${(index * 4.3).toFixed(1)}s`,
    animationDuration: `${21 + (index % 4) * 4}s`,
  } satisfies CSSProperties,
}));

function Feather() {
  return (
    <>
      <path
        className="studio-feather-vane"
        d="M2 12C1 6 6 1 14 1c-1 3-2 4-3.5 5L9 6.2l.8 1.2C8 10 5 11.5 2 12Z"
      />
      <path className="studio-feather-quill" d="M.8 13.5Q5 8 11.5 3" />
    </>
  );
}

function OpenSky() {
  return (
    <span className="studio-art studio-flock studio-atmosphere">
      <span className="studio-drift">
        {skeins.map(({ top, size, duration, delay }) => (
          <span
            key={top}
            className="studio-skein"
            style={{
              top,
              animationDuration: `${duration}s`,
              animationDelay: `-${delay}s`,
            }}
          >
            <svg
              viewBox="12 4 60 52"
              width={size}
              aria-hidden="true"
              focusable="false"
            >
              {formation.map(({ x, y, lead }) => (
                <path
                  key={x}
                  className={lead ? "studio-lead" : "studio-bird"}
                  transform={`translate(${x} ${y})`}
                  d={dart}
                />
              ))}
            </svg>
          </span>
        ))}
        {plumes.map(({ key, style }) => (
          <svg
            key={key}
            className="studio-plume"
            viewBox="0 0 15 14"
            style={style}
            aria-hidden="true"
            focusable="false"
          >
            <Feather />
          </svg>
        ))}
      </span>
    </span>
  );
}

/** Flags on a line between two posts that stand on the composer. */
const flags = [
  { x: 9, y: 1.6 },
  { x: 23.5, y: 2.3, lead: true },
  { x: 38, y: 2.7 },
  { x: 52.5, y: 2.8 },
  { x: 67, y: 2.7, lead: true },
  { x: 81.5, y: 2.3 },
  { x: 96, y: 1.6 },
];

function BuntingMotif() {
  return (
    <>
      <path
        className="studio-wire"
        d="M.7 9V.6M104.3 9V.6M.7 1Q52.5 4.6 104.3 1"
      />
      {flags.map(({ x, y, lead }) => (
        <path
          key={x}
          className={lead ? "studio-lead" : "studio-bird"}
          transform={`translate(${x} ${y})`}
          d="M-3.4 0H3.4L0 5.4Z"
        />
      ))}
    </>
  );
}

const BuntingRun = run("flock", "composer", 105, BuntingMotif);

function Bunting() {
  return (
    <span className="studio-composer">
      <BuntingRun />
    </span>
  );
}

const perched =
  "M-6.5-2.6-11-.2l4.8-.3C-5 1-3.2 1.6-.8 1.4 2.6 1.2 4.2-1 4.2-4L6.8-5 4-6.2C2.8-8.2-.4-8-1-5.6-1.5-4-4-3.8-6.5-2.6Z";

/** Two pairs leave room around the leader; every bird keeps its own outline. */
const rimPerches = [
  { x: 15 },
  { x: 34 },
  { x: 60, lead: true },
  { x: 86 },
  { x: 105 },
];

function PerchMotif() {
  return (
    <>
      <path className="studio-perch" d="M0 8.2H120" />
      {rimPerches.map(({ x, lead }) => (
        <path
          key={x}
          className={lead ? "studio-lead" : "studio-bird"}
          transform={`translate(${x} 6.7) scale(.78)`}
          d={perched}
        />
      ))}
    </>
  );
}

function PlumeFrame() {
  return (
    <span className="studio-art studio-flock studio-frame studio-frame-ring">
      <svg viewBox="0 0 40 40" aria-hidden="true" focusable="false">
        <g transform="translate(26 4) scale(.66)">
          <Feather />
        </g>
        <path
          className="studio-bird"
          transform="translate(11.4 31.4) scale(.6)"
          d={dart}
        />
        <path
          className="studio-lead"
          transform="translate(23 33.6) scale(.6)"
          d={dart}
        />
      </svg>
    </span>
  );
}

/** The leader tows a folded ribbon along the edge. */
function RibbonMotif() {
  return (
    <>
      <path className="studio-perch" d="M0 8.4H82" />
      {[0, 28].map((x) => (
        <g key={x} transform={`translate(${x} 0)`}>
          <path
            className="studio-ribbon-back"
            d="M14 1.6C20 1.6 22 8.4 28 8.4h6C28 8.4 26 1.6 20 1.6Z"
          />
          <path
            className="studio-bird"
            d="M0 8.4C6 8.4 8 1.6 14 1.6h6C14 1.6 12 8.4 6 8.4Z"
          />
        </g>
      ))}
      <path
        className="studio-lead"
        transform="translate(73 4.2) scale(.62)"
        d={dart}
      />
    </>
  );
}

function FlockEmblem() {
  return (
    <Emblem family="flock">
      <path
        className="studio-bird"
        transform="translate(7.9 14.6) scale(.76)"
        d={dart}
      />
      <path
        className="studio-bird"
        transform="translate(17.4 21.4) scale(.76)"
        d={dart}
      />
      <path
        className="studio-lead"
        transform="translate(18.2 8) scale(1.08)"
        d={dart}
      />
    </Emblem>
  );
}

/** Four birds share a wire, shuffle over for the latecomer, then form up in a
 * line behind it. The leader clears the others before they take off. */
const roost = [
  { perch: 62, shuffle: 12, land: 300, leave: 8700, form: [134, 16] },
  { perch: 90, shuffle: 12, land: 950, leave: 8500, form: [152, 13.5] },
  { perch: 150, shuffle: -12, land: 1600, leave: 8300, form: [170, 11] },
  { perch: 178, shuffle: -12, land: 2250, leave: 8100, form: [188, 8.5] },
  {
    perch: 120,
    shuffle: 0,
    land: 4400,
    leave: 6650,
    form: [206, 6.4],
    lead: true,
  },
];

function RoostScene() {
  return (
    <Stage family="flock">
      <path className="studio-wire" d="M16 23Q120 31 224 23" />
      <path
        className="studio-post"
        d="M16 16.5V34M224 16.5V34M12.5 20h7M220.5 20h7"
      />
      {roost.map(({ perch, shuffle, land, leave, form, lead }, index) => {
        const tone = lead ? "studio-lead" : "studio-bird";
        const y = 24.3 - ((perch - 120) / 104) ** 2 * 4;
        return (
          <g
            key={perch}
            transform={`translate(${perch} ${y.toFixed(1)})`}
            style={vars({
              "--studio-land": `${land}ms`,
              "--studio-leave": `${leave}ms`,
              "--studio-shuffle": `${shuffle}px`,
              "--studio-form-x": `${form[0] - perch}px`,
              "--studio-form-y": `${(form[1] - y).toFixed(1)}px`,
              "--studio-from-x": `${-26 - index * 4}px`,
            })}
          >
            <g className="studio-shuffle">
              <g className="studio-perched-in">
                <g className="studio-perched-out">
                  <g transform="scale(1.15)">
                    <path className={tone} d={perched} />
                    <path className="studio-bird-eye" d="M1.6-5.6h.1" />
                    <path
                      className="studio-bird-foot"
                      d="M-1.5 1.3v1.1M.6 1.2v1.2"
                    />
                  </g>
                </g>
              </g>
              <path className={`studio-arrive ${tone}`} d={dart} />
            </g>
            <g className="studio-glide">
              <path className={`studio-depart ${tone}`} d={dart} />
            </g>
          </g>
        );
      })}
    </Stage>
  );
}

const pennants = [
  { x: 30, y: 22 },
  { x: 43, y: 23.6, lead: true },
  { x: 56, y: 23.6 },
  { x: 68, y: 22.1, lead: true },
];
/** The left feathers fall once the candle is lit, the right ones after the
 * courier has passed. All of them settle above the garland. */
const crumbs = [
  { x: -74, y: 4.4, delay: 5900 },
  { x: -54, y: 4, delay: 6400 },
  { x: -34, y: 4, delay: 6100 },
  { x: 24, y: 4, delay: 7700 },
  { x: 45, y: 4, delay: 8100 },
  { x: 66, y: 4.4, delay: 7900 },
];

function Garland({ side }: { side: "left" | "right" }) {
  return (
    <g transform={side === "left" ? "scale(-1 1)" : undefined}>
      <g className="studio-garland">
        <path className="studio-wire" d="M17 19Q50 29 81 18" />
        {pennants.map(({ x, y, lead }) => (
          <path
            key={x}
            className={lead ? "studio-lead" : "studio-bird"}
            transform={`translate(${x} ${y})`}
            d="M-3.6-.4 3.6-.6.2 6Z"
          />
        ))}
      </g>
      <g className="studio-garland-bird">
        <path
          className="studio-bird"
          transform="translate(87 16.8) scale(.86)"
          d={dart}
        />
      </g>
    </g>
  );
}

/** Two birds draw the garland open; the leader brings the spark for the candle. */
function CandleScene() {
  return (
    <Stage family="flock">
      <g transform="translate(120 0)">
        <Garland side="left" />
        <Garland side="right" />
        <g className="studio-courier">
          <g transform="scale(.85)">
            <path className="studio-lead" d={dart} />
            <circle className="studio-spark" cx="8.5" cy="-5.2" r="1.7" />
          </g>
        </g>
        <g className="studio-cake">
          <path className="studio-cake-base" d="M-16 22h32v9.5h-32Z" />
          <path className="studio-cake-layer" d="M-16 27h32" />
          <path
            className="studio-icing"
            d="M-17 23q0-4 4-4h26q4 0 4 4 0 2.5-2.2 2.5T12.5 23q-.4 3.5-2.8 3.5T7 23q-.4 2.3-2.4 2.3T2.3 23Q2 27-.4 27t-2.5-4q-.3 2.5-2.5 2.5T-7.8 23q-.4 3.6-2.5 3.6T-12.5 23q-.3 2.5-2.4 2.5T-17 23Z"
          />
          <path className="studio-plate" d="M-22 32.4h44" />
          <path className="studio-candle" d="M-1.5 11.5h3V19h-3Z" />
          <path
            className="studio-candle-stripe"
            d="m-1.5 14.5 3-1.5m-3 4.5 3-1.5"
          />
          <path className="studio-wick" d="M0 11.5V9.8" />
          <circle className="studio-halo studio-candle-halo" cy="7.6" r="6.3" />
          <g transform="translate(0 10.6) scale(1.15)">
            <path
              className="studio-flame"
              d="M0 0C-3-.6-2.8-3.6-.4-7 0-5 2.8-4 2.4-1.6 2-.3 1 0 0 0Z"
            />
          </g>
          <path
            className="studio-smoke"
            d="M0 10C-3 8 3 7.2-.5 5.6S1.4 3.8 0 3"
          />
        </g>
        {crumbs.map(({ x, y, delay }) => (
          <g key={x} transform={`translate(${x} ${y}) scale(.5)`}>
            <g
              className="studio-confetti"
              style={vars({ "--studio-at": `${delay}ms` })}
            >
              <Feather />
            </g>
          </g>
        ))}
      </g>
    </Stage>
  );
}

const flockAnniversary: SeasonalVisuals = {
  Atmosphere: OpenSky,
  ornaments: {
    composer: Bunting,
    avatar: PlumeFrame,
    "sidebar-rim": run("flock", "sidebar", 120, PerchMotif),
    "chat-rim": run("flock", "chat", 120, PerchMotif),
    "toast-rim": run("flock", "toast", 82, RibbonMotif),
    "toast-emblem": FlockEmblem,
  },
  scenes: [
    { id: "room-on-the-wire", durationMs: sceneMs, Art: RoostScene },
    { id: "candle-courier", durationMs: sceneMs, Art: CandleScene },
  ],
};

/** Automatic and manual selection share one look, whatever the calendar stage. */
export const studio = {
  "programmers-day": () => programmersDay,
  "flock-anniversary": () => flockAnniversary,
} satisfies Partial<Record<SeasonalEventId, SeasonalVisualTheme>>;
