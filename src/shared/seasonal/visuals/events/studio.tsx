import type { CSSProperties } from "react";
import type { SeasonalEventId } from "../../calendar";
import type { SeasonalVisualTheme, SeasonalVisuals } from "../theme";
import "./studio.css";

function vars(values: Record<`--${string}`, string | number>) {
  return values as CSSProperties;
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
  );
}

function PunchedTape() {
  return (
    <span className="studio-art studio-code studio-trim">
      <span className="studio-tape" />
      <svg
        className="studio-tape-curl"
        viewBox="0 0 10 7"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M5.6 3.2A1.2 1.2 0 1 1 3.6 4.4 2.6 2.6 0 0 1 8.8 3.8 2.8 2.8 0 0 1 6.2 6.5" />
      </svg>
    </span>
  );
}

function ChipLedge() {
  return (
    <span className="studio-art studio-code studio-trim studio-ledge">
      <svg viewBox="0 0 96 7" aria-hidden="true" focusable="false">
        <path d="M0 6h12l3-3h9M52 3h9l3 3h32M52 5h5l2 1.5M70 6l3-3h8" />
        <path
          className="studio-chip"
          d="M27 1.2h22v4.4H27V4.4a1 1 0 0 0 0-2Z"
        />
        <path d="M30 1.2V.2M35 1.2V.2M40 1.2V.2M45 1.2V.2M30 5.6v1M35 5.6v1M40 5.6v1M45 5.6v1" />
        <circle className="studio-chip-lamp" cx="83" cy="3" r="1.3" />
      </svg>
    </span>
  );
}

function BracketFrame() {
  return (
    <span className="studio-art studio-code studio-frame">
      <svg viewBox="0 0 40 40" aria-hidden="true" focusable="false">
        <path d="M13 1.2H5Q1.2 1.2 1.2 5v8M27 38.8h8q3.8 0 3.8-3.8v-8" />
        <path className="studio-frame-fine" d="M38.8 21v-9l-4-4M1.2 19v9l4 4" />
        <path
          className="studio-frame-via"
          d="M34 5.6a1.5 1.5 0 1 1-.1 0ZM6 31.4a1.5 1.5 0 1 1-.1 0Z"
        />
      </svg>
    </span>
  );
}

const toastBits = [0, 1, 2, 3, 4, 5, 6, 7];

function LampToast() {
  return (
    <span className="studio-art studio-code studio-trim studio-toast">
      <svg viewBox="0 0 74 7" aria-hidden="true" focusable="false">
        <path d="M0 5.8h74" />
        {toastBits.map((bit) => (
          <g key={bit} transform={`translate(${6 + bit * 8} 5)`}>
            <path
              className="studio-glass"
              d="M-1.8 0v-1.8a1.8 1.8 0 0 1 3.6 0V0Z"
            />
            <path
              className="studio-toast-lit"
              style={vars({ "--studio-at": `${250 + bit * 110}ms` })}
              d="M-1.8 0v-1.8a1.8 1.8 0 0 1 3.6 0V0Z"
            />
          </g>
        ))}
      </svg>
    </span>
  );
}

const bulb = "M-4 0c0-2-1.2-2.8-1.2-5a5.2 5.2 0 0 1 10.4 0c0 2.2-1.2 3-1.2 5Z";

