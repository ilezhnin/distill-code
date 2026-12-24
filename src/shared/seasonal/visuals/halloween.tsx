import type { CSSProperties, ReactNode } from "react";
import type { SeasonalVisualTheme, SeasonalVisuals } from "./theme";
import "./halloween.css";

const web =
  "M1 1 48 3M1 1 41 13M1 1 30 25M1 1 16 36M1 1 3 45M15 2Q12 4 14 5Q11 5 10 8Q7 7 6 12Q3 10 2 14M28 2Q23 6 25 8Q19 9 18 14Q13 14 10 21Q6 19 2 25M42 3Q34 8 36 11Q28 14 26 21Q18 21 14 31Q7 28 3 39";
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

/** Edge art shares one coordinate system: everything stands on y=8. */
function EdgeArt({ width, children }: { width: number; children: ReactNode }) {
  return (
    <svg
      viewBox={`0 0 ${width} 9`}
      style={{ width }}
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

const leaf =
  "M5 .2 5.9 2 7.2 1.4 6.9 3.7 8.4 2.6 8.9 3.6 9.9 3.9 8.9 5 9.2 5.6 6.9 6.9 7.1 7.7 5.3 7.4 5.2 9.6H4.8L4.7 7.4 2.9 7.7 3.1 6.9.8 5.6 1.1 5 .1 3.9 1.1 3.6 1.6 2.6 3.1 3.7 2.8 1.4 4.1 2Z";

/** One web, spun from the top of a single post down to the edge. */
function PostWeb() {
  return (
    <EdgeArt width={50}>
      <path
        className="halloween-thread"
        d="M2.3 1 46 8M2.3 1 30 8M2.3 1 18 8M2.3 1 9.5 8M17.6 3.45Q14.5 2.8 12 3.45 9.8 2.9 7.8 3.45 6.2 3 4.8 3.45M30.7 5.55Q25 4.6 20.3 5.55 16.2 4.8 12.5 5.55 9.6 5 7 5.55"
      />
      <path
        className="halloween-post"
        d="M.6 8 1.4.4h1.8l.5 6.3Q9.6 6.4 13 8.4H.6Z"
      />
      <path
        className="halloween-spider-legs"
        d="M34.5 5.5 36.5 7 34.5 8.3M41.5 5.5 39.5 7l2 1.3"
      />
      <circle className="halloween-spider" cx="38" cy="6.6" r="1.7" />
    </EdgeArt>
  );
}

function PumpkinPatch() {
  return (
    <EdgeArt width={48}>
      <path className="halloween-stone" d="M3 8V3.5Q3 .7 6.5.7T10 3.5V8Z" />
      <path className="halloween-stone-mark" d="M6.5 2.5v3.2M5.1 3.6h2.8" />
      <path className="halloween-stalk" d="M22 2.4 22.4.4h1.7l-.3 2Z" />
      <path
        className="halloween-gourd"
        d="M23 2Q29.8 1 29.8 5.1 29.8 8.2 26.5 8.2h-7Q16.2 8.2 16.2 5.1 16.2 1 23 2Z"
      />
      <path
        className="halloween-carved"
        d="m19.2 4.6 1.3-1.5L21.8 4.6ZM24.2 4.6l1.3-1.5 1.3 1.5ZM19.3 5.6h7.4Q26 7.6 23 7.6t-3.7-2Z"
      />
      <path className="halloween-stalk" d="M37.5 4.2 38 2.6h1.4l-.2 1.6Z" />
      <path
        className="halloween-gourd"
        d="M38.4 3.9Q43.2 3.1 43.2 6 43.2 8.2 41 8.2h-5.2Q33.6 8.2 33.6 6 33.6 3.1 38.4 3.9Z"
      />
      <path
        className="halloween-gourd-ribs"
        d="M37 4.2q-1.6 2 0 4M39.8 4.2q1.6 2 0 4"
      />
    </EdgeArt>
  );
}

function RimTrim() {
  return (
    <span className="halloween-art halloween-trim">
      <PostWeb />
      <PumpkinPatch />
    </span>
  );
}

function ComposerTrim() {
  return (
    <span className="halloween-art halloween-trim halloween-composer">
      <EdgeArt width={46}>
        <path
          className="halloween-leaf-litter"
          d="M1 9Q4 6.3 9 7.1T18 6.8 27 7.1 35 7 45 9Z"
        />
        <path
          className="halloween-leaf-copper"
          transform="translate(1 1.2) rotate(-24 5 5) scale(.8)"
          d={leaf}
        />
        <path
          className="halloween-leaf-rust"
          transform="translate(21 1.4) rotate(28 5 5) scale(.78)"
          d={leaf}
        />
        <path
          className="halloween-leaf-amber"
          transform="translate(10.5 .2) rotate(4 5 5) scale(.86)"
          d={leaf}
        />
        <path
          className="halloween-post"
          d="M34 3.6q3.5-2 7 0l-.4 1.3h-6.2ZM37 2.4 37.2.8h.9l-.1 1.6Z"
        />
        <path
          className="halloween-leaf-amber"
          d="M34.7 4.9h5.6Q40 7.6 37.5 8.4 35 7.6 34.7 4.9Z"
        />
      </EdgeArt>
    </span>
  );
}

function AvatarFrame() {
  return (
    <span className="halloween-art halloween-frame">
      <svg viewBox="0 0 12 12" aria-hidden="true" focusable="false">
        <path className="halloween-stalk" d="M5.3 3.2 5.6.8h1.9L7.2 3.2Z" />
        <path
          className="halloween-gourd"
          d="M6 2.9Q11.6 2 11.6 6.6 11.6 11 8.5 11h-5Q.4 11 .4 6.6.4 2 6 2.9Z"
        />
        <path
          className="halloween-carved"
          d="m2.5 6.2 1.5-2 1.5 2Zm4 0 1.5-2 1.5 2ZM2.5 7.5h7Q8.8 9.9 6 9.9T2.5 7.5Z"
        />
      </svg>
      <svg viewBox="0 0 12 12" aria-hidden="true" focusable="false">
        <path className="halloween-bat" d={bat} />
      </svg>
    </span>
  );
}

const bat =
  "M6 4.9 5.2 3.4 4.9 5Q3 2.7.4 3.4 1.9 5 1.5 7 3 6.2 4 7.5 5.2 7 6 9.2 6.8 7 8 7.5 9 6.2 10.5 7 10.1 5 11.6 3.4 9 2.7 7.1 5L6.8 3.4Z";

function ToastPumpkin() {
  return (
    <span className="halloween-art halloween-emblem">
      <svg viewBox="0 0 28 28" aria-hidden="true" focusable="false">
        <path
          className="halloween-stalk"
          d="M12.3 8.2Q12.5 4.8 15.8 3.4L17.4 5.2Q15.6 6.2 15.7 8.2Z"
        />
        <path
          className="halloween-gourd"
          d="M14 7.8C20.5 5.2 25.2 9.3 25.2 15.6 25.2 21.3 21.5 24.4 17.8 24H10.2C6.5 24.4 2.8 21.3 2.8 15.6 2.8 9.3 7.5 5.2 14 7.8Z"
        />
        <path
          className="halloween-gourd-ribs"
          d="M10.6 8.2Q6.6 11.5 7.4 17M17.4 8.2Q21.4 11.5 20.6 17"
        />
        <path
          className="halloween-carved"
          d="M7.3 14.6 10 10.7 12.3 14.6ZM15.7 14.6 18 10.7 20.7 14.6ZM14 13.8 15.1 15.8H12.9ZM6.8 16.8 9.3 17.9 11 17.2 12.6 18.4 14 17.7 15.4 18.4 17 17.2 18.7 17.9 21.2 16.8Q20.3 21.9 14 21.9T6.8 16.8Z"
        />
      </svg>
    </span>
  );
}

const eyePairs = [
  { x: 30, y: 23, scale: 0.9, delay: 0.7 },
  { x: 62, y: 18, scale: 0.8, delay: 1.4 },
  { x: 97, y: 24, scale: 1, delay: 1 },
  { x: 132, y: 17, scale: 1.05, delay: 1.9 },
  { x: 171, y: 23, scale: 0.85, delay: 0.5 },
];

function EyePair({ x, y, scale, delay }: (typeof eyePairs)[number]) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      <g
        className="halloween-eye-pair"
        style={{ "--halloween-delay": `${delay}s` } as CSSProperties}
      >
        <path d="M-12.5-1.5Q-6-5.5-1.5 1.5-9.5 4.5-12.5-1.5ZM12.5-1.5Q6-5.5 1.5 1.5 9.5 4.5 12.5-1.5Z" />
        <path className="halloween-pupils" d="M-6.7-2v3.4M6.7-2v3.4" />
      </g>
    </g>
  );
}

