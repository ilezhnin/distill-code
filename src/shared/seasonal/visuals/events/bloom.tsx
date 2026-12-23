import type { ComponentType, CSSProperties, ReactNode } from "react";
import type { SeasonalEventId } from "../../calendar";
import type {
  SeasonalArtProps,
  SeasonalVisuals,
  SeasonalVisualTheme,
} from "../theme";
import "./bloom.css";

type BloomEventId = Extract<
  SeasonalEventId,
  "valentines" | "saint-patrick" | "spring-festival"
>;

function vars(values: Record<`--${string}`, string | number>): CSSProperties {
  return values as CSSProperties;
}

function Sprite({
  box,
  className = "",
  style,
  children,
}: {
  /** viewBox; width and height also set the natural size in pixels. */
  box: readonly [x: number, y: number, width: number, height: number];
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <svg
      className={className}
      style={style}
      viewBox={box.join(" ")}
      width={box[2]}
      height={box[3]}
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

/** Particles spread with a low-discrepancy sequence, cycling far, middle and near. */
function driftArt(
  event: BloomEventId,
  total: number,
  layers: readonly [ComponentType, ComponentType, ComponentType],
) {
  const particles = Array.from({ length: total }, (_, index) => ({
    id: `mote-${index}`,
    depth: index % 3,
    style: vars({
      "--x": (index * 75.488 + 8) % 100,
      "--y": (index * 56.984 + 14) % 100,
      "--phase": ((index * 61.803 + 21) % 100) / 100,
      "--pace": 1 + (index % 5) * 0.09,
    }),
  }));
  return function Atmosphere({ intensity }: SeasonalArtProps) {
    return (
      <span className="bloom-art bloom-atmosphere" data-bloom={event}>
        {particles
          .slice(0, Math.ceil(total * intensity))
          .map(({ id, depth, style }) => {
            const Shape = layers[depth];
            return (
              <span
                key={id}
                className="bloom-drift bloom-motion"
                data-depth={depth}
                style={style}
              >
                <Sprite
                  box={[-7, -7, 14, 14]}
                  className="bloom-tumble bloom-motion"
                >
                  <Shape />
                </Sprite>
              </span>
            );
          })}
      </span>
    );
  };
}

function scene(event: BloomEventId, name: string, Art: ComponentType) {
  return function Scene() {
    return (
      <span className="bloom-art bloom-scene" data-bloom={event}>
        <span className={`bloom-stage bloom-motion bloom-${name}`}>
          <Art />
        </span>
      </span>
    );
  };
}

function trim(event: BloomEventId, slot: string, Art: ComponentType) {
  return function Trim() {
    return (
      <span className={`bloom-art bloom-${slot}`} data-bloom={event}>
        <Art />
      </span>
    );
  };
}

// Valentines: paper, thread and sealing wax.

const heart =
  "M0 4.2C-5.6.4-4.6-4-2.1-4-.8-4 0-2.9 0-2.2 0-2.9.8-4 2.1-4 4.6-4 5.6.4 0 4.2Z";

function PaperHeart() {
  return (
    <>
      <path d={heart} fill="var(--bloom-rose)" />
      <path
        d="M0 4.2V-2.2C0-2.9.8-4 2.1-4 4.6-4 5.6.4 0 4.2Z"
        fill="var(--bloom-rose-fold)"
      />
    </>
  );
}

function FlatHeart() {
  return <path d={heart} fill="var(--bloom-rose)" />;
}

function ThreadCurl() {
  return (
    <path
      d="M-6 2C-3-3 1-4 1-1S-3 2-2-1 3-4 6-2"
      fill="none"
      stroke="var(--bloom-rose)"
      strokeWidth=".8"
      strokeLinecap="round"
    />
  );
}

function WaxSeal() {
  return (
    <>
      <path
        d="M-.4-6.2C2-6.7 3-5.2 4.5-4.6 6.4-3.6 5.8-1.6 6.3 0 6.6 2 5 3 4.4 4.4 3.2 6.4 1.4 5.8 0 6.3-2 6.6-3 5.2-4.6 4.5-6.5 3.4-5.8 1.6-6.3 0-6.7-2-5.2-3-4.5-4.5-3.4-6.2-1.8-5.7-.4-6.2Z"
        fill="var(--bloom-wax)"
      />
      <circle
        r="4.5"
        fill="none"
        stroke="var(--bloom-wax-lit)"
        strokeWidth=".6"
      />
      <path
        d={heart}
        transform="translate(0 .2) scale(.62)"
        fill="var(--bloom-wax-lit)"
      />
    </>
  );
}

function StitchComposer() {
  return (
    <>
      <span className="bloom-stitches bloom-motion" />
      {["16%", "84%"].map((left) => (
        <Sprite
          key={left}
          box={[-5, -4.5, 10, 9]}
          className="bloom-pin"
          style={{ left }}
        >
          <PaperHeart />
        </Sprite>
      ))}
      <Sprite
        box={[-12, -3.5, 24, 7]}
        className="bloom-pin"
        style={{ left: "50%" }}
      >
        <path
          d="M-1 0C-4-4-9-4-9-1.4S-4 2 0 .2C4 2 9 1.2 9-1.4S4-4 1 0M-.6.6C-2 2.6-5 3.2-8 2.6M.6.6C2 2.6 5 3.2 8 2.6"
          fill="none"
          stroke="var(--bloom-rose)"
          strokeWidth="1.1"
          strokeLinecap="round"
        />
        <circle r="1.4" fill="var(--bloom-wax)" />
      </Sprite>
    </>
  );
}

function NeedleLedge() {
  return (
    <>
      <span className="bloom-stitches bloom-motion" />
      <Sprite box={[0, 0, 58, 7]} className="bloom-needle bloom-motion">
        <path
          d="M0 4C6 4 8 .8 12 .8S16 6 11 6 11 2 20 3.4 30 5.4 36 3.6"
          fill="none"
          stroke="var(--bloom-rose)"
          strokeWidth="1"
        />
        <path
          d="M34 3.5C34 2.2 37 2 40 2.4L57 3.6 40 4.8C37 5.1 34 4.8 34 3.5ZM36 3.5H39.5"
          fill="var(--bloom-steel)"
          stroke="var(--bloom-ink)"
          strokeWidth=".45"
        />
      </Sprite>
    </>
  );
}

function SealAvatar() {
  return (
    <Sprite box={[-7, -7, 14, 14]} className="bloom-corner">
      <WaxSeal />
    </Sprite>
  );
}

function PostToast() {
  return (
    <>
      <span className="bloom-airmail" />
      <Sprite box={[-7, -7, 14, 14]} className="bloom-toast-mark bloom-motion">
        <WaxSeal />
      </Sprite>
    </>
  );
}

// The plane and its thread share this path, in scene pixels.
const letterFlight =
  "M17 9C30 4 40 24 60 31C82 20 80 3 69 3C63 3 60 8 60 11C60 8 57 3 51 3C40 3 38 20 60 31C78 36 104 25 132 17S262 4 390 12";

/** A letter leaves its envelope, folds into a plane and loops its thread into a heart. */
function LoveLetter() {
  return (
    <>
      <Sprite box={[0, 0, 390, 34]} className="bloom-flight-trail">
        <path
          className="bloom-letter-heart bloom-motion"
          d="M60 31C82 20 80 3 69 3C63 3 60 8 60 11C60 8 57 3 51 3C40 3 38 20 60 31Z"
          fill="var(--bloom-rose)"
        />
        <path
          className="bloom-letter-thread bloom-motion"
          d={letterFlight}
          pathLength="1"
          fill="none"
          stroke="var(--bloom-rose)"
          strokeWidth="1.2"
        />
      </Sprite>
      <Sprite box={[0, 0, 34, 34]} className="bloom-envelope bloom-motion">
        <g stroke="var(--bloom-ink)" strokeWidth=".8" strokeLinejoin="round">
          <g transform="translate(4 15)">
            <path
              className="bloom-flap-open bloom-motion"
              d="M0 0 13 10 26 0Z"
              fill="var(--bloom-paper-shade)"
            />
          </g>
          <g className="bloom-letter-sheet bloom-motion">
            <path d="M7 16H27V30H7Z" fill="var(--bloom-paper)" />
            <path
              d="M10 19.5H22M10 22H24M10 24.5H19"
              fill="none"
              stroke="var(--bloom-rose)"
            />
          </g>
          <path d="M4 15 17 24.5 30 15V32H4Z" fill="var(--bloom-paper)" />
          <path d="M4 32 14.4 22.6M30 32 19.6 22.6" fill="none" />
          <g transform="translate(4 15)">
            <g className="bloom-flap-closed bloom-motion">
              <path d="M0 0 13 10 26 0Z" fill="var(--bloom-paper-shade)" />
              <g transform="translate(13 8.6) scale(.5)" stroke="none">
                <WaxSeal />
              </g>
            </g>
          </g>
        </g>
      </Sprite>
      <span
        className="bloom-plane bloom-motion"
        style={{ offsetPath: `path("${letterFlight}")` }}
      >
        <Sprite box={[-8, -5, 16, 10]}>
          <g stroke="var(--bloom-ink)" strokeWidth=".6" strokeLinejoin="round">
            <path d="M8 0-7-4.6-4.4-.4Z" fill="var(--bloom-paper)" />
            <path d="M8 0-4.4-.4-5.4 4Z" fill="var(--bloom-paper-shade)" />
            <path d="M8 0-4.4-.4-3 2.6Z" fill="var(--bloom-rose)" />
          </g>
        </Sprite>
      </span>
    </>
  );
}

function Snail({ mate = false }: { mate?: boolean }) {
  return (
    <span className="bloom-snail" data-mate={mate || undefined}>
      <Sprite box={[0, 0, 37, 34]} className="bloom-crawl bloom-motion">
        <path
          d="M-30 33.2H3"
          stroke="var(--bloom-steel)"
          strokeWidth=".8"
          strokeDasharray="7 3 12 2"
          opacity=".6"
        />
        <path
          className="bloom-stalk bloom-motion"
          d="M32 21 34 15.6"
          stroke="var(--bloom-snail)"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <path
          className="bloom-half-heart bloom-motion"
          d="M35.5 20.5C24 13 24.5 4 30.5 4C34 4 36 7 36 10"
          pathLength="1"
          fill="none"
          stroke={mate ? "var(--bloom-wax)" : "var(--bloom-rose)"}
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <path
          d="M1 33C6 32 9 29 16 29 24 29 26 25 28 21.6 30 18.4 35 19 35.4 22.6 36 28 32 33 25 33Z"
          fill="var(--bloom-snail)"
          stroke="var(--bloom-ink)"
          strokeWidth=".7"
        />
        <path
          d="M31.4 23.4q1.1 1 2.2 0"
          fill="none"
          stroke="var(--bloom-ink)"
          strokeWidth=".7"
          strokeLinecap="round"
        />
        <circle
          cx="15"
          cy="21.6"
          r="8.8"
          fill={mate ? "var(--bloom-plum)" : "var(--bloom-rose)"}
          stroke="var(--bloom-ink)"
          strokeWidth=".8"
        />
        <path
          d="M23 24.6C20 29 9 28 9 21.4 9 16 19 15 19.6 21 19.8 25 13 25 13 21.6 13 19.6 16 19.6 16 21.4"
          fill="none"
          stroke="var(--bloom-paper)"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
      </Sprite>
    </span>
  );
}

/** Two snails take their time; their eye stalks meet and close a heart. */
function SnailMeeting() {
  return (
    <>
      <Snail />
      <Snail mate />
      {[-9, 0, 9].map((x, index) => (
        <Sprite
          key={x}
          box={[-5, -5, 10, 10]}
          className="bloom-sigh bloom-motion"
          style={vars({ "--x": `${x}px`, "--order": index })}
        >
          <PaperHeart />
        </Sprite>
      ))}
    </>
  );
}

// Saint Patrick: soft rain, dry stone and knotwork.

const cloverLeaf =
  "M0 0C-4.2-1.6-4.4-5.6-2-5.6-.8-5.6 0-4.8 0-4.2 0-4.8.8-5.6 2-5.6 4.4-5.6 4.2-1.6 0 0Z";

function CloverLeaf() {
  return (
    <>
      <path d={cloverLeaf} fill="var(--bloom-clover)" />
      <path d="M0-.6V-3.4" stroke="var(--bloom-clover-lit)" strokeWidth=".55" />
    </>
  );
}

function Shamrock() {
  return (
    <>
      <path
        d="M0 0Q.4 3.4-1.6 6"
        fill="none"
        stroke="var(--bloom-clover)"
        strokeWidth="1"
        strokeLinecap="round"
      />
      {[0, 112, 248].map((angle) => (
        <g key={angle} transform={`rotate(${angle})`}>
          <CloverLeaf />
        </g>
      ))}
    </>
  );
}

function RainThread() {
  return (
    <path
      d="M1.3-6.5-1.3 6.5"
      stroke="var(--bloom-rain)"
      strokeWidth=".9"
      strokeLinecap="round"
    />
  );
}

function FoldedShamrock() {
  return (
    <g transform="scale(1 .62)">
      <Shamrock />
    </g>
  );
}

/** Two strands crossing over and under; gaps mark the strand that dips. */
function Knotwork({ className }: { className: string }) {
  return (
    <Sprite box={[0, 0, 98, 7]} className={className}>
      <g fill="none" strokeWidth="1.15" strokeLinecap="round">
        {[0, 14, 28, 42, 56, 70, 84].map((x) => (
          <g key={x} transform={`translate(${x} 0)`}>
            <path
              d="M0 1.5C3.5 1.5 3.5 5.5 7 5.5C8.26 5.5 9.07 4.98 9.75 4.32M11.25 2.68C11.93 2.02 12.74 1.5 14 1.5"
              stroke="var(--bloom-gold)"
            />
            <path
              d="M0 5.5C1.26 5.5 2.07 4.98 2.75 4.32M4.25 2.68C4.93 2.02 5.74 1.5 7 1.5C10.5 1.5 10.5 5.5 14 5.5"
              stroke="var(--bloom-clover)"
            />
          </g>
        ))}
      </g>
    </Sprite>
  );
}

function KnotComposer() {
  return (
    <>
      <span className="bloom-gold-line" />
      <Knotwork className="bloom-side" />
      <Knotwork className="bloom-side bloom-side-end" />
      <Sprite
        box={[-6, -6.2, 12, 12.6]}
        className="bloom-pin bloom-pin-small"
        style={{ left: "50%" }}
      >
        <Shamrock />
      </Sprite>
    </>
  );
}

function StoneLedge() {
  return (
    <Sprite box={[0, 0, 150, 7]} className="bloom-ground">
      <g
        fill="var(--bloom-stone)"
        stroke="var(--bloom-stone-edge)"
        strokeWidth=".5"
      >
        <path d="M2 7Q1 4 4 3.8L11 3.6Q13 4 12.6 7ZM13.4 7Q13 3 16 3L25 3.4Q26.4 4 26 7ZM27 7Q26.6 4.4 29 4.2L36 3.8Q38 4.4 37.6 7ZM38.6 7Q38 3 41 3L52 3.6Q53.4 4 53 7ZM54 7Q54 4.6 56 4.4L63 4.2Q65 5 64.6 7ZM66 7Q66 5.2 68 5L75 5.2Q76.6 6 76 7Z" />
      </g>
      <path
        d="M3 3.8Q8 2 13 3.4M40 3Q46 1.4 52 3.4M78 6.4Q96 5.2 110 6.2T148 6.4"
        fill="none"
        stroke="var(--bloom-clover)"
        strokeWidth="1.1"
        strokeLinecap="round"
      />
      {[
        [32, 0.42],
        [60, 0.38],
        [92, 0.5],
        [124, 0.4],
      ].map(([x, scale]) => (
        <g key={x} transform={`translate(${x} 3.3) scale(${scale})`}>
          <Shamrock />
        </g>
      ))}
    </Sprite>
  );
}

function BroochAvatar() {
  return (
    <Sprite box={[-7, -7, 14, 14]} className="bloom-corner">
      <circle
        r="6.2"
        fill="var(--bloom-moss)"
        stroke="var(--bloom-gold)"
        strokeWidth="1.1"
      />
      <g transform="translate(0 .4) scale(.72)">
        <Shamrock />
      </g>
    </Sprite>
  );
}

function HorseshoeToast() {
  return (
    <>
      <span className="bloom-gold-line" />
      <Sprite box={[-7, -7, 14, 14]} className="bloom-toast-mark bloom-motion">
        <path
          d="M-3.6-5.4C-6.4-.6-4.6 4.8 0 4.8S6.4-.6 3.6-5.4"
          fill="none"
          stroke="var(--bloom-gold)"
          strokeWidth="2.4"
        />
        <path
          d="M-4.7-2.4v.1M-4.2 1.4v.1M4.7-2.4v.1M4.2 1.4v.1M0 4.7v.1"
          stroke="var(--bloom-stone-edge)"
          strokeWidth="1"
          strokeLinecap="round"
        />
      </Sprite>
      <Sprite box={[-6, -6.2, 12, 12.6]} className="bloom-toast-side">
        <Shamrock />
      </Sprite>
    </>
  );
}

function Sprout({
  left,
  at,
  children,
}: {
  left: string;
  at: number;
  children: ReactNode;
}) {
  return (
    <Sprite
      box={[-9, -22, 18, 23]}
      className="bloom-sprout"
      style={{ left, ...vars({ "--at": `${at}s` }) }}
    >
      <path
        className="bloom-sprout-stem bloom-motion"
        d="M0 1Q2-5 0-12"
        pathLength="1"
        fill="none"
        stroke="var(--bloom-clover)"
        strokeWidth="1.3"
      />
      <g transform="translate(0 -12)">
        <g className="bloom-sprout-head bloom-motion">{children}</g>
      </g>
    </Sprite>
  );
}

/** A small cloud waters the ledge; at the rainbow's foot one clover finds a fourth leaf. */
function FourthLeaf() {
  return (
    <>
      <span className="bloom-rainbow bloom-motion">
        <svg
          viewBox="0 0 100 34"
          preserveAspectRatio="none"
          aria-hidden="true"
          focusable="false"
        >
          <g fill="none" strokeWidth="2">
            <path d="M2 34C2-7 98-7 98 34" stroke="var(--bloom-arc-1)" />
            <path d="M4 34C4-4.2 96-4.2 96 34" stroke="var(--bloom-arc-2)" />
            <path d="M6 34C6-1.4 94-1.4 94 34" stroke="var(--bloom-arc-3)" />
            <path d="M8 34C8 1.4 92 1.4 92 34" stroke="var(--bloom-arc-4)" />
          </g>
        </svg>
      </span>
      {[
        { left: "14%", at: 1.35 },
        { left: "42%", at: 2.55 },
      ].map((sprout) => (
        <Sprout key={sprout.left} {...sprout}>
          <Shamrock />
        </Sprout>
      ))}
      <Sprout left="72%" at={3.75}>
        <g transform="scale(1.22)">
          {[45, 135, 225].map((angle) => (
            <g key={angle} transform={`rotate(${angle})`}>
              <CloverLeaf />
            </g>
          ))}
          <g transform="rotate(-45)">
            <g className="bloom-lucky-leaf bloom-motion">
              <path d={cloverLeaf} fill="var(--bloom-gold)" />
            </g>
          </g>
        </g>
      </Sprout>
      <Sprite box={[-6, -6, 12, 12]} className="bloom-lucky-glint bloom-motion">
        <path
          d="M0-6Q.6-.6 6 0 .6.6 0 6-.6.6-6 0-.6-.6 0-6Z"
          fill="var(--bloom-gold)"
        />
      </Sprite>
      <Sprite box={[0, 0, 42, 34]} className="bloom-cloud bloom-motion">
        <path
          className="bloom-shower bloom-motion"
          d="M12 15 8 33M19 15 15 33M26 15 22 33M33 15 29 33"
          stroke="var(--bloom-rain)"
          strokeWidth="1.1"
          strokeDasharray="4 5"
          strokeLinecap="round"
        />
        <path
          d="M8 16C2 16 1 9.4 7 8.8 7 3.6 14 1.6 17.4 5 21 .6 30 2 30.4 7.6 37 6 41 9.6 39.6 13 39 15.4 37 16 35 16Z"
          fill="var(--bloom-cloud)"
          stroke="var(--bloom-stone-edge)"
          strokeWidth=".8"
        />
        <path
          d="M12 12.6Q15 9.4 19 11.4M26 8.4Q29 7.4 31 9.8"
          fill="none"
          stroke="var(--bloom-stone-edge)"
          strokeWidth=".7"
          strokeLinecap="round"
        />
      </Sprite>
    </>
  );
}

function Shoe({ className }: { className: string }) {
  return (
    <Sprite box={[0, -2, 23, 17]} className={`${className} bloom-motion`}>
      <g stroke="var(--bloom-ink)" strokeWidth=".7" strokeLinejoin="round">
        <path
          d="M5.6 4.4 6.6-1.2Q9.6-1.6 11.8.8L11.6 6.4Z"
          fill="var(--bloom-clover-lit)"
        />
        <path
          d="M2 2.6C4 4.4 7 4.6 9.4 3.6 11 6.6 15 7.4 19 8.4 22 9.2 22.2 12 21 12.8H1.8C1 9 1.2 5.6 2 2.6Z"
          fill="var(--bloom-shoe)"
        />
        <path
          d="M1.6 12.6H21.4V14H7.6V15H1.6Z"
          fill="var(--bloom-stone-edge)"
        />
      </g>
      <rect
        x="9.4"
        y="3.4"
        width="4.4"
        height="3.8"
        rx=".7"
        transform="rotate(24 11.6 5.3)"
        fill="none"
        stroke="var(--bloom-gold)"
        strokeWidth="1.2"
      />
    </Sprite>
  );
}

/** Buckled shoes dance a jig with nobody in them, then click their heels. */
function EmptyShoes() {
  return (
    <>
      {[
        { left: "calc(2cqw + 8px)", at: 2.45 },
        { left: "calc(20cqw + 6px)", at: 4.3 },
        { left: "calc(40cqw + 48px)", at: 6 },
      ].map((sprout) => (
        <Sprout key={sprout.left} {...sprout}>
          <g transform="scale(.8)">
            <Shamrock />
          </g>
        </Sprout>
      ))}
      <span className="bloom-jig bloom-motion">
        <Shoe className="bloom-shoe-far" />
        <Shoe className="bloom-shoe-near" />
        <Sprite box={[-9, -7, 18, 14]} className="bloom-click bloom-motion">
          <path
            d="M0-6V-2.6M-7-3-3.4-1M7-3 3.4-1M-6 3.6-3 1.6M6 3.6 3 1.6"
            stroke="var(--bloom-gold)"
            strokeWidth="1.3"
            strokeLinecap="round"
          />
        </Sprite>
      </span>
    </>
  );
}

// Spring festival: a meadow fair with ribbons, bunting and small insects.

function Daisy() {
  return (
    <>
      {[0, 40, 80, 120, 160, 200, 240, 280, 320].map((angle) => (
        <ellipse
          key={angle}
          cy="-3.9"
          rx="1.25"
          ry="2.4"
          transform={`rotate(${angle})`}
          fill="var(--bloom-petal)"
          stroke="var(--bloom-petal-edge)"
          strokeWidth=".35"
        />
      ))}
      <circle r="1.9" fill="var(--bloom-sun)" />
    </>
  );
}

function Pollen() {
  return <circle r="2.2" fill="var(--bloom-sun)" />;
}

function DandelionSeed() {
  return (
    <>
      <path
        d="M0 5V-1M0-1-4.6-3.6M0-1-2.6-5.4M0-1V-6M0-1 2.6-5.4M0-1 4.6-3.6"
        fill="none"
        stroke="var(--bloom-seed)"
        strokeWidth=".6"
        strokeLinecap="round"
      />
      <path
        d="M-5-3.4Q0-8.4 5-3.4"
        fill="none"
        stroke="var(--bloom-seed)"
        strokeWidth=".45"
        strokeDasharray=".6 1"
      />
      <ellipse cy="5.2" rx=".75" ry="1.5" fill="var(--bloom-husk)" />
    </>
  );
}

function Ladybird() {
  return (
    <>
      <path
        d="M-2.4 2.4-3 3.6M0 2.4V3.6M2.4 2.4 3 3.6M4.4-.6 6-2"
        stroke="var(--bloom-ink)"
        strokeWidth=".6"
        strokeLinecap="round"
      />
      <circle cx="3.6" cy=".9" r="1.7" fill="var(--bloom-ink)" />
      <path
        d="M-4.4 2.5C-4.6-3.6 3.4-3.8 3.6 2.5Z"
        fill="var(--bloom-poppy)"
        stroke="var(--bloom-ink)"
        strokeWidth=".5"
      />
      <path
        d="M-2.4.6v.1M.2-.8v.1M1.6 1.1v.1M-.8 1.4v.1"
        stroke="var(--bloom-ink)"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
    </>
  );
}

function Bee() {
  return (
    <>
      <path
        d="M-.4-1.6C-3-6.4-5-4.4-3.2-2ZM.8-1.8C.4-6.6 3.4-6.4 2.6-2Z"
        fill="var(--bloom-wing)"
        stroke="var(--bloom-ink)"
        strokeWidth=".35"
      />
      <ellipse
        rx="4.2"
        ry="2.6"
        fill="var(--bloom-sun)"
        stroke="var(--bloom-ink)"
        strokeWidth=".6"
      />
      <path
        d="M-2-2.2V2.2M.4-2.5V2.5"
        stroke="var(--bloom-ink)"
        strokeWidth="1.1"
      />
      <circle cx="2.9" cy="-.4" r=".6" fill="var(--bloom-ink)" />
    </>
  );
}

const pennants = [
  "poppy",
  "sun",
  "sky",
  "leaf",
  "petal",
  "poppy",
  "sky",
  "sun",
  "leaf",
] as const;

function Bunting({ className }: { className: string }) {
  return (
    <Sprite box={[0, 0, 132, 7]} className={className}>
      {pennants.map((color, index) => {
        const x = 8 + index * 13;
        const y = 0.6 + ((x + 4) * (132 - x - 4)) / 3700;
        return (
          <path
            key={x}
            d={`M${x} ${y}h8l-4 4.6Z`}
            fill={`var(--bloom-${color})`}
            stroke="var(--bloom-petal-edge)"
            strokeWidth=".35"
          />
        );
      })}
      <path
        d="M0 .6Q66 3 132 .6"
        fill="none"
        stroke="var(--bloom-husk)"
        strokeWidth=".8"
      />
    </Sprite>
  );
}

function BuntingComposer() {
  return (
    <>
      <Bunting className="bloom-side" />
      <Bunting className="bloom-side bloom-side-end" />
    </>
  );
}

function MeadowLedge() {
  return (
    <Sprite box={[0, 0, 150, 7]} className="bloom-ground">
      <path
        d="M2 7Q3 4 1.6 2M5 7Q5 3.4 8 1.6M10 7 10.6 3M15 7Q14 4 12.6 3M31 7Q31 3 34 1.4M36 7 35 3.6M39 7Q40 4 42 3M58 7Q58 4 56 2.4M61 7Q62 3 61 1M65 7Q65 4 68 2.6M88 7Q88 4 91 2.4M93 7 92.6 3.4M110 7Q109 4 107 3M113 7Q113 3 115 1.6M136 7Q136 5 138 3.6M140 7 139.6 4"
        fill="none"
        stroke="var(--bloom-leaf)"
        strokeWidth="1.1"
        strokeLinecap="round"
      />
      <path
        d="M0 6.6H146"
        stroke="var(--bloom-leaf)"
        strokeWidth=".8"
        strokeLinecap="round"
        opacity=".7"
      />
      {[22, 49, 101].map((x, index) => (
        <g
          key={x}
          transform={`translate(${x} ${3 + (index % 2) * 0.4}) scale(.46)`}
        >
          <Daisy />
        </g>
      ))}
      <g transform="translate(77 4) scale(.8)">
        <Ladybird />
      </g>
    </Sprite>
  );
}

function WreathAvatar() {
  return (
    <>
      <Sprite box={[-7, -7, 14, 14]} className="bloom-corner">
        <path
          d="M-1 0Q-6-5.6-7-1.4-4.6 1.6-1 0M0 1Q5.6 2.4 4.6 6.8.4 6 0 1"
          fill="var(--bloom-leaf)"
        />
        <g transform="translate(.8 -.8) scale(.92)">
          <Daisy />
        </g>
      </Sprite>
      <Sprite box={[-7, -7, 14, 14]} className="bloom-corner bloom-corner-low">
        <path
          d="M-6 6Q-5 0 0-1-.6 5-6 6M-5 6Q0 2.6 5 4.6 1 8-5 6"
          fill="var(--bloom-leaf)"
        />
        <circle cx="-3.4" cy="3.4" r="1.9" fill="var(--bloom-poppy)" />
      </Sprite>
    </>
  );
}

function BeeToast() {
  return (
    <>
      <Bunting className="bloom-side" />
      <Sprite box={[-46, -6, 52, 9]} className="bloom-toast-bee bloom-motion">
        <path
          d="M-45 0C-36-6-30 5-24 0S-28-6-20-2-10 2-6 0"
          fill="none"
          stroke="var(--bloom-husk)"
          strokeWidth=".8"
          strokeDasharray="1.4 2"
        />
        <Bee />
      </Sprite>
    </>
  );
}

const ribbons = [
  { color: "poppy", y: 12 },
  { color: "sky", y: 22 },
  { color: "sun", y: 17 },
  { color: "petal", y: 26 },
] as const;

function MayRibbon({ index }: { index: number }) {
  const { color, y } = ribbons[index];
  return (
    <g style={vars({ "--turn": index / 4 })}>
      <path
        className="bloom-ribbon bloom-motion"
        d={`M0 5Q24 ${y - 12} 40 ${y}`}
        fill="none"
        stroke={`var(--bloom-${color})`}
        strokeWidth="1.8"
      />
      <g transform={`translate(0 ${y})`}>
        <g className="bloom-bee-orbit bloom-motion">
          <g className="bloom-bee-face bloom-motion">
            <Bee />
          </g>
        </g>
      </g>
    </g>
  );
}

/** Four bees take the ribbon ends and weave them around a maypole. */
function MaypoleBees() {
  return (
    <>
      {[
        { left: "10%", at: 0.7 },
        { left: "88%", at: 1.1 },
      ].map((sprout) => (
        <Sprout key={sprout.left} {...sprout}>
          <Daisy />
        </Sprout>
      ))}
      <Sprite box={[-52, 0, 104, 34]} className="bloom-maypole bloom-motion">
        <g className="bloom-unfurl bloom-motion">
          <MayRibbon index={0} />
          <MayRibbon index={2} />
        </g>
        <path d="M0 4V34" stroke="var(--bloom-husk)" strokeWidth="3" />
        <path
          className="bloom-weave bloom-motion"
          d="M-1.5 9 1.5 7M-1.5 17 1.5 15M-1.5 25 1.5 23"
          stroke="var(--bloom-poppy)"
          strokeWidth="1.6"
        />
        <path
          className="bloom-weave bloom-motion"
          d="M-1.5 13 1.5 11M-1.5 21 1.5 19M-1.5 29 1.5 27"
          stroke="var(--bloom-sky)"
          strokeWidth="1.6"
        />
        <g className="bloom-unfurl bloom-motion">
          <MayRibbon index={1} />
          <MayRibbon index={3} />
        </g>
        <path
          d="M-5 5Q-3 2 0 4 3 2 5 5 2 7 0 5.6-2 7-5 5Z"
          fill="var(--bloom-leaf)"
        />
        <g transform="translate(0 4) scale(.6)">
          <Daisy />
        </g>
      </Sprite>
    </>
  );
}

const seeds = [-150, -118, -88, -62, -38, 24, 50, 78, 106, 140, 176];

/** A ladybird climbs a dandelion clock, a gust arrives, and one seed carries it away. */
function DandelionFlight() {
  return (
    <>
      <Sprite box={[0, 0, 60, 34]} className="bloom-dandelion">
        <path
          d="M12 34Q13 27 9 24M16 34Q16 28 20 26M44 34Q44 28 48 25M49 34 50 29"
          fill="none"
          stroke="var(--bloom-leaf)"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
        <g className="bloom-dandelion-stem bloom-motion">
          <path
            d="M28 34Q36 25 34 13"
            fill="none"
            stroke="var(--bloom-leaf)"
            strokeWidth="1.5"
          />
          <circle cx="34" cy="12.4" r="1.8" fill="var(--bloom-husk)" />
        </g>
      </Sprite>
      <Sprite box={[0, 0, 120, 34]} className="bloom-gust bloom-motion">
        <path
          d="M0 10C20 4 34 14 56 8S84 2 88 6 80 12 78 8M8 22C32 17 52 26 84 19S108 14 112 18"
          pathLength="1"
          fill="none"
          stroke="var(--bloom-seed)"
          strokeWidth=".9"
          strokeLinecap="round"
        />
      </Sprite>
      {seeds.map((angle, index) => (
        <Sprite
          key={angle}
          box={[-7, -9, 14, 16]}
          className="bloom-clock-seed bloom-motion"
          style={vars({
            "--angle": `${angle}deg`,
            "--order": (index * 4) % 11,
            "--reach": `${34 + ((index * 7) % 11) * 5}cqw`,
            "--lift": `${((index * 5) % 11) * 1.8 - 7}px`,
          })}
        >
          <DandelionSeed />
        </Sprite>
      ))}
      <span
        className="bloom-climber bloom-motion"
        style={{ offsetPath: 'path("M28 34Q36 25 34 13")' }}
      >
        <Sprite box={[-6, -4, 12, 8]}>
          <Ladybird />
        </Sprite>
      </span>
      <Sprite box={[-8, -10, 16, 24]} className="bloom-rider bloom-motion">
        <g transform="scale(1.15)">
          <DandelionSeed />
        </g>
        <g className="bloom-rider-bug bloom-motion">
          <g transform="translate(0 9.4)">
            <Ladybird />
          </g>
        </g>
      </Sprite>
    </>
  );
}

const valentines: SeasonalVisuals = {
  Atmosphere: driftArt("valentines", 24, [FlatHeart, ThreadCurl, PaperHeart]),
  ornaments: {
    composer: trim("valentines", "trim", StitchComposer),
    ledge: trim("valentines", "trim", NeedleLedge),
    avatar: trim("valentines", "avatar", SealAvatar),
    toast: trim("valentines", "trim", PostToast),
  },
  scenes: [
    {
      id: "valentines-love-letter",
      durationMs: 7400,
      Art: scene("valentines", "love-letter", LoveLetter),
    },
    {
      id: "valentines-snail-meeting",
      durationMs: 8200,
      Art: scene("valentines", "snail-meeting", SnailMeeting),
    },
  ],
};

const saintPatrick: SeasonalVisuals = {
  Atmosphere: driftArt("saint-patrick", 30, [
    RainThread,
    FoldedShamrock,
    Shamrock,
  ]),
  ornaments: {
    composer: trim("saint-patrick", "trim", KnotComposer),
    ledge: trim("saint-patrick", "trim", StoneLedge),
    avatar: trim("saint-patrick", "avatar", BroochAvatar),
    toast: trim("saint-patrick", "trim", HorseshoeToast),
  },
  scenes: [
    {
      id: "saint-patrick-fourth-leaf",
      durationMs: 7800,
      Art: scene("saint-patrick", "fourth-leaf", FourthLeaf),
    },
    {
      id: "saint-patrick-empty-shoes",
      durationMs: 7600,
      Art: scene("saint-patrick", "empty-shoes", EmptyShoes),
    },
  ],
};

const springFestival: SeasonalVisuals = {
  Atmosphere: driftArt("spring-festival", 27, [
    Pollen,
    DandelionSeed,
    DandelionSeed,
  ]),
  ornaments: {
    composer: trim("spring-festival", "trim", BuntingComposer),
    ledge: trim("spring-festival", "trim", MeadowLedge),
    avatar: trim("spring-festival", "avatar", WreathAvatar),
    toast: trim("spring-festival", "trim", BeeToast),
  },
  scenes: [
    {
      id: "spring-festival-maypole-bees",
      durationMs: 8400,
      Art: scene("spring-festival", "maypole-bees", MaypoleBees),
    },
    {
      id: "spring-festival-dandelion-flight",
      durationMs: 8600,
      Art: scene("spring-festival", "dandelion-flight", DandelionFlight),
    },
  ],
};

/** Automatic months resolve to "ambient" and manual choice to "celebration"; both share this art. */
export const bloom: Readonly<Record<BloomEventId, SeasonalVisualTheme>> = {
  valentines: () => valentines,
  "saint-patrick": () => saintPatrick,
  "spring-festival": () => springFestival,
};