/** Eight lamps in place order. The beetle keeps the third one dark. */
const lamps = [0, 1, 2, 3, 4, 5, 6, 7].map((bit) => ({
  bit,
  x: 144 - bit * 14,
  on: bit === 2 ? 4350 : 1100 + bit * 170,
  off: 5450 + bit * 130,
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
          <circle className="studio-halo" cy="-5" r="8" />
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
    <svg
      className="studio-art studio-code studio-scene"
      viewBox="0 0 168 34"
      aria-hidden="true"
      focusable="false"
    >
      <path className="studio-rail" d="M6 30.5h154M6 30.5v2M160 30.5v2" />
      {lamps.map(({ bit, x, on, off }) => (
        <g key={bit} transform={`translate(${x} 27.5)`}>
          <Lamp on={on} off={off} />
        </g>
      ))}
      <circle className="studio-carry" cx="144" cy="30.5" r="1.6" />
      <g transform="translate(22 27.5) scale(1.3)">
        <path
          className="studio-ninth-rays"
          d="M-8.5-5h-3M8.5-5h3M-6-11l-2-2.4M6-11l2-2.4M0-13.5v-3.2M-7.6-1l-2.4 1.2M7.6-1 10 .2"
        />
        <Lamp on={6550} />
      </g>
      <g transform="translate(116 17)">
        <g className="studio-beetle">
          <g className="studio-beetle-fidget">
            <path
              className="studio-beetle-leg"
              d="M-3-.5-4 1M0-.5V1M3-.5 4 1M6.4-3.2q1-2.4 2.8-2.2M5.8-3.6q0-2.4 1.6-3"
            />
            <path
              className="studio-beetle-wing"
              d="M2.6-4Q-5-13-10-9q0 4 12.6 5Z"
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
    </svg>
  );
}

/** Listening duck, tangled thread: two patient tugs and the signal gets through. */
function DuckScene() {
  return (
    <svg
      className="studio-art studio-code studio-scene"
      viewBox="0 0 168 34"
      aria-hidden="true"
      focusable="false"
    >
      <path className="studio-rail" d="M4 32h158" />
      <path
        className="studio-thread"
        d="M45 19C58 19 64 19 76 19S96 19 104 19 118 19 124 19 136 19 146 19"
      />
      <path className="studio-thread-signal" pathLength="100" d="M45 19H146" />
      <g transform="translate(152 19)">
        <circle className="studio-halo studio-plug-halo" r="9" />
        <path
          className="studio-plug-rays"
          d="M0-10v-3M7-7l2-2.2M7 7l2 2.2M10 0h2.6"
        />
        <path className="studio-plug" d="M-6-1.4h2v2.8h-2ZM0 6v7M-4 13h8" />
        <circle className="studio-glass" r="5.4" />
        <circle className="studio-plug-lit" r="5.4" />
      </g>
      <g transform="translate(29 31)">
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
      <path className="studio-duck-hum" d="M50 9q3-2 3-5M54 11q5-2 5.5-7" />
    </svg>
  );
}

const programmersDay: SeasonalVisuals = {
  Atmosphere: MachineRoom,
  ornaments: {
    composer: PunchedTape,
    ledge: ChipLedge,
    avatar: BracketFrame,
    toast: LampToast,
  },
  scenes: [
    { id: "carry-the-one", durationMs: 8400, Art: CarryScene },
    { id: "duck-untangles", durationMs: 8800, Art: DuckScene },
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
  );
}

function Bunting() {
  return (
    <span className="studio-art studio-flock studio-trim">
      <span className="studio-bunting" />
      <span className="studio-bunting studio-bunting-lead" />
    </span>
  );
}

const perched =
  "M-6.5-2.6-11-.2l4.8-.3C-5 1-3.2 1.6-.8 1.4 2.6 1.2 4.2-1 4.2-4L6.8-5 4-6.2C2.8-8.2-.4-8-1-5.6-1.5-4-4-3.8-6.5-2.6Z";

const ledgePerches = [
  { x: 16 },
  { x: 25 },
  { x: 41, lead: true },
  { x: 58 },
  { x: 66 },
];

function PerchLedge() {
  return (
    <span className="studio-art studio-flock studio-trim studio-ledge">
      <svg viewBox="0 0 96 7" aria-hidden="true" focusable="false">
        <path className="studio-wire" d="M0 5.6Q40 7.2 96 5.2" />
        {ledgePerches.map(({ x, lead }) => (
          <path
            key={x}
            className={lead ? "studio-lead" : "studio-bird"}
            transform={`translate(${x} 5.2) scale(.6)`}
            d={perched}
          />
        ))}
      </svg>
    </span>
  );
}

function PlumeFrame() {
  return (
    <span className="studio-art studio-flock studio-frame studio-frame-ring">
      <svg viewBox="0 0 40 40" aria-hidden="true" focusable="false">
        <g transform="translate(27 1.5) scale(.8)">
          <Feather />
        </g>
        <path
          className="studio-bird"
          transform="translate(6.5 33) scale(.55)"
          d={dart}
        />
        <path
          className="studio-lead"
          transform="translate(13.5 34) scale(.45)"
          d={dart}
        />
      </svg>
    </span>
  );
}

function RibbonToast() {
  return (
    <span className="studio-art studio-flock studio-trim studio-toast">
      <svg viewBox="0 0 74 7" aria-hidden="true" focusable="false">
        <path
          className="studio-ribbon"
          pathLength="100"
          d="M2 4.5Q9 1 16 4T30 4 44 4 58 3.5"
        />
        <path
          className="studio-lead studio-toast-bird"
          transform="translate(64 3.5) scale(.5)"
          d={dart}
        />
      </svg>
    </span>
  );
}

/** Four birds share a wire, shuffle over for the latecomer, then form up. */
const roost = [
  { perch: 38, shuffle: 10, land: 300, form: [66, -17.7] },
  { perch: 58, shuffle: 10, land: 850, form: [67, -17.7] },
  { perch: 106, shuffle: -10, land: 1300, form: [30, -9] },
  { perch: 126, shuffle: -10, land: 1800, form: [5, -2] },
  { perch: 82, shuffle: 0, land: 3300, form: [66, -17.2], lead: true },
];

function RoostScene() {
  return (
    <svg
      className="studio-art studio-flock studio-scene"
      viewBox="0 0 168 34"
      aria-hidden="true"
      focusable="false"
    >
      <g className="studio-roost">
        <path className="studio-wire" d="M4 23Q84 31 164 23" />
        <path
          className="studio-post"
          d="M4 17v16M164 17v16M1.5 20h5M161.5 20h5"
        />
      </g>
      {roost.map(({ perch, shuffle, land, form, lead }, index) => {
        const tone = lead ? "studio-lead" : "studio-bird";
        const y = 26.2 - ((perch - 84) / 80) ** 2 * 3;
        return (
          <g
            key={perch}
            transform={`translate(${perch} ${y.toFixed(1)})`}
            style={vars({
              "--studio-land": `${land}ms`,
              "--studio-leave": `${5200 + (lead ? 0 : 120 + index * 90)}ms`,
              "--studio-shuffle": `${shuffle}px`,
              "--studio-form-x": `${form[0]}px`,
              "--studio-form-y": `${form[1]}px`,
              "--studio-from-x": `${-26 - index * 4}px`,
            })}
          >
            <g className="studio-shuffle">
              <g className="studio-perched-in">
                <g className="studio-perched-out">
                  <path className={tone} d={perched} />
                  <path className="studio-bird-eye" d="M1.6-5.6h.1" />
                  <path
                    className="studio-bird-foot"
                    d="M-1.5 1.3v1.3M.6 1.2v1.3"
                  />
                </g>
              </g>
              <path className={`studio-arrive ${tone}`} d={dart} />
            </g>
            <path className={`studio-depart ${tone}`} d={dart} />
          </g>
        );
      })}
    </svg>
  );
}

const pennants = [10, 20, 30, 40];
const crumbs = [
  { x: -44, y: 8, delay: 0 },
  { x: -29, y: 3, delay: 220 },
  { x: -15, y: 6, delay: 90 },
  { x: 17, y: 4, delay: 160 },
  { x: 31, y: 7, delay: 30 },
  { x: 46, y: 3, delay: 260 },
];

function Garland({ side }: { side: "left" | "right" }) {
  return (
    <g transform={side === "left" ? "scale(-1 1)" : undefined}>
      <g className="studio-garland">
        <path className="studio-wire" d="M17 15Q40 24 62 11" />
        {pennants.map((at, index) => (
          <path
            key={at}
            className={index % 2 ? "studio-lead" : "studio-bird"}
            transform={`translate(${16 + at} ${[17.6, 18.7, 18, 15][index]})`}
            d="M-3-.4 3-.6.2 5.6Z"
          />
        ))}
      </g>
      <g className="studio-garland-bird">
        <path
          className="studio-bird"
          transform="translate(66 9) scale(.8)"
          d={dart}
        />
      </g>
    </g>
  );
}

/** Two birds draw the garland open; the leader brings the spark for the candle. */
function CandleScene() {
  return (
    <svg
      className="studio-art studio-flock studio-scene"
      viewBox="0 0 168 34"
      aria-hidden="true"
      focusable="false"
    >
      <g transform="translate(84 0)">
        <Garland side="left" />
        <Garland side="right" />
        <g className="studio-cake">
          <path className="studio-cake-base" d="M-16 22h32v9.5h-32Z" />
          <path className="studio-cake-layer" d="M-16 27h32" />
          <path
            className="studio-icing"
            d="M-17 23q0-4 4-4h26q4 0 4 4 0 2.5-2.2 2.5T12.5 23q-.4 3.5-2.8 3.5T7 23q-.4 2.3-2.4 2.3T2.3 23Q2 27-.4 27t-2.5-4q-.3 2.5-2.5 2.5T-7.8 23q-.4 3.6-2.5 3.6T-12.5 23q-.3 2.5-2.4 2.5T-17 23Z"
          />
          <path className="studio-plate" d="M-22 32h44" />
          <path className="studio-candle" d="M-1.5 11.5h3V19h-3Z" />
          <path
            className="studio-candle-stripe"
            d="m-1.5 14.5 3-1.5m-3 4.5 3-1.5"
          />
          <path className="studio-wick" d="M0 11.5V9.8" />
          <circle className="studio-halo studio-candle-halo" cy="7" r="6.5" />
          <g transform="translate(0 10.4)">
            <path
              className="studio-flame"
              d="M0 0C-3-.6-2.8-3.6-.4-7 0-5 2.8-4 2.4-1.6 2-.3 1 0 0 0Z"
            />
          </g>
          <path className="studio-smoke" d="M0 9.5C-3 7 3 6-.5 3.5S1.5 1 0 0" />
        </g>
        <g className="studio-courier">
          <path className="studio-lead" d={dart} />
          <circle className="studio-spark" cx="8.5" cy="-5.2" r="1.3" />
        </g>
        {crumbs.map(({ x, y, delay }) => (
          <g key={x} transform={`translate(${x} ${y}) scale(.45)`}>
            <g
              className="studio-confetti"
              style={vars({ "--studio-at": `${4300 + delay}ms` })}
            >
              <Feather />
            </g>
          </g>
        ))}
      </g>
    </svg>
  );
}

const flockAnniversary: SeasonalVisuals = {
  Atmosphere: OpenSky,
  ornaments: {
    composer: Bunting,
    ledge: PerchLedge,
    avatar: PlumeFrame,
    toast: RibbonToast,
  },
  scenes: [
    { id: "room-on-the-wire", durationMs: 8200, Art: RoostScene },
    { id: "candle-courier", durationMs: 8000, Art: CandleScene },
  ],
};

/** Automatic and manual selection share one look, whatever the calendar stage. */
export const studio = {
  "programmers-day": () => programmersDay,
  "flock-anniversary": () => flockAnniversary,
} satisfies Partial<Record<SeasonalEventId, SeasonalVisualTheme>>;
