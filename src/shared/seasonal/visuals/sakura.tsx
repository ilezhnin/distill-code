import type { AnimationEvent, CSSProperties, ReactNode } from "react";
import type {
  SeasonalArtProps,
  SeasonalVisuals,
  SeasonalVisualTheme,
} from "./theme";
import "./sakura.css";

const petalOutline =
  "M0 4.4C-2.4 2.3-4.1-1.8-1.4-4.5L0-3.2l1.4-1.3C4.1-1.8 2.4 2.3 0 4.4Z";

function Petal() {
  return (
    <>
      <path className="sakura-petal" d={petalOutline} fill="currentColor" />
      <path
        d="M0 3.2Q.4 1.1 0-.9"
        fill="none"
        stroke="var(--sakura-vein)"
        strokeWidth=".65"
      />
    </>
  );
}

function Blossom() {
  return (
    <>
      {[0, 72, 144, 216, 288].map((angle) => (
        <g
          key={angle}
          transform={`rotate(${angle}) translate(0 -3.5) scale(.85)`}
        >
          <Petal />
        </g>
      ))}
      <circle r="1.65" fill="var(--sakura-pollen)" />
      <path
        d="M0 .5V-1m-.6 1.1-1 .6m2.2-.6 1 .6"
        stroke="var(--sakura-branch)"
        strokeWidth=".45"
      />
    </>
  );
}

/** The approved V3 motion runs at 20 frames per second. */
const FRAMES_PER_SECOND = 20;

/**
 * Step both petal animations on one shared frame grid, so the compositor has
 * nothing to draw between frames. CSS can only ease between keyframes, not
 * step a whole iteration.
 */
function stepPetal(event: AnimationEvent<HTMLElement>) {
  if (event.animationName !== "sakura-drift") return;
  for (const { effect } of (event.target as Element).getAnimations()) {
    const seconds = Number(effect?.getComputedTiming().duration) / 1000;
    effect?.updateTiming({ easing: `steps(${seconds * FRAMES_PER_SECOND})` });
  }
}

function Atmosphere({ intensity }: SeasonalArtProps) {
  const count = Math.ceil(intensity * 38);
  return (
    <span className="sakura-art sakura-atmosphere" onAnimationStart={stepPetal}>
      {Array.from({ length: count }, (_, index) => {
        const row = (index * 67 + 11) % 100;
        const depth = index % 3;
        // Every petal travels the same 720px, so the fastest one moves 1.3px
        // per frame however wide the window is.
        const duration = 36 - depth * 5 + (index % 6);
        const elapsed = duration * (((index * 37 + 5) % 101) / 101);
        return (
          <span
            key={row}
            className="sakura-drift sakura-motion"
            style={
              {
                "--petal-column": `${(index * 43 + 17) % 101}%`,
                "--petal-row": `${row}%`,
                "--petal-duration": `${duration}s`,
                "--petal-delay": `${-Math.round(elapsed * FRAMES_PER_SECOND) / FRAMES_PER_SECOND}s`,
                // Each tumble restart wakes the main thread. Half-second
                // phases let petals share those restarts.
                "--tumble-delay": `${-Math.round(elapsed * 2) / 2}s`,
                "--petal-rise": `${12 + (index % 7) * 4}px`,
                "--petal-size": `${2 + depth * 1.6 + (index % 2) * 0.6}px`,
                "--petal-opacity": 0.27 + depth * 0.23,
              } as CSSProperties
            }
          >
            <svg aria-hidden="true" viewBox="-5 -5 10 10">
              <Petal />
            </svg>
          </span>
        );
      })}
    </span>
  );
}

/** Edge art shares one coordinate system: the branch rests on y=8. */
function EdgeArt({
  width,
  flip = false,
  children,
}: {
  width: number;
  flip?: boolean;
  children: ReactNode;
}) {
  return (
    <svg
      aria-hidden="true"
      viewBox={`0 0 ${width} 9`}
      style={{ width, scale: flip ? "-1 1" : undefined }}
    >
      {children}
    </svg>
  );
}

