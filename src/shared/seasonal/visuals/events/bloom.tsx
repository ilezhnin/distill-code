import type { ComponentType, CSSProperties, ReactNode } from "react";
import type { SeasonalEventId } from "../../calendar";
import type {
  SeasonalArtProps,
  SeasonalScene,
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

/** Particles spread with a low-discrepancy sequence, cycling far, middle and near.
 * In a chat they keep to a lane in the margins, so they never pass behind text. */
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
      "--side": index % 2,
      "--lane": ((index * 61.803 + 30) % 100) / 100,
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

/** The registered duration also drives every keyframe through --run. */
function scene(
  event: BloomEventId,
  name: string,
  durationMs: number,
  Art: ComponentType,
): SeasonalScene {
  const run = vars({ "--run": `${durationMs}ms` });
  return {
    id: `${event}-${name}`,
    durationMs,
    Art: function Scene() {
      return (
        <span className="bloom-art bloom-scene" data-bloom={event}>
          <span className="bloom-stage bloom-motion" style={run}>
            <Art />
          </span>
        </span>
      );
    },
  };
}

function ornament(
  event: BloomEventId,
  kind: "trim" | "hang" | "avatar" | "emblem",
  Art: ComponentType,
) {
  return function Ornament() {
    return (
      <span className={`bloom-art bloom-${kind}`} data-bloom={event}>
        <Art />
      </span>
    );
  };
}

/** Whole motifs in a row. A motif that does not fit wraps out of the slot
 * instead of being cut. Every motif is 9px tall; its last row is the edge. */
function Row({ motifs }: { motifs: readonly ComponentType[] }) {
  return (
    <span className="bloom-row">
      {motifs.map((Motif, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the row never changes
        <Motif key={index} />
      ))}
    </span>
  );
}

function row(...motifs: readonly ComponentType[]) {
  return function MotifRow() {
    return <Row motifs={motifs} />;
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

const waxBlob =
  "M-.4-6.2C2-6.7 3-5.2 4.5-4.6 6.4-3.6 5.8-1.6 6.3 0 6.6 2 5 3 4.4 4.4 3.2 6.4 1.4 5.8 0 6.3-2 6.6-3 5.2-4.6 4.5-6.5 3.4-5.8 1.6-6.3 0-6.7-2-5.2-3-4.5-4.5-3.4-6.2-1.8-5.7-.4-6.2Z";

/** A heart sewn on a run of couched stitches. */
function StitchedHeart() {
  return (
    <Sprite box={[0, 0, 88, 9]}>
      <path
        d="M1 8H11M16 8H26M31 8H38M50 8H57M62 8H72M77 8H87"
        stroke="var(--bloom-rose)"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <g transform="translate(44 4.5)">
        <PaperHeart />
      </g>
    </Sprite>
  );
}

function RibbonBow() {
  return (
    <Sprite box={[0, 0, 28, 9]}>
      <path
        d="M14 4.6 8.4 8.8M14 4.6 19.6 8.8"
        stroke="var(--bloom-wax)"
        strokeWidth="2"
      />
      <path
        d="M14 4C10-.2 3-.4 3 3.4S10 7.6 14 4.6C18 7.6 25 7.2 25 3.4S18-.2 14 4Z"
        fill="var(--bloom-rose)"
      />
      <circle cx="14" cy="4.2" r="2" fill="var(--bloom-wax)" />
    </Sprite>
  );
}

const lace = [0, 10, 20, 43, 53, 63];

function LaceHeart() {
  return (
    <Sprite box={[0, 0, 74, 9]}>
      {lace.map((x) => (
        <g key={x} transform={`translate(${x} 0)`}>
          <path
            d="M.6 9C.6 1.4 10.4 1.4 10.4 9Z"
            fill="var(--bloom-paper)"
            stroke="var(--bloom-rose)"
            strokeWidth="1.1"
          />
          <circle cx="5.5" cy="6.4" r="1.1" fill="var(--bloom-rose)" />
        </g>
      ))}
      <g transform="translate(37 4.6) scale(1.05)">
        <PaperHeart />
      </g>
    </Sprite>
  );
}

function PostedLetter() {
  return (
    <Sprite box={[0, 0, 58, 9]}>
      <path
        d="M1 8H9M13 8H20M38 8H45M49 8H57"
        stroke="var(--bloom-rose)"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M22 .8H36V9H22Z"
        fill="var(--bloom-paper)"
        stroke="var(--bloom-outline)"
      />
      <path d="M22 .8 29 6 36 .8" fill="none" stroke="var(--bloom-outline)" />
      <circle cx="29" cy="5.4" r="1.7" fill="var(--bloom-wax)" />
    </Sprite>
  );
}

/** The needle travels with the end of the thread it has just sewn. */
function SewnRim() {
  return (
    <span className="bloom-sewing">
      <span className="bloom-seam bloom-motion">
        <Row motifs={[StitchedHeart, StitchedHeart, StitchedHeart]} />
      </span>
      <Sprite box={[0, 0, 48, 9]} className="bloom-needle bloom-motion">
        <path
          d="M0 8C7 8 8 1.2 12.4 1.2S15 7.4 19 7.4H24"
          fill="none"
          stroke="var(--bloom-rose)"
          strokeWidth="1.4"
        />
        <path
          d="M21 7.2C21 5 24 5 27 5.4L47.4 8.2 27 9C24 9 21 9 21 7.2Z"
          fill="var(--bloom-steel)"
        />
        <path
          d="M23.4 7.1H26.6"
          stroke="var(--bloom-paper)"
          strokeWidth="1.1"
          strokeLinecap="round"
        />
      </Sprite>
    </span>
  );
}

function AirmailStripes() {
  return (
    <Sprite box={[0, 0, 80, 9]}>
      {[0, 13, 26, 39, 52, 65].map((x, index) => (
        <path
          key={x}
          d={`M${x} 9 ${x + 4} 2.6H${x + 14}L${x + 10} 9Z`}
          fill={index % 2 ? "var(--bloom-steel)" : "var(--bloom-rose)"}
        />
      ))}
    </Sprite>
  );
}

function HeartAvatar() {
  return (
    <Sprite box={[-6, -6, 12, 12]} className="bloom-charm">
      <path
        d={heart}
        transform="scale(1.24)"
        fill="var(--bloom-wax)"
        stroke="var(--bloom-halo)"
        strokeWidth="1.4"
        paintOrder="stroke"
      />
    </Sprite>
  );
}

function SealEmblem() {
  return (
    <Sprite box={[0, 0, 28, 28]} className="bloom-stamp bloom-motion">
      <g transform="translate(14 14) scale(1.78)">
        <path
          d={waxBlob}
          fill="var(--bloom-wax)"
          stroke="var(--bloom-outline)"
          strokeWidth=".7"
        />
        <path
          d="M-4.5-1.6A4.8 4.8 0 0 1-1.6-4.5"
          fill="none"
          stroke="var(--bloom-wax-lit)"
          strokeWidth=".7"
          strokeLinecap="round"
        />
        <path
          d={heart}
          transform="translate(0 .3) scale(.94)"
          fill="var(--bloom-wax-lit)"
        />
      </g>
    </Sprite>
  );
}

// The loop is in scene pixels. The last leg stretches to the stage: its x is
// linear, so an eased translateY keeps the plane exactly on the drawn curve.
const letterLoop =
  "M17 10C27 5 34 27 54 28.6Q60 29.4 64 26C80 16 78 7 69 7 63 7 61.4 10 60.8 13Q60 15.4 59.2 13C58.6 10 57 7 51 7 42 7 40 16 56 26Q60 29 66 29";

/** A letter leaves its envelope, folds into a plane and loops its thread into a heart. */
function LoveLetter() {
  return (
    <>
      <Sprite box={[0, 0, 90, 34]} className="bloom-loop">
        <path
          className="bloom-letter-heart bloom-motion"
          d="M60 28.4C80 16 78 7 69 7 63 7 60.8 10 60 14.4 59.2 10 57 7 51 7 42 7 40 16 60 28.4Z"
          fill="var(--bloom-rose)"
        />
        <path
          className="bloom-letter-thread bloom-motion"
          d={letterLoop}
          pathLength="1"
          fill="none"
          stroke="var(--bloom-rose-fold)"
          strokeWidth="1.4"
        />
      </Sprite>
      <span className="bloom-exit-trail bloom-motion">
        <svg
          viewBox="0 0 100 34"
          preserveAspectRatio="none"
          aria-hidden="true"
          focusable="false"
        >
          <path
            d="M0 29C33.33 29 66.67 5 100 9"
            fill="none"
            stroke="var(--bloom-rose-fold)"
            strokeWidth="1.4"
          />
        </svg>
      </span>
      <Sprite box={[0, 0, 34, 34]} className="bloom-envelope bloom-motion">
        <g stroke="var(--bloom-ink)" strokeLinejoin="round">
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
          <path d="M4 15 17 24.5 30 15V33.4H4Z" fill="var(--bloom-paper)" />
          <path d="M4 33.4 14.4 22.6M30 33.4 19.6 22.6" fill="none" />
          <g transform="translate(4 15)">
            <g className="bloom-flap-closed bloom-motion">
              <path d="M0 0 13 10 26 0Z" fill="var(--bloom-paper-shade)" />
              <path
                d={heart}
                transform="translate(13 8.4) scale(.82)"
                fill="var(--bloom-wax)"
                stroke="none"
              />
            </g>
          </g>
        </g>
      </Sprite>
      <span className="bloom-exit-x bloom-motion">
        <span className="bloom-exit-y bloom-motion">
          <span
            className="bloom-plane bloom-motion"
            style={{ offsetPath: `path("${letterLoop}")` }}
          >
            <Sprite box={[-8, -5, 16, 10]}>
              <g
                stroke="var(--bloom-rose-fold)"
                strokeWidth=".7"
                strokeLinejoin="round"
              >
                <path d="M7.4 0-6.6-4-4.2-.4Z" fill="var(--bloom-paper)" />
                <path
                  d="M7.4 0-4.2-.4-5 3.6Z"
                  fill="var(--bloom-paper-shade)"
                />
                <path d="M7.4 0-4.2-.4-3 2.4Z" fill="var(--bloom-rose)" />
              </g>
            </Sprite>
          </span>
        </span>
      </span>
    </>
  );
}

function Snail({ mate = false }: { mate?: boolean }) {
  return (
    <span className="bloom-snail" data-mate={mate || undefined}>
      <Sprite box={[0, 0, 36, 34]} className="bloom-crawl bloom-motion">
        <path
          className="bloom-slime bloom-motion"
          d="M-34 33.4H2"
          stroke="var(--bloom-steel)"
          strokeDasharray="8 3 13 2"
          opacity=".7"
        />
        <g className="bloom-stretch bloom-motion">
          <g className="bloom-stalk bloom-motion">
            <path
              d="M31 21 33.4 14.4"
              stroke="var(--bloom-outline)"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
            <circle cx="33.4" cy="13.8" r="1.6" fill="var(--bloom-outline)" />
          </g>
          <path
            d="M1 33.4C6 32 9 29 16 29 23 29 25 25 27 21.8 29 18.8 33.6 19.2 34 22.8 34.6 28 31 33.4 24 33.4Z"
            fill="var(--bloom-snail)"
            stroke="var(--bloom-ink)"
          />
          <path
            d="M29.6 23.6q1.3 1.3 2.6 0"
            fill="none"
            stroke="var(--bloom-ink)"
            strokeLinecap="round"
          />
          <circle
            cx="14.4"
            cy="21.8"
            r="8.6"
            fill={mate ? "var(--bloom-plum)" : "var(--bloom-rose)"}
            stroke="var(--bloom-ink)"
          />
          <path
            d="M22 24.6C19.4 28.6 8.6 27.8 8.6 21.6 8.6 16.4 18.4 15.4 19 21.2 19.2 25 12.6 25 12.6 21.8 12.6 20 15.2 20 15.2 21.6"
            fill="none"
            stroke="var(--bloom-paper)"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </g>
        <path
          className="bloom-half-heart bloom-motion"
          d="M36 19.6C24.6 12.6 25 3 30.6 3 34 3 36 6 36 9.4"
          pathLength="1"
          fill="none"
          stroke="var(--bloom-rose-fold)"
          strokeWidth="1.8"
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
      {[-19, 19, -25, 25].map((x, index) => (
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
      <path d="M0-.6V-3.4" stroke="var(--bloom-clover-lit)" strokeWidth=".7" />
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
        strokeWidth="1.2"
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

/** The shamrock as one plain silhouette for small sizes, foot at y=9. */
function RimShamrock({ x }: { x: number }) {
  return (
    <g transform={`translate(${x} 4.5)`} fill="var(--bloom-clover)">
      <path
        d="M0 0Q.4 2.4-.6 4.5"
        fill="none"
        stroke="var(--bloom-clover)"
        strokeWidth="1.4"
      />
      {[0, 112, 248].map((angle) => (
        <path
          key={angle}
          d={cloverLeaf}
          transform={`rotate(${angle}) scale(.76)`}
        />
      ))}
    </g>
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
function Knotwork() {
  return (
    <Sprite box={[-1, 0, 82, 9]}>
      <g fill="none" strokeWidth="1.7">
        {[0, 20, 40, 60].map((x) => (
          <g key={x} transform={`translate(${x} 0)`}>
            <path
              d="M0 1.4C5 1.4 5 8 10 8 11.8 8 12.9 7.1 13.7 6.1M16.3 3.3C17.1 2.3 18.2 1.4 20 1.4"
              stroke="var(--bloom-gold)"
            />
            <path
              d="M0 8C1.8 8 2.9 7.1 3.7 6.1M6.3 3.3C7.1 2.3 8.2 1.4 10 1.4 15 1.4 15 8 20 8"
              stroke="var(--bloom-clover)"
            />
          </g>
        ))}
      </g>
    </Sprite>
  );
}

function LoneShamrock() {
  return (
    <Sprite box={[0, 0, 12, 9]}>
      <RimShamrock x={6} />
    </Sprite>
  );
}

function StoneWall() {
  return (
    <Sprite box={[0, 0, 106, 9]}>
      <g
        fill="var(--bloom-stone)"
        stroke="var(--bloom-stone-edge)"
        strokeLinejoin="round"
      >
        <path d="M1 9.4C.4 5 2 3.2 5 3.2L13 2.6C16 2.8 16.6 5 16.2 9.4ZM17.4 9.4C17 5.6 18 4.6 20.4 4.4L26 4.2C28.6 4.4 29 6 28.6 9.4Z" />
        <path d="M43 9.4C42.6 5.4 43.6 3 47 2.6L58 2.2C61 2.4 61.6 5 61 9.4ZM62.2 9.4C62 6 63 4.8 65.4 4.6L71 4.6C73.4 5 73.8 7 73.4 9.4Z" />
        <path d="M88 9.4C87.6 5.6 89 3.6 91.6 3.4L101 3C104.4 3.4 105.4 6 105 9.4Z" />
      </g>
      <RimShamrock x={35.8} />
      <RimShamrock x={81} />
    </Sprite>
  );
}

function PotOfGold() {
  return (
    <Sprite box={[0, 0, 54, 9]}>
      <RimShamrock x={6} />
      <RimShamrock x={48} />
      <g stroke="var(--bloom-outline)" strokeWidth=".9">
        <g fill="var(--bloom-gold)">
          <circle cx="23" cy="3.4" r="2.1" />
          <circle cx="31" cy="3.4" r="2.1" />
          <circle cx="27" cy="2.6" r="2.1" />
        </g>
        <path
          d="M18.6 4.2H35.4V5.8H34.6C35.4 7.6 34.6 8.8 33.4 9.4H20.6C19.4 8.8 18.6 7.6 19.4 5.8H18.6Z"
          fill="var(--bloom-shoe)"
        />
      </g>
    </Sprite>
  );
}

function CloverBank() {
  return (
    <Sprite box={[0, 0, 84, 9]}>
      <path
        d="M0 9.4C10 7.2 22 6.6 40 7 58 6.4 74 7.2 84 9.4Z"
        fill="var(--bloom-clover)"
      />
      <RimShamrock x={18} />
      <RimShamrock x={42} />
      <RimShamrock x={66} />
    </Sprite>
  );
}

function CloverAvatar() {
  return (
    <Sprite box={[-6, -6, 12, 12]} className="bloom-charm">
      <g transform="translate(0 .2)">
        <g
          fill="var(--bloom-clover)"
          stroke="var(--bloom-halo)"
          strokeWidth="1.4"
          paintOrder="stroke"
        >
          <path d="M-.7 0H.7L.3 5.6H-1.5Z" />
          {[0, 112, 248].map((angle) => (
            <path
              key={angle}
              d={cloverLeaf}
              transform={`rotate(${angle}) scale(.94)`}
            />
          ))}
        </g>
        {[0, 112, 248].map((angle) => (
          <path
            key={angle}
            d={cloverLeaf}
            transform={`rotate(${angle}) scale(.94)`}
            fill="var(--bloom-clover)"
          />
        ))}
      </g>
    </Sprite>
  );
}

function HorseshoeEmblem() {
  const shoe = "M7.2 4.6C2.6 13.4 5.6 22.6 14 22.6S25.4 13.4 20.8 4.6";
  return (
    <Sprite box={[0, 0, 28, 28]} className="bloom-stamp bloom-motion">
      <g fill="none">
        <path d={shoe} stroke="var(--bloom-outline)" strokeWidth="6.8" />
        <path
          d="M4.4 3.6 9.8 5.2M23.6 3.6 18.2 5.2"
          stroke="var(--bloom-outline)"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <path d={shoe} stroke="var(--bloom-gold)" strokeWidth="4.4" />
        <path
          d="M5.4 10.4v.1M5.8 15.6v.1M9 20.4v.1M22.6 10.4v.1M22.2 15.6v.1M19 20.4v.1"
          stroke="var(--bloom-nail)"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
      </g>
      <g transform="translate(14 11.4) scale(.9)">
        <Shamrock />
      </g>
    </Sprite>
  );
}

function Sprout({
  left,
  at,
  stem,
  children,
}: {
  left: string;
  /** Moment of the shoot, as a fraction of the scene. */
  at: number;
  stem: string;
  children: ReactNode;
}) {
  return (
    <Sprite
      box={[-9, -22, 18, 22]}
      className="bloom-sprout"
      style={{ left, ...vars({ "--at": at }) }}
    >
      <path
        className="bloom-sprout-stem bloom-motion"
        d="M0 0Q2-6 0-13"
        pathLength="1"
        fill="none"
        stroke={stem}
        strokeWidth="1.5"
      />
      <g transform="translate(0 -13)">
        <g className="bloom-sprout-head bloom-motion">{children}</g>
      </g>
    </Sprite>
  );
}

const arcs = [
  { band: 1, d: "M1 34C1-6 99-6 99 34" },
  { band: 2, d: "M4 34C4-2.1 96-2.1 96 34" },
  { band: 3, d: "M7 34C7 1.8 93 1.8 93 34" },
  { band: 4, d: "M10 34C10 5.7 90 5.7 90 34" },
];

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
          {arcs.map(({ band, d }) => (
            <path
              key={band}
              d={d}
              fill="none"
              stroke={`var(--bloom-arc-${band})`}
            />
          ))}
        </svg>
      </span>
      {[
        { left: "14%", at: 0.1 },
        { left: "42%", at: 0.32 },
      ].map((sprout) => (
        <Sprout key={sprout.left} stem="var(--bloom-clover)" {...sprout}>
          <Shamrock />
        </Sprout>
      ))}
      <Sprout left="72%" at={0.53} stem="var(--bloom-clover)">
        <g transform="scale(1.22)">
          <g
            fill="var(--bloom-halo)"
            stroke="var(--bloom-halo)"
            strokeWidth="2.4"
            className="bloom-lucky-halo bloom-motion"
          >
            <path d={cloverLeaf} transform="rotate(-45)" />
          </g>
          {[45, 135, 225].map((angle) => (
            <g key={angle} transform={`rotate(${angle})`}>
              <CloverLeaf />
            </g>
          ))}
          <g transform="rotate(-45)">
            <path
              className="bloom-lucky-leaf bloom-motion"
              d={cloverLeaf}
              fill="var(--bloom-buckle)"
              stroke="var(--bloom-outline)"
              strokeWidth=".7"
            />
          </g>
        </g>
      </Sprout>
      <Sprite box={[-6, -6, 12, 12]} className="bloom-lucky-glint bloom-motion">
        <path
          d="M0-6Q.9-.9 6 0 .9.9 0 6-.9.9-6 0-.9-.9 0-6Z"
          fill="var(--bloom-gold)"
        />
      </Sprite>
      <Sprite box={[0, 0, 42, 34]} className="bloom-cloud bloom-motion">
        <path
          className="bloom-shower bloom-motion"
          d="M12 16 8.4 33M19 16 15.4 33M26 16 22.4 33M33 16 29.4 33"
          stroke="var(--bloom-rain)"
          strokeWidth="1.5"
          strokeDasharray="4 5"
          strokeLinecap="round"
        />
        <path
          d="M8 16.4C2 16.4 1 9.8 7 9.2 7 4 14 2 17.4 5.4 21 1.2 30 2.4 30.4 8 37 6.4 41 10 39.6 13.4 39 15.8 37 16.4 35 16.4Z"
          fill="var(--bloom-cloud)"
          stroke="var(--bloom-cloud-edge)"
          strokeWidth="1.2"
        />
        <path
          d="M12 13Q15 9.8 19 11.8M26 8.8Q29 7.8 31 10.2"
          fill="none"
          stroke="var(--bloom-cloud-edge)"
          strokeLinecap="round"
        />
      </Sprite>
    </>
  );
}

function Shoe({ side }: { side: "left" | "right" }) {
  return (
    <span className={`bloom-shoe bloom-shoe-${side} bloom-motion`}>
      <span className="bloom-tap bloom-motion">
        {side === "left" && (
          <Sprite box={[0, -2, 23, 17]} className="bloom-toe bloom-motion">
            <g stroke="var(--bloom-outline)" strokeLinejoin="round">
              <path
                d="M8 5 7.4-.8Q11.5-2 15.6-.8L15 5Z"
                fill="var(--bloom-clover-lit)"
              />
              <path
                d="M6.4 12.8C5.6 7.4 7.4 3.2 11.5 3.2S17.4 7.4 16.6 12.8Z"
                fill="var(--bloom-shoe)"
              />
              <path
                d="M5.8 12.4H17.2V14.5H5.8Z"
                fill="var(--bloom-stone-edge)"
              />
            </g>
            <rect
              x="9.1"
              y="4.8"
              width="4.8"
              height="4.4"
              rx=".7"
              fill="var(--bloom-ink)"
              stroke="var(--bloom-buckle)"
              strokeWidth="1.5"
            />
          </Sprite>
        )}
        <Sprite box={[0, -2, 23, 17]} className="bloom-turn bloom-motion">
          <g stroke="var(--bloom-outline)" strokeLinejoin="round">
            <path
              d="M5.6 4.4 6.6-1.2Q9.6-1.6 11.8.8L11.6 6.4Z"
              fill="var(--bloom-clover-lit)"
            />
            <path
              d="M2 2.6C4 4.4 7 4.6 9.4 3.6 11 6.6 15 7.4 19 8.4 22 9.2 22.2 12 21 12.8H1.8C1 9 1.2 5.6 2 2.6Z"
              fill="var(--bloom-shoe)"
            />
            <path
              d="M1.6 12.4H21.4V13.8H7.6V14.5H1.6Z"
              fill="var(--bloom-stone-edge)"
            />
          </g>
          <rect
            x="10"
            y="3.4"
            width="4.8"
            height="4.4"
            rx=".7"
            transform="rotate(24 12.4 5.6)"
            fill="var(--bloom-ink)"
            stroke="var(--bloom-buckle)"
            strokeWidth="1.5"
          />
        </Sprite>
      </span>
    </span>
  );
}

/** Buckled shoes dance a jig with nobody in them, then click their heels. */
function EmptyShoes() {
  return (
    <>
      {[
        { left: "calc(4cqw + 22px)", at: 0.3 },
        { left: "calc(28cqw + 22px)", at: 0.54 },
        { left: "calc(54cqw + 60px)", at: 0.8 },
      ].map((sprout) => (
        <Sprout key={sprout.left} stem="var(--bloom-clover)" {...sprout}>
          <g transform="scale(.9)">
            <Shamrock />
          </g>
        </Sprout>
      ))}
      <span className="bloom-jig bloom-motion">
        <Shoe side="left" />
        <Shoe side="right" />
        <Sprite box={[-9, -4, 18, 12]} className="bloom-click bloom-motion">
          <path
            d="M0 1.4V6.6M-3 .6-7 4M3 .6 7 4"
            stroke="var(--bloom-gold)"
            strokeWidth="1.6"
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
      {[0, 60, 120, 180, 240, 300].map((angle) => (
        <ellipse
          key={angle}
          cy="-3.9"
          rx="1.9"
          ry="2.6"
          transform={`rotate(${angle})`}
          fill="var(--bloom-petal)"
          stroke="var(--bloom-petal-edge)"
          strokeWidth=".9"
        />
      ))}
      <circle
        r="2.2"
        fill="var(--bloom-sun)"
        stroke="var(--bloom-petal-edge)"
        strokeWidth=".6"
      />
    </>
  );
}

function Pollen() {
  return <circle r="2.2" fill="var(--bloom-sun)" />;
}

/** The foot of the seed is at y=6.6. */
function DandelionSeed() {
  return (
    <>
      <path
        d="M0 5V-1M0-1-4.8-3.6M0-1-2.7-5.6M0-1V-6.2M0-1 2.7-5.6M0-1 4.8-3.6"
        fill="none"
        stroke="var(--bloom-seed)"
        strokeLinecap="round"
      />
      <ellipse cy="5.2" rx="1" ry="1.5" fill="var(--bloom-husk)" />
    </>
  );
}

function Ladybird() {
  return (
    <>
      <path
        d="M-2.4 2.4-3 3.6M0 2.4V3.6M2.4 2.4 3 3.6M4.4-.6 6-2"
        stroke="var(--bloom-outline)"
        strokeWidth=".8"
        strokeLinecap="round"
      />
      <circle cx="3.8" cy=".9" r="1.8" fill="var(--bloom-outline)" />
      <path
        d="M-4.6 2.5C-4.8-3.8 3.6-4 3.8 2.5Z"
        fill="var(--bloom-poppy)"
        stroke="var(--bloom-ink)"
        strokeWidth=".7"
      />
      <path
        d="M-2.4.6v.1M.2-1v.1M1.7 1v.1M-.8 1.5v.1"
        stroke="var(--bloom-ink)"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </>
  );
}

function Bee() {
  return (
    <>
      <path
        d="M-.4-1.6C-3-6.2-5-4.4-3.2-2ZM.8-1.8C.4-6.4 3.4-6.2 2.6-2Z"
        fill="var(--bloom-wing)"
        stroke="var(--bloom-outline)"
        strokeWidth=".6"
      />
      <ellipse
        rx="4.4"
        ry="2.8"
        fill="var(--bloom-honey)"
        stroke="var(--bloom-ink)"
        strokeWidth=".7"
      />
      <path
        d="M-1.8-2.4V2.4M.7-2.6V2.6"
        stroke="var(--bloom-ink)"
        strokeWidth="1.3"
      />
      <circle cx="3" cy="-.4" r=".7" fill="var(--bloom-ink)" />
    </>
  );
}

/** Pennants on a cord tied to the edge above them; they hang below it. */
function Bunting() {
  return (
    <Sprite box={[0, 0, 92, 9]}>
      {(["poppy", "sun", "sky", "leaf", "poppy", "sky"] as const).map(
        (color, index) => {
          const x = 6 + index * 14;
          const y = 0.8 + ((x + 5) * (87 - x)) / 1220;
          return (
            <path
              key={x}
              d={`M${x} ${y}h10l-5 5.8Z`}
              fill={`var(--bloom-${color})`}
              stroke="var(--bloom-outline)"
              strokeWidth=".9"
              strokeLinejoin="round"
            />
          );
        },
      )}
      <path
        d="M1 .8Q46 4.2 91 .8"
        fill="none"
        stroke="var(--bloom-husk)"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
    </Sprite>
  );
}

const grass =
  "M0 9.4C.8 6.4 0 4.4-1.4 2.4 1.4 3.6 2.6 5.4 3 7 3 4.4 3.8 2.2 5.4.6 5.4 3.8 5.2 5.4 5.6 7 6.4 5.2 7.6 4.4 9.2 4 8 5.8 7.6 7.4 7.6 9.4Z";

function Grass({ x }: { x: number }) {
  return (
    <path d={grass} transform={`translate(${x} 0)`} fill="var(--bloom-leaf)" />
  );
}

/** A flower as one solid silhouette for small sizes, foot at y=9. */
function RimFlower({ x, color }: { x: number; color: string }) {
  return (
    <g transform={`translate(${x} 3.7)`}>
      <path d="M0 0V5.4" stroke="var(--bloom-leaf)" strokeWidth="1.4" />
      {[0, 72, 144, 216, 288].map((angle) => (
        <circle
          key={angle}
          cy="-2"
          r="1.6"
          transform={`rotate(${angle})`}
          fill={color}
        />
      ))}
      <circle r="1.3" fill="var(--bloom-sun)" />
    </g>
  );
}

function RimTulip({ x, color }: { x: number; color: string }) {
  return (
    <g transform={`translate(${x} 0)`}>
      <path
        d="M0 9V5M0 8.6Q-3 7.4-3.4 5.4M0 8.6Q3 7.4 3.4 5.4"
        fill="none"
        stroke="var(--bloom-leaf)"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <path
        d="M-2.8.6-1.3 2 0 .2 1.3 2 2.8.6C3.4 3.6 2 5.6 0 5.6S-3.4 3.6-2.8.6Z"
        fill={color}
      />
    </g>
  );
}

function MeadowPatch() {
  return (
    <Sprite box={[0, 0, 104, 9]}>
      <path
        d="M0 9.4C10 7.6 28 7.2 52 7.4 76 7.2 94 7.6 104 9.4Z"
        fill="var(--bloom-leaf)"
      />
      <Grass x={8} />
      <RimFlower x={27} color="var(--bloom-blossom)" />
      <Grass x={36} />
      <g transform="translate(58 4.6) scale(.95)">
        <Ladybird />
      </g>
      <RimFlower x={75} color="var(--bloom-sky)" />
      <Grass x={84} />
    </Sprite>
  );
}

function TulipBed() {
  return (
    <Sprite box={[0, 0, 74, 9]}>
      <path d="M0 9.4Q16 7.2 37 7.4T74 9.4Z" fill="var(--bloom-leaf)" />
      <RimTulip x={13} color="var(--bloom-poppy)" />
      <RimTulip x={25} color="var(--bloom-blossom)" />
      <RimTulip x={37} color="var(--bloom-poppy)" />
      <RimTulip x={49} color="var(--bloom-blossom)" />
      <RimTulip x={61} color="var(--bloom-poppy)" />
    </Sprite>
  );
}

function GrassTuft() {
  return (
    <Sprite box={[0, 0, 42, 9]}>
      <path d="M0 9.4Q20 7 42 9.4Z" fill="var(--bloom-leaf)" />
      <Grass x={5} />
      <RimFlower x={21} color="var(--bloom-sky)" />
      <Grass x={28} />
    </Sprite>
  );
}

function DaisyAvatar() {
  return (
    <>
      <Sprite box={[-6, -6, 12, 12]} className="bloom-charm">
        <circle r="5.6" fill="var(--bloom-halo)" />
        {[0, 72, 144, 216, 288].map((angle) => (
          <circle
            key={angle}
            cy="-3"
            r="2.2"
            transform={`rotate(${angle})`}
            fill="var(--bloom-blossom)"
          />
        ))}
        <circle r="1.9" fill="var(--bloom-sun)" />
      </Sprite>
      <Sprite box={[-6, -6, 12, 12]} className="bloom-charm bloom-charm-low">
        <path
          d="M-.4.4C-.6-3.4 1.6-5 4.6-4.6 4.6-1.6 3 .8-.4.4Z"
          fill="var(--bloom-leaf)"
        />
        <circle cx="-1" cy="1.2" r="3" fill="var(--bloom-poppy)" />
      </Sprite>
    </>
  );
}

function BeeEmblem() {
  return (
    <Sprite box={[0, 0, 28, 28]} className="bloom-stamp bloom-motion">
      <g stroke="var(--bloom-outline)" strokeWidth="1.2" strokeLinejoin="round">
        <path
          d="M12 12C5.4 10.6 3.6 3.8 7.4 3.4 11 3 13.4 7.4 13.6 12ZM14.4 12C13 5.6 16 2 19 3.2 22.2 4.6 20 10 16.6 12.4Z"
          fill="var(--bloom-wing)"
        />
        <path
          d="M22 12.6Q23.4 9.6 25.4 10.4"
          fill="none"
          strokeLinecap="round"
        />
        <path d="M5 18 2.4 18.6 5 20Z" fill="var(--bloom-outline)" />
        <ellipse
          cx="14.4"
          cy="17.6"
          rx="10"
          ry="6.6"
          fill="var(--bloom-honey)"
        />
      </g>
      <path
        d="M9.2 12.6Q7.8 17.6 9.2 22.6M14.4 11.6Q13.2 17.6 14.4 23.6"
        fill="none"
        stroke="var(--bloom-ink)"
        strokeWidth="2.7"
      />
      <circle cx="20.6" cy="16.2" r="1.4" fill="var(--bloom-ink)" />
      <path
        d="M19.4 19.8Q21 20.8 22.4 19.4"
        fill="none"
        stroke="var(--bloom-ink)"
        strokeLinecap="round"
      />
    </Sprite>
  );
}

// Opposite pairs pass each other at the pole thirteen pixels apart.
const ribbons = [
  { color: "poppy", y: 11, turn: 0 },
  { color: "sky", y: 17, turn: 0.25 },
  { color: "leaf", y: 24, turn: 0.5 },
  { color: "sun", y: 30, turn: 0.75 },
] as const;

/** Every bee is drawn behind and in front of the pole and shown in one half lap. */
function MayRibbons({ half }: { half: "back" | "front" }) {
  return (
    <g className="bloom-unfurl bloom-motion">
      {ribbons.map(({ color, y, turn }) => (
        <g
          key={color}
          className={`bloom-half bloom-half-${half} bloom-motion`}
          style={vars({ "--turn": turn })}
        >
          <g transform={`translate(0 6) scale(1 ${(y - 6) / 23})`}>
            <path
              className="bloom-ribbon bloom-motion"
              d="M0 0Q22 9 38 23"
              fill="none"
              stroke={`var(--bloom-${color})`}
              strokeWidth="2"
              strokeLinejoin="round"
            />
          </g>
          <g transform={`translate(0 ${y})`}>
            <g className="bloom-bee-orbit bloom-motion">
              <g transform={half === "front" ? "scale(-1 1)" : "scale(.96)"}>
                <g className="bloom-bee-turn bloom-motion">
                  <Bee />
                </g>
              </g>
            </g>
          </g>
        </g>
      ))}
    </g>
  );
}

/** Four bees take the ribbon ends and weave them around a maypole. */
function MaypoleBees() {
  return (
    <>
      {[
        { left: "10%", at: 0.05 },
        { left: "88%", at: 0.09 },
      ].map((sprout) => (
        <Sprout key={sprout.left} stem="var(--bloom-leaf)" {...sprout}>
          <Daisy />
        </Sprout>
      ))}
      <Sprite box={[-48, 0, 96, 34]} className="bloom-maypole bloom-motion">
        <MayRibbons half="back" />
        <path d="M0 5V34" stroke="var(--bloom-husk)" strokeWidth="3" />
        <g className="bloom-weave bloom-motion">
          <path
            d="M-1.5 11 1.5 9M-1.5 19 1.5 17M-1.5 27 1.5 25"
            stroke="var(--bloom-poppy)"
            strokeWidth="2.4"
          />
          <path
            d="M-1.5 15 1.5 13M-1.5 23 1.5 21M-1.5 31 1.5 29"
            stroke="var(--bloom-sky)"
            strokeWidth="2.4"
          />
        </g>
        <MayRibbons half="front" />
        <path
          d="M-6 7Q-3.6 3.4 0 5.6 3.6 3.4 6 7 2.4 9.2 0 7.4-2.4 9.2-6 7Z"
          fill="var(--bloom-leaf)"
        />
        <circle cy="4.6" r="2.6" fill="var(--bloom-sun)" />
      </Sprite>
    </>
  );
}

const seeds = [-150, -120, -92, -64, -36, 28, 54, 80, 106, 134, 162];

/** A ladybird climbs a dandelion clock, a gust arrives, and one seed carries it away. */
function DandelionFlight() {
  return (
    <>
      <Sprite box={[0, 0, 60, 34]} className="bloom-dandelion">
        <path
          d="M10 34Q11 28 7 25.4M14 34Q14 29 18 27.4M45 34Q45 28 49 25.4M50 34 51 29.4"
          fill="none"
          stroke="var(--bloom-leaf)"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <g className="bloom-dandelion-stem bloom-motion">
          <path
            d="M29 34Q36 27 34 16"
            fill="none"
            stroke="var(--bloom-leaf)"
            strokeWidth="1.8"
          />
          <circle cx="34" cy="16" r="2.2" fill="var(--bloom-husk)" />
        </g>
      </Sprite>
      {seeds.map((angle, index) => (
        <Sprite
          key={angle}
          box={[-7, -8.4, 14, 15]}
          className="bloom-clock-seed bloom-motion"
          style={vars({
            "--angle": `${angle}deg`,
            "--order": (index * 4) % 11,
            "--reach": 0.42 + ((index * 7) % 11) * 0.058,
            "--drop": `${((index * 5) % 11) * 1.5}px`,
          })}
        >
          <DandelionSeed />
        </Sprite>
      ))}
      <Sprite box={[0, 0, 120, 34]} className="bloom-gust bloom-motion">
        <path
          d="M2 10C20 4 34 14 56 8S84 3 88 7 80 13 78 9M8 22C32 17 52 26 84 19S108 14 112 18"
          pathLength="1"
          fill="none"
          stroke="var(--bloom-seed)"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
      </Sprite>
      <span className="bloom-rider bloom-motion">
        <span className="bloom-rider-bob bloom-motion">
          <Sprite box={[-7, -8.4, 14, 15]} className="bloom-rider-seed">
            <DandelionSeed />
          </Sprite>
          <Sprite
            box={[-7, -4.5, 14, 9]}
            className="bloom-rider-bug bloom-motion"
          >
            <Ladybird />
          </Sprite>
        </span>
      </span>
    </>
  );
}

const valentines: SeasonalVisuals = {
  Atmosphere: driftArt("valentines", 24, [FlatHeart, ThreadCurl, PaperHeart]),
  ornaments: {
    composer: ornament(
      "valentines",
      "trim",
      row(StitchedHeart, RibbonBow, StitchedHeart, RibbonBow, StitchedHeart),
    ),
    "sidebar-rim": ornament("valentines", "trim", SewnRim),
    "chat-rim": ornament(
      "valentines",
      "trim",
      row(LaceHeart, PostedLetter, LaceHeart, PostedLetter, LaceHeart),
    ),
    avatar: ornament("valentines", "avatar", HeartAvatar),
    "toast-rim": ornament(
      "valentines",
      "trim",
      row(AirmailStripes, AirmailStripes, AirmailStripes, AirmailStripes),
    ),
    "toast-emblem": ornament("valentines", "emblem", SealEmblem),
  },
  scenes: [
    scene("valentines", "love-letter", 12_600, LoveLetter),
    scene("valentines", "snail-meeting", 12_400, SnailMeeting),
  ],
};

const saintPatrick: SeasonalVisuals = {
  Atmosphere: driftArt("saint-patrick", 30, [
    RainThread,
    FoldedShamrock,
    Shamrock,
  ]),
  ornaments: {
    composer: ornament(
      "saint-patrick",
      "trim",
      row(Knotwork, LoneShamrock, Knotwork, LoneShamrock, Knotwork),
    ),
    "sidebar-rim": ornament(
      "saint-patrick",
      "trim",
      row(StoneWall, StoneWall, StoneWall),
    ),
    "chat-rim": ornament(
      "saint-patrick",
      "trim",
      row(CloverBank, PotOfGold, CloverBank, PotOfGold, CloverBank),
    ),
    avatar: ornament("saint-patrick", "avatar", CloverAvatar),
    "toast-rim": ornament(
      "saint-patrick",
      "trim",
      row(Knotwork, Knotwork, Knotwork, Knotwork),
    ),
    "toast-emblem": ornament("saint-patrick", "emblem", HorseshoeEmblem),
  },
  scenes: [
    scene("saint-patrick", "fourth-leaf", 12_800, FourthLeaf),
    scene("saint-patrick", "empty-shoes", 12_200, EmptyShoes),
  ],
};

const springFestival: SeasonalVisuals = {
  Atmosphere: driftArt("spring-festival", 27, [
    Pollen,
    DandelionSeed,
    DandelionSeed,
  ]),
  ornaments: {
    composer: ornament("spring-festival", "hang", row(Bunting, Bunting)),
    "sidebar-rim": ornament(
      "spring-festival",
      "trim",
      row(MeadowPatch, MeadowPatch, MeadowPatch),
    ),
    "chat-rim": ornament(
      "spring-festival",
      "trim",
      row(TulipBed, GrassTuft, TulipBed, GrassTuft, TulipBed),
    ),
    avatar: ornament("spring-festival", "avatar", DaisyAvatar),
    "toast-rim": ornament(
      "spring-festival",
      "trim",
      row(GrassTuft, TulipBed, GrassTuft, TulipBed, GrassTuft),
    ),
    "toast-emblem": ornament("spring-festival", "emblem", BeeEmblem),
  },
  scenes: [
    scene("spring-festival", "maypole-bees", 13_000, MaypoleBees),
    scene("spring-festival", "dandelion-flight", 12_800, DandelionFlight),
  ],
};

/** Automatic months resolve to "ambient" and manual choice to "celebration"; both share this art. */
export const bloom: Readonly<Record<BloomEventId, SeasonalVisualTheme>> = {
  valentines: () => valentines,
  "saint-patrick": () => saintPatrick,
  "spring-festival": () => springFestival,
};
