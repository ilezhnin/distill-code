import {
  type ComponentType,
  type CSSProperties,
  type ReactNode,
  useId,
} from "react";
import { cn } from "@/shared/lib/cn";
import type { SeasonalStage } from "../calendar";
import type { SeasonalVisualTheme, SeasonalVisuals } from "./theme";
import "./winter.css";

function Snowfall() {
  return (
    <span className="winter-art">
      <span className="winter-flakes winter-flakes-far" />
      <span className="winter-flakes winter-flakes-near" />
      <span className="winter-flakes winter-flakes-crystal" />
    </span>
  );
}

const shortDrift = {
  width: 240,
  body: "M0 8C7 7.7 11 5.2 21 3.5S39 1 51 1.5 71 4.3 83 4.1 105 .8 123 .9 147 3.9 159 3.7 181 1.2 195 1.7 221 5.4 230 7Q235 7.9 240 8 120 9.8 0 8Z",
  glint:
    "M5 7.5C10 6.9 13 4.9 21 4S39 1.6 51 2.1 71 4.9 83 4.7 105 1.4 123 1.5 147 4.5 159 4.3 181 1.8 195 2.3 220 5.8 235 7.6",
};
const longDrift = {
  width: 320,
  body: "M0 8C7 7.7 11 5.2 21 3.5S39 1 51 1.5 71 4.3 83 4.1 105 .8 123 .9 147 3.9 159 3.7 184 1.6 200 1.9 222 4.5 236 4.2 258 1 273 1.2 298 4.6 309 6.9Q314 7.9 320 8 160 9.8 0 8Z",
  glint:
    "M5 7.5C10 6.9 13 4.9 21 4S39 1.6 51 2.1 71 4.9 83 4.7 105 1.4 123 1.5 147 4.5 159 4.3 184 2.2 200 2.5 222 5.1 236 4.8 258 1.6 273 1.8 300 5.8 315 7.6",
};

/** A drift with its base on the rim at y=8 and its underside just below it. */
function SnowBank({
  drift = shortDrift,
  className,
}: {
  drift?: typeof shortDrift;
  className?: string;
}) {
  const id = useId();
  const { width, body, glint } = drift;
  return (
    <svg
      className={cn("winter-cap", className)}
      viewBox={`0 0 ${width} 9`}
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
        <stop className="winter-snow-crest" offset="0" />
        <stop className="winter-snow-body" offset="0.55" />
        <stop className="winter-snow-base" offset="1" />
      </linearGradient>
      <path fill={`url(#${id})`} d={body} />
      <path className="winter-cap-glint" d={glint} />
    </svg>
  );
}

function SnowSpark() {
  return (
    <svg
      className="winter-cap-spark"
      viewBox="0 0 10 10"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M5 0 6 4 10 5 6 6 5 10 4 6 0 5 4 4Z" />
    </svg>
  );
}

function ComposerSnow() {
  return (
    <span className="winter-art winter-bank">
      <SnowBank drift={longDrift} />
      <SnowSpark />
    </span>
  );
}

/** A snow bank with one stage figure standing in its low spot. */
function FigureSnow({ Figure }: { Figure: ComponentType }) {
  return (
    <span className="winter-art winter-bank">
      <SnowBank />
      <Figure />
    </span>
  );
}

function PlainSnow() {
  return (
    <span className="winter-art winter-bank">
      <SnowBank />
    </span>
  );
}

function ChatSnow({ Figure }: { Figure: ComponentType }) {
  return (
    <span className="winter-art winter-bank winter-chat-snow">
      <SnowBank />
      <Figure />
      <SnowBank className="winter-cap-far" />
      <SnowSpark />
    </span>
  );
}

const icicles = [
  { x: 5, width: 5, length: 8 },
  { x: 13, width: 6.5, length: 14 },
  { x: 21.5, width: 4.5, length: 6 },
  { x: 31, width: 6, length: 11 },
  { x: 43, width: 7, length: 16 },
  { x: 52, width: 5, length: 7.5 },
  { x: 61, width: 6, length: 12.5 },
  { x: 70, width: 4, length: 5 },
  { x: 78, width: 5, length: 9.5 },
] as const;

function Icicles() {
  const id = useId();
  return (
    <svg
      className="winter-icicles"
      viewBox="0 0 84 17"
      aria-hidden="true"
      focusable="false"
    >
      <linearGradient
        id={id}
        gradientUnits="userSpaceOnUse"
        x1="0"
        y1="0"
        x2="0"
        y2="16"
      >
        <stop className="winter-icicle-root" offset="0" />
        <stop className="winter-icicle-body" offset="0.35" />
        <stop className="winter-icicle-tip" offset="1" />
      </linearGradient>
      {icicles.map(({ x, width, length }) => {
        const half = width / 2;
        const waist = `${length * 0.3} ${x + half * 0.5} ${length * 0.6} ${x} ${length}`;
        return (
          <g key={x}>
            <path
              fill={`url(#${id})`}
              d={`M${x - half} 0H${x + half}C${x + half * 0.8} ${waist}C${x - half * 0.5} ${length * 0.6} ${x - half * 0.8} ${length * 0.3} ${x - half} 0Z`}
            />
            <path
              className="winter-icicle-facet"
              d={`M${x + half * 0.2} 0H${x + half}C${x + half * 0.8} ${waist}Z`}
            />
            <path
              className="winter-icicle-streak"
              d={`M${x - half * 0.42} 1 ${x - half * 0.16} ${length * 0.66}`}
            />
          </g>
        );
      })}
    </svg>
  );
}