function SmallBlossom({ x, y, size }: { x: number; y: number; size: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${x * 7}) scale(${size})`}>
      <Blossom />
    </g>
  );
}

/** A flowering twig lying along the edge. */
function Sprig({ flip }: { flip?: boolean }) {
  return (
    <EdgeArt width={74} flip={flip}>
      <path
        d="M1 7.8Q18 8.5 34 7.7T73 7.4M27 7.9Q33 5.5 39 4.2M52 7.6Q57 6 62 5.2"
        fill="none"
        stroke="var(--sakura-branch)"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <path
        d="M20 7.9Q22 3.5 27.5 3.2 27 7 20 7.9ZM44 7.7Q46 4 51 4.2 50 7.5 44 7.7Z"
        fill="var(--sakura-leaf)"
      />
      <SmallBlossom x={12} y={4.3} size={0.56} />
      <SmallBlossom x={38} y={4.3} size={0.54} />
      <g transform="translate(63 4.6) rotate(74) scale(.72)">
        <Petal />
      </g>
      <g transform="translate(65.5 6) rotate(108) scale(.6)">
        <Petal />
      </g>
    </EdgeArt>
  );
}

function Rim() {
  return (
    <span className="sakura-art sakura-trim">
      <Sprig />
      <Sprig flip />
    </span>
  );
}

/** Fallen blossoms gathered at one end, a loose pair at the other. */
function Composer() {
  return (
    <span className="sakura-art sakura-trim sakura-composer">
      <EdgeArt width={34}>
        <SmallBlossom x={8} y={4.3} size={0.55} />
        <g transform="translate(20 6.3) rotate(82) scale(.62)">
          <Petal />
        </g>
        <g transform="translate(28.5 6.5) rotate(-76) scale(.54)">
          <Petal />
        </g>
      </EdgeArt>
      <Sprig flip />
    </span>
  );
}

function Avatar() {
  return (
    <span className="sakura-art sakura-avatar">
      <svg aria-hidden="true" viewBox="-7.6 -7.6 15.2 15.2">
        <Blossom />
      </svg>
      <svg aria-hidden="true" viewBox="-6 -6 12 12">
        <g transform="rotate(38) translate(-1.6 0)">
          <Petal />
        </g>
        <path d="M-1 4Q0-1.5 5-3.5 5.5 2.5-1 4Z" fill="var(--sakura-leaf)" />
      </svg>
    </span>
  );
}

function ToastBlossom() {
  return (
    <span className="sakura-art sakura-emblem">
      <svg
        aria-hidden="true"
        className="sakura-emblem-bloom sakura-motion"
        viewBox="-14 -14 28 28"
      >
        <path
          d="M4 6Q11 5 12 11.5 5 12.5 4 6ZM-4 6Q-11 5-12 11.5-5 12.5-4 6Z"
          fill="var(--sakura-leaf)"
        />
        <g transform="scale(1.5)">
          <Blossom />
        </g>
      </svg>
    </span>
  );
}

const clusters = [
  { at: 10, height: 25, direction: 1 },
  { at: 26, height: 21, direction: -1 },
  { at: 50, height: 32, direction: 1 },
  { at: 71, height: 24, direction: -1 },
  { at: 88, height: 28, direction: 1 },
];

function BlossomScene() {
  return (
    <span className="sakura-art sakura-scene">
      {clusters.map(({ at, height, direction }, index) => (
        <svg
          aria-hidden="true"
          key={at}
          className="sakura-cluster sakura-motion"
          viewBox="-17 0 34 34"
          style={
            {
              left: `${at}%`,
              "--cluster-size": height / 34,
              "--cluster-delay": `${index * 0.2}s`,
            } as CSSProperties
          }
        >
          <g transform={`translate(0 33) scale(${direction} 1)`}>
            <path
              className="sakura-stem sakura-motion"
              pathLength="1"
              d="M-12 .2Q-1-1.4 10 .2M0 0Q-3-13-6-24M-2-7q5-6 12-7"
              fill="none"
              stroke="var(--sakura-branch)"
              strokeWidth="1.15"
              strokeLinecap="round"
            />
            <path
              className="sakura-leaf sakura-motion"
              d="M-2-8Q-3-15-10-13q1 5 8 5M3-11q.4-5 6-6-.2 4.2-6 6"
              fill="var(--sakura-leaf)"
            />
            <g transform="translate(-6 -24)">
              <g className="sakura-bloom sakura-motion">
                <Blossom />
              </g>
            </g>
            <g transform="translate(10 -14) scale(.65)">
              <g className="sakura-bloom sakura-side-bloom sakura-motion">
                <Blossom />
              </g>
            </g>
            <ellipse
              className="sakura-leaf sakura-motion"
              cx="4"
              cy="-5"
              rx="2"
              ry="1.2"
              fill="var(--sakura-petal-back)"
            />
          </g>
        </svg>
      ))}
      {[17, 48, 74, 33, 60, 86, 24].map((at, index) => (
        <svg
          aria-hidden="true"
          key={at}
          className="sakura-shed sakura-motion"
          viewBox="-5 -5 10 10"
          style={
            {
              left: `${at}%`,
              "--petal-delay": `${3.6 + index * 0.75}s`,
            } as CSSProperties
          }
        >
          <Petal />
        </svg>
      ))}
    </span>
  );
}

function Bell() {
  return (
    <svg aria-hidden="true" className="sakura-bell" viewBox="0 0 50 34">
      <g className="sakura-bell-drop sakura-motion">
        <g className="sakura-bell-sway sakura-motion">
          <path d="M22 0v11m0 9v5" stroke="var(--sakura-branch)" fill="none" />
          <path
            d="M15 18c0-5 3-8 7-8s7 3 7 8c0 4-14 4-14 0Z"
            fill="var(--sakura-glass)"
            stroke="var(--sakura-line)"
            strokeWidth="1.1"
          />
          <path
            d="M17 16q.7-3 3.6-4"
            stroke="var(--sakura-vein)"
            strokeLinecap="round"
            fill="none"
          />
          <g transform="translate(24 16) rotate(32) scale(.37)">
            <Petal />
          </g>
          <circle cx="22" cy="21" r="1.2" fill="var(--sakura-pollen)" />
          <path
            className="sakura-bell-tag sakura-motion"
            d="M20.5 24.5l3-.1q1.4 4.7 4.2 6.3l-3.5 1.5q-3.1-2.7-3.7-7.7Z"
            fill="var(--sakura-petal)"
            stroke="var(--sakura-branch)"
            strokeWidth=".55"
          />
        </g>
        {[1.9, 4.2, 7].map((delay) => (
          <circle
            key={delay}
            className="sakura-ring sakura-motion"
            cx="22"
            cy="15"
            r="7"
            fill="none"
            stroke="var(--sakura-line)"
            strokeWidth=".65"
            style={{ "--ring-delay": `${delay}s` } as CSSProperties}
          />
        ))}
      </g>
    </svg>
  );
}

function Swallow({ follower = false }: { follower?: boolean }) {
  return (
    <span
      className={`sakura-flight sakura-motion${follower ? " sakura-follower" : ""}`}
    >
      <svg aria-hidden="true" viewBox="-18 -13 29 26">
        <g
          stroke="var(--sakura-bird-edge)"
          strokeWidth=".65"
          strokeLinejoin="round"
        >
          <path
            className="sakura-far-wing sakura-motion"
            d="M3 0Q-.8-9-11-12q4 4 5 8l2 4Z"
            fill="var(--sakura-bird)"
          />
          <path
            d="M-4-1q-6 0-13-4l6.8 5-6.8 5q8-4 13-4Z"
            fill="var(--sakura-bird)"
          />
          <path
            d="M-8 0Q-2-3 4-2.7q3 0 4 2.5Q6 3 2 2.7-3 2.8-8 0Z"
            fill="var(--sakura-bird)"
          />
          <path
            d="M-2 1.6Q3-.4 7 .4q-.8 2.4-5.6 2.1Z"
            fill="var(--sakura-vein)"
            stroke="none"
          />
          <path
            className="sakura-near-wing sakura-motion"
            d="M3 .3Q.5 8-10 12q4.2-5 4.5-8.3L-2 0Z"
            fill="var(--sakura-wing)"
          />
        </g>
        <circle cx="5.6" cy="-1.2" r=".57" fill="var(--sakura-vein)" />
        <path d="m7.5-.65 3 .65-3.1.75" fill="var(--sakura-pollen)" />
      </svg>
      {[0, 1].map((index) => (
        <svg
          aria-hidden="true"
          key={index}
          className="sakura-wake sakura-motion"
          viewBox="-5 -5 10 10"
          style={{ "--wake-index": index } as CSSProperties}
        >
          <Petal />
        </svg>
      ))}
    </span>
  );
}

function GustScene() {
  return (
    <span className="sakura-art sakura-scene">
      <Bell />
      <svg
        aria-hidden="true"
        className="sakura-gust-lines sakura-motion"
        viewBox="0 0 180 34"
        preserveAspectRatio="none"
        fill="none"
        stroke="var(--sakura-line)"
        strokeWidth=".7"
        strokeLinecap="round"
      >
        <path d="M4 30c37-1 45-13 79-12 42 2 54-3 68-14M53 29c23-7 45 3 70-7s18-14 47-16M114 30c36-3 50-11 60-18" />
      </svg>
      {[8, 19, 30, 41, 52, 60, 25].map((at, index) => (
        <svg
          aria-hidden="true"
          key={at}
          className="sakura-lift sakura-motion"
          viewBox="-5 -5 10 10"
          style={
            {
              left: `${at}%`,
              "--petal-delay": `${2.2 + index * 0.55}s`,
              "--lift-height": `${13 + (index % 4) * 4}px`,
              "--lift-drift": `${13 + (index % 3) * 8}px`,
            } as CSSProperties
          }
        >
          <Petal />
        </svg>
      ))}
      <Swallow />
      <Swallow follower />
    </span>
  );
}

const visuals: SeasonalVisuals = {
  Atmosphere,
  ornaments: {
    composer: Composer,
    "sidebar-rim": Rim,
    "chat-rim": Rim,
    avatar: Avatar,
    "toast-rim": Rim,
    "toast-emblem": ToastBlossom,
  },
  scenes: [
    { id: "sakura-blossoms", durationMs: 11000, Art: BlossomScene },
    { id: "sakura-gust", durationMs: 11500, Art: GustScene },
  ],
};

export const sakura: SeasonalVisualTheme = () => visuals;
