import type { CSSProperties } from "react";
import type { SeasonalVisualTheme, SeasonalVisuals } from "./theme";
import "./halloween.css";

const web =
  "M1 1 48 3M1 1 41 13M1 1 30 25M1 1 16 36M1 1 3 45M15 2Q12 4 14 5Q11 5 10 8Q7 7 6 12Q3 10 2 14M28 2Q23 6 25 8Q19 9 18 14Q13 14 10 21Q6 19 2 25M42 3Q34 8 36 11Q28 14 26 21Q18 21 14 31Q7 28 3 39";
const lantern =
  "M1 3 6 0.6 11 3M2 3h8l0.7 4.4H1.3ZM4.7 6.5Q4.4 5.5 6 4Q7.6 5.5 7.3 6.5Z";

function Atmosphere() {
  return (
    <span className="halloween-art halloween-atmosphere" aria-hidden="true">
      <svg
        className="halloween-web"
        viewBox="0 0 50 46"
        aria-hidden="true"
        focusable="false"
      >
        <path d={web} />
      </svg>
      <svg
        className="halloween-web"
        viewBox="0 0 50 46"
        aria-hidden="true"
        focusable="false"
      >
        <path d={web} />
      </svg>
      {Array.from({ length: 30 }, (_, index) => {
        const kind = ["dust", "ember", "leaf"][index % 3];
        const style = {
          left: `${(index * 37 + 7) % 100}%`,
          top: `${(index * 53 + 11) % 100}%`,
          animationDelay: `-${index * 1.13}s`,
          animationDuration: `${7 + (index % 7) * 1.4}s`,
        } satisfies CSSProperties;
        return (
          <span
            key={style.left}
            className={`halloween-${kind}`}
            style={style}
          />
        );
      })}
    </span>
  );
}

function ComposerTrim() {
  return (
    <span className="halloween-art halloween-trim halloween-composer">
      <svg viewBox="0 0 32 7" aria-hidden="true" focusable="false">
        <path d="M1 6Q5 1 18 2Q14 6 1 6ZM2 6l12-3M19 6Q23 3 30 4Q27 6 19 6Z" />
      </svg>
    </span>
  );
}

function LedgeTrim() {
  return (
    <span className="halloween-art halloween-trim halloween-ledge">
      <svg viewBox="0 0 42 7" aria-hidden="true" focusable="false">
        <path d="M1 0v7M1 0l13 7M1 0l26 7M1 0l40 3M9 1q-2 1-1 3-4-1-4 2-2-1-3 0m17-5q-3 1-3 3-4-1-5 1m17-3q-2 1-2 4M31 6h8" />
      </svg>
    </span>
  );
}

function AvatarFrame() {
  return (
    <span className="halloween-art halloween-frame">
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M8 4Q12 0 16 4" />
        <path
          className="halloween-rivets"
          d="M4 7h.1M20 7h.1M4 20h.1M20 20h.1"
        />
      </svg>
    </span>
  );
}

function ToastTrim() {
  return (
    <span className="halloween-art halloween-trim halloween-toast">
      <svg viewBox="0 0 12 8" aria-hidden="true" focusable="false">
        <path d={lantern} />
      </svg>
      <svg viewBox="0 0 50 46" aria-hidden="true" focusable="false">
        <path d={web} />
      </svg>
    </span>
  );
}

const eyePairs = [
  { x: 15, y: 14, scale: 1, delay: 0 },
  { x: 37, y: 27, scale: 0.86, delay: 850 },
  { x: 76, y: 10, scale: -0.94, delay: 1500 },
  { x: 101, y: 24, scale: -0.8, delay: 2100 },
];

function BlinkingEyes() {
  return (
    <svg
      className="halloween-art halloween-scene halloween-eyes"
      viewBox="0 0 116 34"
      aria-hidden="true"
      focusable="false"
    >
      {eyePairs.map(({ x, y, scale, delay }) => (
        <g
          key={x}
          transform={`translate(${x} ${y}) scale(${scale} ${Math.abs(scale)})`}
        >
          <g
            className="halloween-eye-pair"
            style={{ animationDelay: `${delay}ms` }}
          >
            <path d="M-13 0q5-5 11 0-5 4-11 0ZM2 0q5-5 11 0-5 4-11 0Z" />
            <path className="halloween-pupils" d="M-7-1.6v3M8-1.6v3" />
          </g>
        </g>
      ))}
    </svg>
  );
}

function Moth({ variant }: { variant: "first" | "second" }) {
  return (
    <g className={`halloween-moth halloween-moth-${variant}`}>
      <g className="halloween-moth-flutter">
        <path d="M0 1C-1-2-3-4-5-3-6 0-3 2-2 2L-3 4 0 2 3 4 2 2C5 1 6-1 5-3 3-4 1-2 0 1Z" />
        <path
          className="halloween-moth-veins"
          d="M0-2v4m0-3-1-2m1 2 1-2M-3-1l2 2m4-2L1 1"
        />
      </g>
    </g>
  );
}

function PumpkinVigil() {
  return (
    <svg
      className="halloween-art halloween-scene halloween-vigil"
      viewBox="0 0 116 34"
      aria-hidden="true"
      focusable="false"
    >
      <path
        className="halloween-gust"
        d="M6 19q14-5 27 0t24-1 25-1M0 24q14-4 28-1t25-1 25-2M17 28q15-5 29-2t23-2"
      />
      <g className="halloween-pumpkin">
        <path className="halloween-bounce" d="M51 32q19-2 39 0" />
        <path className="halloween-stem" d="M68 21q-1-4 3-4l1 1-2 3Z" />
        <path
          className="halloween-rind"
          d="M69 21c-9-4-15 3-12 8 2 4 7 3 12 3s10 1 12-3c3-5-3-12-12-8Z"
        />
        <path className="halloween-ribs" d="M64 21q-6 6-1 10m11-10q5 6 1 10" />
        <path
          className="halloween-carving"
          d="m62 26 4-3 1 3Zm9 0 1-3 4 3Zm-8 2 4 1 1-1 2 1 5-1q-5 5-12 0Z"
        />
        <path
          className="halloween-flame"
          d="m62 26 4-3 1 3Zm9 0 1-3 4 3Zm-8 2 4 1 1-1 2 1 5-1q-5 5-12 0Z"
        />
        <path
          className="halloween-sparks"
          d="M63 18h.1M69 15h.1M75 18h.1M79 20h.1M59 20h.1"
        />
        <path
          className="halloween-smoke"
          d="M69 19c2-4-10-4-9-8s-7-3-10-6m21 12c0-3-7-4-7-7s-4-3-7-5"
        />
      </g>
      <Moth variant="first" />
      <Moth variant="second" />
    </svg>
  );
}

const visuals: SeasonalVisuals = {
  Atmosphere,
  ornaments: {
    composer: ComposerTrim,
    ledge: LedgeTrim,
    avatar: AvatarFrame,
    toast: ToastTrim,
  },
  scenes: [
    { id: "blinking-eyes", durationMs: 4500, Art: BlinkingEyes },
    { id: "pumpkin-vigil", durationMs: 19900, Art: PumpkinVigil },
  ],
};

export const halloween: SeasonalVisualTheme = () => visuals;