function FrostFrame() {
  return (
    <span className="winter-art winter-frame">
      {["high", "low"].map((corner) => (
        <svg
          key={corner}
          viewBox="0 0 12 12"
          aria-hidden="true"
          focusable="false"
        >
          <path d="M6 .8v10.4M1.5 3.4l9 5.2M1.5 8.6l9-5.2M4.4 2 6 3.6 7.6 2M4.4 10 6 8.4 7.6 10" />
        </svg>
      ))}
    </span>
  );
}

/** Stage art shares one coordinate system: a rim figure stands on y=8. */
function RimFigure({
  width,
  children,
}: {
  width: number;
  children: ReactNode;
}) {
  return (
    <svg
      className="winter-figure"
      viewBox={`0 0 ${width} 9`}
      style={{ width }}
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

function HangingArt({ children }: { children: ReactNode }) {
  return (
    <svg
      className="winter-hanging"
      viewBox="0 0 84 17"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

function Fir({ x, top }: { x: number; top: number }) {
  const step = (8 - top) / 3;
  return (
    <>
      <path
        className="winter-green"
        d={`M${x} ${top}l1.8 ${step}h-.8l1.8 ${step}h-.8l1.6 ${step}h-7.2l1.6 ${-step}h-.8l1.8 ${-step}h-.8Z`}
      />
      <path
        className="winter-snowy"
        d={`M${x} ${top}l1.5 ${step * 0.7}-1.5-.4-1.5.4Z`}
      />
    </>
  );
}

function PineGrove() {
  return (
    <RimFigure width={36}>
      <Fir x={7} top={2.4} />
      <Fir x={18} top={0.4} />
      <Fir x={29} top={3.2} />
    </RimFigure>
  );
}

function AdventCandles() {
  return (
    <RimFigure width={40}>
      {[6, 15, 24, 33].map((x, index) => (
        <g key={x}>
          <path className="winter-red" d={`M${x} ${3 + index * 0.6}h3V8h-3Z`} />
          <path
            className="winter-flame"
            d={`M${x + 1.5} ${index * 0.6}q1.5 1.6 0 2.7-1.5-1.1 0-2.7Z`}
          />
        </g>
      ))}
      <path
        className="winter-green"
        d="M0 8 3 5.8 5 6.6 8 5.4 11 6.6 14 5.6 17 6.6 20 5.4 23 6.6 26 5.6 29 6.6 32 5.4 35 6.6 37 5.8 40 8Z"
      />
    </RimFigure>
  );
}

function Presents() {
  return (
    <RimFigure width={40}>
      <path className="winter-red" d="M1 3.2h12V8H1Z" />
      <path
        className="winter-gold"
        d="M6 3.2h2V8H6ZM7 3.2Q3.6 2.8 4.6.8 6.6.6 7 3.2 7.4.6 9.4.8 10.4 2.8 7 3.2Z"
      />
      <path className="winter-green" d="M15 4.6h9V8h-9Z" />
      <path
        className="winter-gold"
        d="M18.6 4.6h1.8V8h-1.8ZM19.5 4.6q-3-.2-2.2-2 1.8-.2 2.2 2 .4-2.2 2.2-2 .8 1.8-2.2 2Z"
      />
      <path className="winter-blue" d="M26 2.6h12V8H26Z" />
      <path
        className="winter-red"
        d="M31 2.6h2V8h-2ZM32 2.6Q29 2.4 29.8.6 31.6.4 32 2.6 32.4.4 34.2.6 35 2.4 32 2.6Z"
      />
    </RimFigure>
  );
}

function CandyCane({ x, flip = false }: { x: number; flip?: boolean }) {
  return (
    <g transform={`translate(${x} 0) scale(${flip ? -1 : 1} 1)`}>
      <path className="winter-cane" d="M0 8V3Q0 1 2 1t2 2" />
      <path className="winter-cane-stripes" d="M0 8V3Q0 1 2 1t2 2" />
    </g>
  );
}

function ChristmasTree() {
  return (
    <RimFigure width={44}>
      <CandyCane x={8} flip />
      <path
        className="winter-green"
        d="M22 1.4 26 4h-1.6L29 6.2h-2L31 8H13l4-1.8h-2L19.6 4H18Z"
      />
      <path
        className="winter-gold"
        d="m22 0 .8 1.3 1.5.2-1.1 1 .3 1.4L22 3.2l-1.5.7.3-1.4-1.1-1 1.5-.2Z"
      />
      <path
        className="winter-baubles"
        d="M20 5.2h.1M25 5.7h.1M17.5 7.2h.1M22.5 7.2h.1M27.5 7.3h.1"
      />
      <CandyCane x={36} />
    </RimFigure>
  );
}

function CountdownRim() {
  return (
    <RimFigure width={42}>
      {[5, 36].map((x) => (
        <g key={x}>
          <path className="winter-stick" d={`M${x} 4v4`} />
          <path
            className="winter-red"
            d={`M${x - 1.8} 2.6 ${x} .2l1.8 2.4v3h-3.6Z`}
          />
          <path className="winter-gold" d={`M${x - 1.8} 3.6h3.6v1h-3.6Z`} />
        </g>
      ))}
      <path
        className="winter-glass"
        d="M16.4 1.2h9.2Q25.6 3.6 22 4.6q3.6 1 3.6 3.2h-9.2q0-2.2 3.6-3.2-3.6-1-3.6-3.4Z"
      />
      <path
        className="winter-gold"
        d="M15.4.3h11.2v1.1H15.4ZM15.4 7.1h11.2v1.1H15.4ZM18.4 2.8h5.2L21 4.5ZM17.8 7.1Q18.6 5.8 21 5.7t3.2 1.4Z"
      />
    </RimFigure>
  );
}

function Flute({ x, tilt }: { x: number; tilt: number }) {
  return (
    <g transform={`translate(${x} 7.5) rotate(${tilt})`}>
      <path className="winter-stick" d="M0-3.4V-.4M-1.8-.4h3.6" />
      <path className="winter-glass" d="M-2-7.6h4l-.5 3.4q-1.5 1.6-3 0Z" />
      <path className="winter-gold" d="M-1.8-6.2h3.6l-.3 2q-1.5 1.6-3 0Z" />
    </g>
  );
}

function Toasting() {
  return (
    <RimFigure width={46}>
      <path className="winter-gold" d="M14 7h18l-1 1.2H15Z" />
      <Flute x={19} tilt={13} />
      <Flute x={27} tilt={-13} />
      {[6, 40].map((x) => (
        <path
          key={x}
          className="winter-burst"
          d={`M${x} .8v2m0 2.4v2M${x - 3.4} 4h2.2m2.4 0h2.2M${x - 2.4} 1.6l1.4 1.4m2 2 1.4 1.4M${x - 2.4} 6.4 ${x - 1} 5m2-2 1.4-1.4`}
        />
      ))}
      <path
        className="winter-confetti-dots"
        d="M13 2h.1M23 .8h.1M33 2.2h.1M12.5 5.5h.1M34 5.6h.1"
      />
    </RimFigure>
  );
}

function SnowmanAndSled() {
  return (
    <RimFigure width={40}>
      <circle className="winter-snowball" cx="9" cy="6" r="2.4" />
      <circle className="winter-snowball" cx="9" cy="2.9" r="1.7" />
      <path className="winter-hat" d="M6.8 1.7h4.4v-.6h-1V0H7.8v1.1h-1Z" />
      <path className="winter-red-line" d="M7.2 4.2h3.6l1.2 1.2" />
      <path className="winter-stick" d="M6.8 5 4.2 3.4M11.2 5l2.6-1" />
      <path className="winter-red-line" d="M19 8h14q3.4 0 3-3.2" />
      <path className="winter-wood" d="M20 3.8h14v1.5H20Z" />
      <path className="winter-stick" d="M22.5 5.3V8M31 5.3V8" />
    </RimFigure>
  );
}

function Crystals() {
  return (
    <HangingArt>
      {[
        { x: 10, y: 10, scale: 1 },
        { x: 36, y: 7, scale: 0.72 },
        { x: 62, y: 10.4, scale: 0.92 },
      ].map(({ x, y, scale }) => (
        <g key={x} transform={`translate(${x} ${y})`}>
          <path className="winter-thread" d={`M0 ${-y}V${-5.6 * scale}`} />
          <path
            className="winter-crystal"
            transform={`scale(${scale})`}
            d="M0-5.8V5.8M-5-2.9 5 2.9M-5 2.9 5-2.9M-1.7-4.9 0-3.3l1.7-1.6M-1.7 4.9 0 3.3l1.7 1.6M-5.1-.9-2.9-1.7l-.4-2.3M5.1.9 2.9 1.7l.4 2.3M-5.1.9-2.9 1.7l-.4 2.3M5.1-.9 2.9-1.7l.4-2.3"
          />
        </g>
      ))}
    </HangingArt>
  );
}

function ConeGarland() {
  return (
    <HangingArt>
      <path className="winter-bough" d="M2 0q19 9 38 1 19 8 38-1" />
      <path
        className="winter-needles"
        d="m6 1-2 3m6-1.2-1.5 3.5M14 4l-1 3.8M27 4.2l1 3.8M31 3l1.5 3.5M35 2l2 3m7-3-2 3m6-2-1.5 3.5M52 4l-1 3.8m13.5-3.6 1 3.8M69 3l1.5 3.5M73 1.8l2 3"
      />
      {[20, 59].map((x) => (
        <g key={x}>
          <path
            className="winter-cone"
            d={`M${x} 4.8q4.6 1.4 3.6 5.8-1 4-3.6 5.6-2.6-1.6-3.6-5.6-1-4.4 3.6-5.8Z`}
          />
          <path
            className="winter-cone-scales"
            d={`M${x - 3.2} 8q3.2 2.6 6.4 0M${x - 3.3} 10.8q3.3 2.6 6.6 0M${x - 2.2} 13.4q2.2 1.6 4.4 0`}
          />
        </g>
      ))}
      <path className="winter-berries" d="M39 3.4h.1M42 4.6h.1M38.5 6.2h.1" />
    </HangingArt>
  );
}

const bulbs = [
  { x: 8, y: 4, color: "red" },
  { x: 18, y: 6.4, color: "gold" },
  { x: 28, y: 5.4, color: "green" },
  { x: 38, y: 2.4, color: "blue" },
  { x: 48, y: 5, color: "gold" },
  { x: 58, y: 6.4, color: "red" },
  { x: 68, y: 4.8, color: "blue" },
  { x: 77, y: 1.6, color: "green" },
] as const;

function StringLights() {
  return (
    <HangingArt>
      <path className="winter-wire" d="M1 0q19 13 39 1.8Q60 13 82 0" />
      {bulbs.map(({ x, y, color }) => (
        <g key={x}>
          <path className="winter-socket" d={`M${x - 1.5} ${y}h3v2h-3Z`} />
          <path
            className={`winter-${color}`}
            d={`M${x - 1.7} ${y + 2}h3.4q2 4-1.7 7.4-3.7-3.4-1.7-7.4Z`}
          />
        </g>
      ))}
    </HangingArt>
  );
}

const star =
  "M0-6.4 1.8-2.2 6.2-1.9 2.9 1 3.9 5.4 0 3.1-3.9 5.4-2.9 1-6.2-1.9-1.8-2.2Z";

function Baubles() {
  return (
    <HangingArt>
      <path className="winter-thread" d="M12 0v4M36 0v4.5M60 0v3" />
      <path className="winter-gold" transform="translate(12 9.8)" d={star} />
      <circle className="winter-red" cx="36" cy="10.8" r="5.2" />
      <path
        className="winter-gold"
        d="M34.4 4h3.2v2h-3.2ZM31.1 9.6q4.9 2.4 9.8 0l.2 1.8q-5.1 2.4-10.2 0Z"
      />
      <circle className="winter-green" cx="60" cy="9.2" r="4.8" />
      <path className="winter-gold" d="M58.5 2.8h3v1.9h-3Z" />
      <path
        className="winter-shine"
        d="M32.9 8.4q.8-1.6 2.2-1.9M57 7q.7-1.4 2-1.7"
      />
      <path
        className="winter-green"
        d="M73 1q4 .4 6 4.4-4.6 1.2-6-4.4ZM73 1q-4 1.4-4.4 5.8Q73.2 6 73 1Z"
      />
      <path className="winter-berries" d="M73 2.2h.1M75.6 1h.1" />
    </HangingArt>
  );
}

function CountdownWatch() {
  return (
    <HangingArt>
      <path className="winter-thread" d="M12 0v3" />
      <circle className="winter-watch" cx="12" cy="9.7" r="6.5" />
      <path
        className="winter-watch-hands"
        d="M12 9.7 9.7 5.3M12 9.7 10.3 7.3"
      />
      <path
        className="winter-watch-marks"
        d="M12 4.5v.8M17.2 9.7h-.8M12 14.9v-.8M6.8 9.7h.8"
      />
      {[3, 2, 1].map((digit, index) => {
        const x = 34 + index * 19;
        return (
          <g key={digit}>
            <path className="winter-thread" d={`M${x} 0v2.5`} />
            <path
              className={["winter-red", "winter-green", "winter-blue"][index]}
              d={`M${x} 1.8 ${x + 6} 5v11h-12V5Z`}
            />
            <text className="winter-tag" x={x} y="13.8">
              {digit}
            </text>
          </g>
        );
      })}
    </HangingArt>
  );
}

function PartyBunting() {
  return (
    <HangingArt>
      <path className="winter-wire" d="M1 .5q41 5 82 0" />
      {["red", "gold", "green", "blue", "red", "gold", "green"].map(
        (color, index) => {
          const x = 4 + index * 11;
          const y = 1.2 + Math.sin(((index + 0.5) / 7) * Math.PI) * 1.5;
          return (
            <path
              key={x}
              className={`winter-${color}`}
              d={`M${x} ${y}h9l-4.5 ${index % 2 ? 9 : 12.5}Z`}
            />
          );
        },
      )}
      <path className="winter-shine" d="M7 4.5h3M29 5h3M51 5h3M73 4.5h3" />
    </HangingArt>
  );
}

function Lantern() {
  return (
    <HangingArt>
      <path className="winter-thread" d="M13 0v2" />
      <path
        className="winter-lantern-frame"
        d="M13 1.5 19.5 6h-13ZM7.5 6h11v9h-11ZM6.5 14.8h13v1.7h-13Z"
      />
      <path className="winter-lantern-glow" d="M9 7.3h8v6.4H9Z" />
      <path className="winter-flame" d="M13 7.6q2.2 2.4 0 4.6-2.2-2.2 0-4.6Z" />
      <path className="winter-red" d="M12 12.2h2v1.5h-2Z" />
      <path className="winter-wire" d="M36 0q12 6 26 0" />
      {[43, 57].map((x, index) => (
        <g key={x} transform={`translate(${x} 3) scale(${index ? -1 : 1} 1)`}>
          <path
            className="winter-red"
            d="M-3 3.4h6v5.2Q3 13 0 13t-3-4.4ZM3 5.6q3.2-1.2 3.4 1 .1 1.9-3.4 3Z"
          />
          <path className="winter-snowball" d="M-3.6.4h7.2v3.2h-7.2Z" />
        </g>
      ))}
    </HangingArt>
  );
}

function ToastBell({ Topper }: { Topper?: ComponentType }) {
  return (
    <span className="winter-art winter-bell">
      <svg viewBox="0 0 28 28" aria-hidden="true" focusable="false">
        <circle className="winter-bell-loop" cx="14" cy="6" r="2" />
        <circle className="winter-bell-clapper" cx="14" cy="21.6" r="2.3" />
        <path
          className="winter-bell-body"
          d="M14 7.6C9.6 7.6 8.6 11 8.4 14.2 8.2 16.8 7.4 18 6 19.6H22C20.6 18 19.8 16.8 19.6 14.2 19.4 11 18.4 7.6 14 7.6Z"
        />
        <path
          className="winter-bell-shade"
          d="M15.6 8C17 10.6 16.6 15.6 17.6 19.2H21.2C20 17.6 19.4 16.4 19.2 14.2 19 11.2 18 8.4 15.6 8Z"
        />
        <path
          className="winter-bell-shine"
          d="M11.4 10.6Q10.4 12.4 10.4 15.4"
        />
        {Topper && <Topper />}
      </svg>
    </span>
  );
}

function SprigTopper() {
  return (
    <path
      className="winter-green"
      d="M14 7.5 5.5 5 8 8 4.5 9.5 9 10.2ZM14 7.5 22.5 5 20 8l3.5 1.5-4.5.7Z"
    />
  );
}

function BowTopper() {
  return (
    <path
      className="winter-red"
      d="M14 7Q8 2.5 6 5t2 5q3.5.5 6-3Zm0 0q6-4.5 8-2t-2 5q-3.5.5-6-3Zm-1 .5-3 6 2.5-.6L14 9l1.5 3.9 2.5.6-3-6Z"
    />
  );
}

function HollyTopper() {
  return (
    <>
      <path
        className="winter-green"
        d="M13.5 8Q10 3 5 5q1 1.5 0 3 2 .4 2.5 2.2Q11.5 11 13.5 8ZM14.5 8Q18 3 23 5q-1 1.5 0 3-2 .4-2.5 2.2Q16.5 11 14.5 8Z"
      />
      <path className="winter-berries" d="M14 7h.1M12.3 9h.1M15.7 9h.1" />
    </>
  );
}

function StarTopper() {
  return (
    <path
      className="winter-red"
      transform="translate(14 6.6) scale(.85)"
      d={star}
    />
  );
}

/** Seconds into the scene at which the bird touches down, where, and how long
 * its tracks take to fade. The last ones are gone before the 11s scene ends. */
const landings = [
  { at: 1.1, left: 30, fade: 3.4 },
  { at: 2.97, left: 53, fade: 3.4 },
  { at: 4.51, left: 76, fade: 3.4 },
  { at: 8.91, left: 53, fade: 1.8 },
];

function BullfinchProfile() {
  return (
    <>
      <path className="winter-bullfinch-feet" d="m16 17-1 4h3m3-4-1 4h3" />
      <path
        className="winter-bullfinch-body"
        d="M12 13 3 10l3 6 8 1M28 7l5 2-5 2"
      />
      <path
        className="winter-bullfinch-body"
        d="M8 13c0-4 5-7 10-6 1-3 4-5 8-4 4 1 5 5 3 8-1 2-2 5-5 7-4 3-16 1-16-5Z"
      />
      <path
        className="winter-bullfinch-breast"
        d="M28 11c-3 0-6 1-9 4l-2 3c5 2 10-1 11-7Z"
      />
      <path
        className="winter-bullfinch-wing"
        d="M11 13c1-3 5-4 10-3-2 4-6 6-10 5m4-1 3-2"
      />
      <circle className="winter-bullfinch-eye" cx="26" cy="7" r="0.8" />
    </>
  );
}

function Bullfinch() {
  return (
    <span className="winter-art winter-scene">
      <span className="winter-bullfinch">
        <span className="winter-bullfinch-arc">
          <svg viewBox="0 0 34 24" aria-hidden="true" focusable="false">
            <g className="winter-bullfinch-right">
              <BullfinchProfile />
            </g>
            {/* The bird turns through a full-width front view. */}
            <g className="winter-bullfinch-front">
              <path
                className="winter-bullfinch-feet"
                d="m13.5 19-1 2.5h3m5-2.5 1 2.5h-3"
              />
              <path
                className="winter-bullfinch-body"
                d="M17 2.5c4 0 6 2.5 6.2 5.5 3 1.5 4.3 4 3.8 6.5-.7 3.6-5 5.5-10 5.5S7.7 18.1 7 14.5C6.5 12 7.8 9.5 10.8 8 11 5 13 2.5 17 2.5Z"
              />
              <path
                className="winter-bullfinch-breast"
                d="M17 10c4 0 6.8 1.8 6.8 4.6S21 19 17 19s-6.8-1.6-6.8-4.4S13 10 17 10Z"
              />
              <path className="winter-bullfinch-beak" d="M15 8.5h4l-2 3Z" />
              <circle
                className="winter-bullfinch-eye"
                cx="13.8"
                cy="6.8"
                r="0.9"
              />
              <circle
                className="winter-bullfinch-eye"
                cx="20.2"
                cy="6.8"
                r="0.9"
              />
            </g>
            <g className="winter-bullfinch-left">
              <g transform="translate(34 0) scale(-1 1)">
                <BullfinchProfile />
              </g>
            </g>
          </svg>
        </span>
      </span>
      {landings.map(({ at, left, fade }) => (
        <svg
          key={at}
          className="winter-landing"
          style={
            {
              left,
              "--winter-delay": `${at}s`,
              "--winter-fade": `${fade}s`,
            } as CSSProperties
          }
          viewBox="0 0 28 12"
          aria-hidden="true"
          focusable="false"
        >
          <path className="winter-tracks" d="M12 10l2 1m3-1 2 1" />
          <path
            className="winter-powder"
            d="m6 8 1-1m3 3 1-1m6-4 1-1m3 5 1-1m3-2 1-1"
          />
        </svg>
      ))}
    </span>
  );
}

/** Midnight strikes 5.6s in, one beat after the last numeral. */
const beats = [
  { digit: 3, at: 2 },
  { digit: 2, at: 3.2 },
  { digit: 1, at: 4.4 },
];

/** `place` is the share of the free width left of the clock. */
const fireworks = [
  { place: 0.72, at: 5.6, color: "gold" },
  { place: 0.18, at: 6.1, color: "blue" },
  { place: 0.98, at: 6.7, color: "red" },
  { place: 0.44, at: 7.3, color: "green" },
  { place: 0, at: 7.9, color: "gold" },
  { place: 0.8, at: 8.5, color: "blue" },
  { place: 0.3, at: 9, color: "red" },
] as const;

const rays = [0, 45, 90, 135, 180, 225, 270, 315];

function MidnightClock() {
  return (
    <span className="winter-art winter-scene">
      <svg
        className="winter-clock"
        viewBox="0 0 64 34"
        aria-hidden="true"
        focusable="false"
      >
        <g className="winter-clock-drop">
          <path className="winter-clock-thread" d="M44-23V6" />
          <circle className="winter-clock-ring" cx="44" cy="19" r="11" />
          <circle
            className="winter-clock-ring winter-clock-echo"
            cx="44"
            cy="19"
            r="11"
          />
          <circle className="winter-clock-face" cx="44" cy="19" r="11" />
          <path
            className="winter-clock-bow"
            d="M44 7.5C34 1.5 37 11.5 44 7.5 51 11.5 54 1.5 44 7.5Z"
          />
          <path
            className="winter-clock-marks"
            d="M44 10.5v1.8m0 13.4v1.8M35.5 19h1.8m13.4 0h1.8M38 13l.9.9m10.2 10.2.9.9M50 13l-.9.9M38.9 24.1l-.9.9"
          />
          <path className="winter-clock-hour" d="M44 19v-4.2" />
          <path className="winter-clock-minute" d="M44 19v-7" />
          <circle className="winter-clock-pin" cx="44" cy="19" r="1.1" />
        </g>
        {beats.map(({ digit, at }) => (
          <text
            key={digit}
            className="winter-clock-digit"
            style={{ "--winter-delay": `${at}s` } as CSSProperties}
            x="17"
            y="26"
          >
            {digit}
          </text>
        ))}
      </svg>
      {fireworks.map(({ place, at, color }) => (
        <svg
          key={at}
          className={`winter-firework winter-firework-${color}`}
          style={
            {
              "--winter-place": place,
              "--winter-delay": `${at}s`,
            } as CSSProperties
          }
          viewBox="-17 -17 34 34"
          aria-hidden="true"
          focusable="false"
        >
          <g className="winter-firework-rays">
            {rays.map((angle) => (
              <g key={angle} transform={`rotate(${angle})`}>
                <path d="M0-4.5V-9.5" />
                <circle cy="-13" r={angle % 90 ? 1.1 : 1.6} />
              </g>
            ))}
          </g>
          <path
            className="winter-confetti"
            d="m-9 3 2-1 1 1.5-2 1Zm7-6 1-2 1.5 1-1 2Zm8 4 2-1 1 1.5-2 1ZM-3 8l1.5-1 1 1.5-1.5 1Zm-8-10 1.5-1 1 1.5-1.5 1Z"
          />
        </svg>
      ))}
    </span>
  );
}

/** Wide scenes draw one pixel per unit on a 240px stage with the ground at y=31. */
function SceneStage({ name, children }: { name: string; children: ReactNode }) {
  return (
    <span className="winter-art winter-scene">
      <svg
        className={`winter-stage winter-stage-${name}`}
        viewBox="0 0 240 34"
        aria-hidden="true"
        focusable="false"
      >
        {children}
      </svg>
    </span>
  );
}

function PowderBurst({ x, at }: { x: number; at: number }) {
  return (
    <g transform={`translate(${x} 31)`}>
      <path
        className="winter-puff"
        style={{ "--winter-delay": `${at}s` } as CSSProperties}
        d="M-12-2h.1M-8-6h.1M-3-9h.1M3-9h.1M8-6h.1M12-2h.1"
      />
    </g>
  );
}

/** Two snowballs roll in, stack up, get dressed by the wind and wave. */
function SnowmanScene() {
  return (
    <SceneStage name="snowman">
      <path className="winter-roll-track" d="M14 31.5H120" pathLength="1" />
      <path
        className="winter-roll-track winter-roll-track-back"
        d="M228 31.5H141"
        pathLength="1"
      />
      <g className="winter-snowman-sway">
        <g className="winter-snowman-base">
          <g className="winter-snowman-base-size">
            <circle className="winter-snowball" cy="-7.5" r="7.5" />
            <g className="winter-snowman-base-spin">
              <path
                className="winter-snow-dent"
                d="M-4-1.5Q-1.5-4 1.5-3.5M-1 4q2.5.5 4.5-1.5"
              />
            </g>
          </g>
        </g>
        <g className="winter-snowman-arm">
          <path
            className="winter-twig"
            d="M126 21 135 14m-3 2.3.5-4m-.5 4 4.5-.3"
          />
        </g>
        <path
          className="winter-twig winter-snowman-prop"
          d="M113.5 21l-9 3m3.5-1-1.5-3"
        />
        <g className="winter-snowman-head-x">
          <g className="winter-snowman-head-y">
            <circle className="winter-snowball" r="5.4" />
          </g>
        </g>
        <g className="winter-snowman-prop">
          <circle className="winter-coal" cx="118.5" cy="11.5" r=".9" />
          <circle className="winter-coal" cx="122.8" cy="11.5" r=".9" />
          <path className="winter-carrot" d="m120.7 13 6 1.4-6 1.1Z" />
          <path
            className="winter-coal-buttons"
            d="M120.5 21.5h.1M120.5 25.5h.1"
          />
        </g>
        <path
          className="winter-scarf winter-snowman-scarf"
          d="M115 17q5 3 10.5 0l.5 2.5q-2 1.2-3.5 1.4l1.5 6-3 .6-1.3-6.3q-3 0-5.2-1.7Z"
        />
        <g className="winter-snowman-hat-x">
          <g className="winter-snowman-hat-y">
            <g className="winter-snowman-hat-turn">
              <path
                className="winter-hat"
                d="M-6.5 2.2h13V.8H4V-4.6H-4V.8h-2.5Z"
              />
              <path className="winter-red" d="M-4-1h8V.8h-8Z" />
            </g>
          </g>
        </g>
      </g>
      <PowderBurst x={120} at={5.6} />
    </SceneStage>
  );
}

function Fox({ pose, snowy = false }: { pose: string; snowy?: boolean }) {
  return (
    <g className={`winter-fox winter-fox-${pose}`}>
      <g className="winter-fox-lift">
        <path
          className="winter-fox-coat"
          d="M9 8.5Q3 10-4 4.5-6 11.5 1 13q5 .6 9-1.5Z"
        />
        <path
          className="winter-fox-white"
          d="M-4 4.5q-2 6 2.5 7.8Q-1 8.5 0 7Z"
        />
        <g className="winter-fox-legs">
          <path className="winter-fox-leg" d="M11 11.5V16M22 11.5V16" />
          <path className="winter-fox-leg" d="M14 11.5V16M19 11.5V16" />
        </g>
        <path
          className="winter-fox-coat"
          d="M6.5 9Q8 5.5 14 6h7q4 .5 4 3.5 0 3.5-5 3.5H11q-4.5 0-4.5-4Z"
        />
        <path
          className="winter-fox-coat"
          d="M22 7 23.5 1.2 26.3 4h2.2L30.5 1 31.2 5.5 35.5 8.5Q33.5 11 28 11q-5 0-6-4Z"
        />
        <path
          className="winter-fox-white"
          d="M27 11Q33 11.2 35.5 8.5L30.5 8Q28 8.5 27 11Z"
        />
        <circle className="winter-coal" cx="29.3" cy="6.5" r=".8" />
        <circle className="winter-coal" cx="35" cy="8.4" r="1" />
        {snowy && (
          <path className="winter-snowball" d="M31 7q2-3 5 .5-1.5 1.5-5-.5Z" />
        )}
      </g>
    </g>
  );
}

function Mouse({ visit }: { visit: string }) {
  return (
    <g className={`winter-mouse winter-mouse-${visit}`}>
      <path className="winter-mouse-coat" d="M-5 6Q-6-1 0-2q5 .5 6.5 5L4 6Z" />
      <circle className="winter-mouse-coat" cx="-1.5" cy="-2.5" r="2.3" />
      <circle className="winter-mouse-ear" cx="-1.5" cy="-2.5" r="1.1" />
      <circle className="winter-coal" cx="2.3" cy="1" r=".8" />
      <circle className="winter-mouse-ear" cx="6.3" cy="3" r=".9" />
    </g>
  );
}

/** A fox pounces on a mouse, lands head first in the snow and misses. */
function FoxScene() {
  return (
    <SceneStage name="fox">
      <Mouse visit="ahead" />
      <Mouse visit="behind" />
      <Fox pose="stalk" />
      <g className="winter-fox-dive">
        <g transform="translate(0 31)">
          <path className="winter-fox-leg" d="M133-8l5-5.5M129-9l2.5-6.5" />
          <path className="winter-fox-coat" d="M121 1q-1-11 6.5-11T135 1Z" />
          <path
            className="winter-fox-coat"
            d="M126-9Q117-11 119-20q7 1.5 9.5 9.5Z"
          />
          <path
            className="winter-fox-white"
            d="M119-20q-1 4.5 1 7l3.5-3.5Q121.5-19 119-20Z"
          />
        </g>
      </g>
      <g transform="translate(236 0) scale(-1 1)">
        <Fox pose="puzzled" snowy />
      </g>
      <Fox pose="leave" snowy />
      <path
        className="winter-snowball"
        d="M78 32.5q3-3.5 10-3t11 3M112 32.5q3-4.5 14-4t17 4"
      />
      <PowderBurst x={127} at={5.1} />
      <PowderBurst x={122} at={7.13} />
    </SceneStage>
  );
}

/** The sleigh stops to leave a present, which opens on its own. */
function SleighScene() {
  return (
    <SceneStage name="sleigh">
      <path className="winter-roll-track" d="M6 31.5H196" pathLength="1" />
      <g className="winter-gift-x">
        <g className="winter-gift-y">
          <path
            className="winter-star-rays"
            d="M74 1.5v2M74 17v2M65.5 10h-2M84.5 10h-2M68 4l-1.3-1.3M80 4l1.3-1.3M68 16l-1.3 1.3M80 16l1.3 1.3"
          />
          <path
            className="winter-gold winter-gift-star"
            d="M74 4.5 75.5 8.2 79.5 8.5 76.5 11 77.5 15 74 12.8 70.5 15 71.5 11 68.5 8.5 72.5 8.2Z"
          />
          <path className="winter-green" d="M67.5 22.5h13v9h-13Z" />
          <path className="winter-gold" d="M72.8 22.5h2.4v9h-2.4Z" />
          <g className="winter-gift-lid">
            <path className="winter-green" d="M66.5 19.8h15v3h-15Z" />
            <path
              className="winter-gold"
              d="M72.8 19.8h2.4v3h-2.4ZM74 19.8q-5-.4-3.5-3.3 3-.4 3.5 3.3.5-3.7 3.5-3.3 1.5 2.9-3.5 3.3Z"
            />
          </g>
        </g>
      </g>
      <g className="winter-sleigh">
        <path className="winter-rein" d="M29 17Q42 23 56 19" />
        <path className="winter-gold" d="M6 13q0-6 6-6t6 6v6H6Z" />
        <path className="winter-green" d="M10 5.5h7v7h-7Z" />
        <path className="winter-shine" d="M13.5 5.5v7M10 9h7" />
        <path className="winter-red" d="M18.5 19q-.5-9 4-9t5 9Z" />
        <path
          className="winter-snowball"
          d="M20.5 9.5h5.5q.5 5-2.5 5.5-3.5-.5-3-5.5Z"
        />
        <path className="winter-face" d="M21 7.5h5v3h-5Z" />
        <path className="winter-red" d="M20.5 8Q20 2.5 24.5 2q-1 2.5 2 6Z" />
        <path
          className="winter-red"
          d="M1 13.5Q3 11 5 14q1 3.5 5 3.5h13q4 0 5.5-4l3 .5q0 8.5-7 9.5H9q-7-.5-8-10Z"
        />
        <path
          className="winter-runner"
          d="M9 23.5V27M23 23.5V27M4 27h24q6 0 5.5-5"
        />
        <g className="winter-deer">
          <g className="winter-deer-legs">
            <path d="M52 20v7M67 20v7" />
            <path d="M55 20v7M64 20v7" />
          </g>
          <path
            className="winter-deer-coat"
            d="M49 16.5q0-3.5 6-3.5h8l5-7.5 3.5 1.5-2.5 8q0 6.5-6 6.5h-9q-5 0-5-5Z"
          />
          <path
            className="winter-deer-coat"
            d="M67 4.5q4-2.5 7 .5l2.5 1.5q-1 3-5 2.5-4-.5-4.5-4.5Z"
          />
          <path
            className="winter-antlers"
            d="M69 4Q66 2 65.5-2M67 2q-3 .5-4.5-1.5M70.5 3.5Q71 1 74-1M71.5 1.5 71-1.5"
          />
          <circle className="winter-coal" cx="71.5" cy="5.3" r=".8" />
          <circle className="winter-red" cx="76" cy="6.6" r="1.3" />
        </g>
      </g>
      <PowderBurst x={74} at={5} />
    </SceneStage>
  );
}

const bullfinch = { id: "bullfinch", durationMs: 11000, Art: Bullfinch };
const midnight = {
  id: "midnight-clock",
  durationMs: 11500,
  Art: MidnightClock,
};
const snowman = { id: "snowman-build", durationMs: 12000, Art: SnowmanScene };
const fox = { id: "fox-pounce", durationMs: 11500, Art: FoxScene };
const sleigh = { id: "sleigh-delivery", durationMs: 12500, Art: SleighScene };

/** Every stage keeps the snow, icicles and bell, and adds its own objects. */
function winterStage(
  stage: SeasonalStage | "wonderland",
  {
    Figure,
    Hanging,
    Topper,
    scenes,
  }: {
    /** Stands on the sidebar and chat rims. */
    Figure: ComponentType;
    /** Hangs beside the icicles inside the chat. */
    Hanging: ComponentType;
    /** Dresses the toast bell. */
    Topper?: ComponentType;
    scenes: NonNullable<SeasonalVisuals["scenes"]>;
  },
): SeasonalVisuals {
  function trim(art: ReactNode) {
    return function StageTrim() {
      return (
        <span className="winter-trim" data-winter-stage={stage}>
          {art}
        </span>
      );
    };
  }

  return {
    Atmosphere: Snowfall,
    ornaments: {
      composer: trim(<ComposerSnow />),
      "sidebar-rim": trim(<FigureSnow Figure={Figure} />),
      "chat-rim": trim(<ChatSnow Figure={Figure} />),
      "chat-hang": trim(
        <span className="winter-art winter-hang">
          <Icicles />
          <Hanging />
        </span>,
      ),
      avatar: trim(<FrostFrame />),
      "toast-rim": trim(<PlainSnow />),
      "toast-emblem": trim(<ToastBell Topper={Topper} />),
    },
    scenes,
  };
}

const wonderland = winterStage("wonderland", {
  Figure: PineGrove,
  Hanging: Crystals,
  scenes: [snowman, bullfinch, fox],
});

export const winterWonderland: SeasonalVisualTheme = () => wonderland;

const christmasStages = {
  ambient: winterStage("ambient", {
    Figure: AdventCandles,
    Hanging: ConeGarland,
    Topper: SprigTopper,
    scenes: [snowman, sleigh, fox],
  }),
  buildup: winterStage("buildup", {
    Figure: Presents,
    Hanging: StringLights,
    Topper: BowTopper,
    scenes: [snowman, sleigh, bullfinch],
  }),
  celebration: winterStage("celebration", {
    Figure: ChristmasTree,
    Hanging: Baubles,
    Topper: HollyTopper,
    scenes: [bullfinch, sleigh, snowman],
  }),
  "new-year-countdown": winterStage("new-year-countdown", {
    Figure: CountdownRim,
    Hanging: CountdownWatch,
    Topper: StarTopper,
    scenes: [snowman, midnight, sleigh],
  }),
  "new-year": winterStage("new-year", {
    Figure: Toasting,
    Hanging: PartyBunting,
    Topper: StarTopper,
    scenes: [bullfinch, midnight, sleigh],
  }),
  afterglow: winterStage("afterglow", {
    Figure: SnowmanAndSled,
    Hanging: Lantern,
    scenes: [fox, sleigh, bullfinch],
  }),
} satisfies Record<SeasonalStage, SeasonalVisuals>;

export const christmasAndNewYear: SeasonalVisualTheme = (stage) =>
  christmasStages[stage];