/** Eyes blink from a dark hedge, and one pair turns out to be a cat. */
function BlinkingEyes() {
  const [first, second, third, cat, last] = eyePairs;
  return (
    <svg
      className="halloween-art halloween-scene halloween-eyes"
      viewBox="0 0 200 34"
      aria-hidden="true"
      focusable="false"
    >
      <g className="halloween-flight">
        <path
          className="halloween-bat"
          transform="translate(-9 -9) scale(1.5)"
          d={bat}
        />
      </g>
      <g className="halloween-hedge">
        <g className="halloween-cat">
          <path d="M115 30 117 5.5 124.5 11.5Q132 9.5 139.5 11.5L147 5.5 149 30Z" />
        </g>
        <path d="M1 35V24Q5 15 15 18 20 9.5 34 14 45 6.5 57 11.5 70 6.5 80 15 91 10 104 16 118 13 130 18 142 12 156 15 170 10 181 17 194 15 199 24V35Z" />
        {[first, second, third, last].map((pair) => (
          <EyePair key={pair.x} {...pair} />
        ))}
        <g className="halloween-cat">
          <EyePair {...cat} />
        </g>
      </g>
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
    "sidebar-rim": RimTrim,
    "chat-rim": RimTrim,
    avatar: AvatarFrame,
    "toast-rim": RimTrim,
    "toast-emblem": ToastPumpkin,
  },
  scenes: [
    { id: "blinking-eyes", durationMs: 10800, Art: BlinkingEyes },
    { id: "pumpkin-vigil", durationMs: 19900, Art: PumpkinVigil },
  ],
};

export const halloween: SeasonalVisualTheme = () => visuals;
