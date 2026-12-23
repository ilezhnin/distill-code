import { type CSSProperties, type ReactNode, useId } from "react";
import type { SeasonalEventId } from "../../calendar";
import type {
  SeasonalArtProps,
  SeasonalVisuals,
  SeasonalVisualTheme,
} from "../theme";
import "./sky.css";

function vars(values: Record<`--sky-${string}`, string | number>) {
  return values as CSSProperties;
}

/** Fixed-size art placed along a trim, so wide ledges never stretch it. */
function Piece({
  at,
  width,
  children,
}: {
  at: number;
  width: number;
  children: ReactNode;
}) {
  return (
    <svg
      aria-hidden="true"
      className="sky-piece"
      style={{ left: `${at}%`, width, marginLeft: -width / 2 }}
      viewBox={`0 0 ${width} 7`}
    >
      {children}
    </svg>
  );
}

/** Units 0–120 are always visible; wider composers reveal up to -120–240. */
function Stage({
  event,
  seconds,
  children,
}: {
  event: string;
  seconds: number;
  children: ReactNode;
}) {
  return (
    <span
      className={`sky-art sky-scene ${event}`}
      style={vars({ "--sky-duration": `${seconds}s` })}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 120 34"
        preserveAspectRatio="xMidYMax meet"
      >
        {children}
      </svg>
    </span>
  );
}

function Frame({ event, children }: { event: string; children: ReactNode }) {
  return (
    <span className={`sky-art sky-frame ${event}`}>
      <svg aria-hidden="true" viewBox="0 0 36 36">
        {children}
      </svg>
    </span>
  );
}

function Glint() {
  return <path d="M0-4Q.5-.5 4 0 .5.5 0 4-.5.5-4 0-.5-.5 0-4Z" />;
}

/* Summer solstice: a flowering meadow under the longest light. */

function Daisy() {
  return (
    <>
      <g className="solstice-petals">
        {[0, 45, 90, 135, 180, 225, 270, 315].map((angle) => (
          <ellipse
            key={angle}
            cy="-3.1"
            rx="1.15"
            ry="2.1"
            transform={`rotate(${angle})`}
          />
        ))}
      </g>
      <circle r="1.6" className="solstice-gold" />
    </>
  );
}

function SeedParachute() {
  return (
    <svg aria-hidden="true" viewBox="0 0 14 18">
      <path
        className="solstice-stem"
        d="M7 15V7M7 7 1.5 4M7 7 3.6 1.8M7 7V.8M7 7l3.4-5.2M7 7l5.5-3"
      />
      <path className="solstice-seed" d="M7 13.4q1.2 1.7 0 4-1.2-2.3 0-4Z" />
    </svg>
  );
}

const floatingSeeds = Array.from({ length: 16 }, (_, index) => index);

function SolsticeAtmosphere({ intensity }: SeasonalArtProps) {
  return (
    <span className="sky-art sky-atmosphere solstice">
      <span className="solstice-glow" />
      <span className="solstice-shaft" />
      <span className="solstice-shaft solstice-shaft-late" />
      <svg aria-hidden="true" className="solstice-path" viewBox="0 0 400 200">
        <path d="M12 206C90-32 310-32 388 206" />
        <path d="M58 206C122 32 278 32 342 206" />
      </svg>
      {floatingSeeds.slice(0, Math.ceil(intensity * 16)).map((index) => {
        const duration = 34 + ((index * 7) % 17);
        return (
          <span
            key={index}
            className="solstice-float"
            style={vars({
              "--sky-row": `${(index * 61 + 18) % 100}%`,
              "--sky-rest": `${(index * 43 + 7) % 97}%`,
              "--sky-time": `${duration}s`,
              "--sky-delay": `${-duration * (((index * 37 + 9) % 53) / 53)}s`,
              "--sky-size": `${7 + (index % 3) * 3}px`,
              "--sky-depth": 0.28 + (index % 3) * 0.13,
            })}
          >
            <SeedParachute />
          </span>
        );
      })}
    </span>
  );
}

function MeadowTuft({ at, flower }: { at: number; flower?: boolean }) {
  return (
    <Piece at={at} width={26}>
      <path
        className="solstice-blade"
        d="M2 7Q3 4 1 2.4M5 7Q5 3 7.6 1M8.5 7Q8 4.4 6.8 3.4M12 7q0-2.6 1.4-4M19 7q.2-3-1.4-5M22 7q-.2-2.4 2-4"
      />
      {flower && (
        <g transform="translate(13.6 3) scale(.56)">
          <Daisy />
        </g>
      )}
      <circle className="solstice-gold" cx="17.6" cy="1.8" r=".9" />
    </Piece>
  );
}

function SolsticeComposer() {
  return (
    <span className="sky-art sky-trim solstice solstice-ground">
      {[4, 11, 23, 41, 62, 79, 88, 96].map((at, index) => (
        <MeadowTuft key={at} at={at} flower={index % 3 !== 1} />
      ))}
    </span>
  );
}

function SolsticeLedge() {
  return (
    <span className="sky-art sky-trim solstice">
      <svg
        aria-hidden="true"
        className="solstice-garland"
        viewBox="0 0 120 7"
        preserveAspectRatio="none"
      >
        <path d="M0 .8Q20 8 40 .8 60 8 80 .8 100 8 120 .8" />
      </svg>
      {[8.5, 16.6, 25, 42, 50, 58, 75, 83.4, 91.5].map((at, index) => (
        <Piece key={at} at={at} width={14}>
          {index % 3 === 1 ? (
            <g transform="translate(7 3.5) scale(.62)">
              <Daisy />
            </g>
          ) : (
            <path
              className="solstice-leaf"
              d="M7 3.4Q4.4.6 1 2q1.8 2.8 6 1.4Zm0 0Q9 6.8 13 5.4 11.4 2.4 7 3.4Z"
            />
          )}
        </Piece>
      ))}
    </span>
  );
}

function SolsticeAvatar() {
  return (
    <Frame event="solstice">
      <path className="solstice-stem" d="M2 24Q1 4 24 2M12 34Q34 35 34 13" />
      <path
        className="solstice-leaf"
        d="M2 21q4-.4 4-5-3.8.4-4 5ZM3.5 13q4.5.6 5.5-4-4.7-.3-5.5 4ZM9 6.5q4 2 6.6-2Q11.3 2 9 6.5ZM34 16q-4 .4-4 5 3.8-.4 4-5ZM32.5 24q-4.5-.6-5.5 4 4.7.3 5.5-4ZM26 30.5q-4-1.5-6.6 2 4.3 2.5 6.6-2Z"
      />
      <g transform="translate(29.5 6.5)">
        <Daisy />
      </g>
      <g transform="translate(5.5 30.5) scale(.66)">
        <Daisy />
      </g>
    </Frame>
  );
}

function SolsticeToast() {
  return (
    <span className="sky-art sky-trim solstice solstice-ground">
      <svg
        aria-hidden="true"
        className="sky-piece sky-toast-mark"
        viewBox="0 0 34 7"
      >
        <g className="solstice-dawn">
          <path className="solstice-gold" d="M12 7a5 4.6 0 0 1 10 0Z" />
          <path
            className="solstice-rays"
            d="M9.5 5.5 5 4.4M11.3 3 8.4.9M17 1.2V0M22.7 3l2.9-2.1M24.5 5.5 29 4.4"
          />
        </g>
      </svg>
      <MeadowTuft at={6} />
    </span>
  );
}

const openingFlowers = [
  { x: 27, height: 9 },
  { x: 95, height: 8 },
  { x: 8, height: 12 },
  { x: 113, height: 13 },
  { x: -22, height: 9 },
  { x: 144, height: 10 },
  { x: -62, height: 13 },
  { x: 182, height: 12 },
  { x: -98, height: 9 },
  { x: 218, height: 9 },
];

/** The solstice sun rises through a stone gate and wakes the meadow outward. */
function SunGate() {
  const light = useId();
  return (
    <Stage event="solstice" seconds={7.2}>
      <svg aria-hidden="true" x="-120" y="0" width="360" height="31.5">
        <g transform="translate(120 0)">
          <radialGradient
            id={light}
            gradientUnits="userSpaceOnUse"
            cx="60"
            cy="22"
            r="150"
          >
            <stop className="solstice-light" offset=".06" />
            <stop className="solstice-light" offset="1" stopOpacity="0" />
          </radialGradient>
          <path
            className="solstice-beam"
            fill={`url(#${light})`}
            d="M60 22-100 1v7ZM60 22-100 17v7ZM60 22 220 1v7ZM60 22 220 17v7ZM60 22-6-10h22ZM60 22 126-10h-22ZM60 22 46-10h28Z"
          />
          <g transform="translate(60 0)">
            <g className="solstice-sun">
              <circle className="solstice-halo" r="10" />
              <circle className="solstice-gold" r="6.2" />
            </g>
          </g>
        </g>
      </svg>
      <ellipse className="solstice-pool" cx="60" cy="32" rx="150" ry="2" />
      <g className="solstice-stones">
        <path d="M43.5 32 44.6 13.5l6.2-.8 1 19.3ZM68.3 32l1-19.4 6.4 1.2L76.6 32ZM39.6 13.8l1-5 19.5-1.3 18.7 1.1 1.7 4.7-20.4.9Z" />
        <path d="m12.5 32 1.4-12.7 4.2-2.2 3.4 2.8L22 32ZM99.5 32l.6-9.5 5-2.3 3 3.2.6 8.6Z" />
        <path
          className="solstice-chisel"
          d="m46.5 17 .2 5m26.3-3-.4 6M47 10.3l8-.7m8 .2 9 .6M16 21l-.4 4m87.7-1 .2 4"
        />
      </g>
      <g className="sky-present">
        {openingFlowers.map(({ x, height }, index) => (
          <g key={x} transform={`translate(${x} 33)`}>
            <g
              className="solstice-grow"
              style={vars({
                "--sky-delay": `${1.9 + Math.floor(index / 2) * 0.24}s`,
              })}
            >
              <path
                className="solstice-blade"
                d={`M0 0Q-1.5${-height / 2} 0${-height}M0-1Q3-3 4-6`}
              />
              <g transform={`translate(0 ${-height}) scale(.8)`}>
                <g className="solstice-open">
                  <Daisy />
                </g>
              </g>
            </g>
          </g>
        ))}
      </g>
    </Stage>
  );
}

const seeds = [
  { angle: -105, dx: 46, dy: -9 },
  { angle: -65, dx: 66, dy: -4 },
  { angle: -22, dx: 88, dy: -9 },
  { angle: 20, dx: 74, dy: 2 },
  { angle: 62, dx: 104, dy: -3 },
  { angle: 103, dx: 57, dy: 5 },
];

/** A bumblebee bows a daisy, leaves dusted, and its wake frees the seeds. */
function BeeVisit() {
  return (
    <Stage event="solstice" seconds={7.6}>
      <g className="sky-present" transform="translate(18 34)">
        <path className="solstice-blade" d="M0 0Q-2-7 1-13M0-2q-5-2-6-7" />
        <g transform="translate(1 -13) scale(.8)">
          <Daisy />
        </g>
      </g>
      <g transform="translate(54 34)">
        <g className="solstice-bow">
          <path className="solstice-blade" d="M0 0Q2-8 0-16M.7-4q5-1 7-6" />
          <g transform="translate(0 -16) scale(1.15 .85)">
            <Daisy />
          </g>
        </g>
      </g>
      <g transform="translate(100 34)">
        <g className="sky-present solstice-puff">
          <path className="solstice-blade" d="M0 0Q-2-10 0-19" />
          <circle className="solstice-seed" cy="-19" r="1.5" />
          {seeds.map(({ angle, dx, dy }, index) => (
            <g
              key={angle}
              className="solstice-released"
              style={vars({
                "--sky-x": `${dx}px`,
                "--sky-y": `${dy}px`,
                "--sky-delay": `${index * 0.09}s`,
              })}
            >
              <path
                className="solstice-stem"
                transform={`translate(0 -19) rotate(${angle})`}
                d="M0-1.5V-6M0-4-2.4-6.4M0-4 2.4-6.4M0-4-1.2-7M0-4 1.2-7"
              />
            </g>
          ))}
        </g>
      </g>
      <path
        className="solstice-hum"
        pathLength="1"
        d="M-118 9C-90 25-66 0-34 10-12 17 6 0 24 6 38 10 44 10 52 11"
      />
      <g className="solstice-bee">
        <g className="solstice-wings">
          <ellipse
            cx="-1.5"
            cy="-5.6"
            rx="2.4"
            ry="4"
            transform="rotate(-24 -1.5 -5.6)"
          />
          <ellipse
            cx="2"
            cy="-5.6"
            rx="2"
            ry="3.6"
            transform="rotate(16 2 -5.6)"
          />
        </g>
        <ellipse className="solstice-fur" rx="6.2" ry="4" />
        <path
          className="solstice-stripes"
          d="M-3.4-3.3Q-4.6 0-3.4 3.3L-1.2 3.9Q-2.3 0-1.2-3.9ZM1-3.95Q0 0 1 3.95L3 3.5Q2.2 0 3-3.5Z"
        />
        <circle className="solstice-stripes" cx="6" cy="-.2" r="2.3" />
        <path
          className="solstice-feelers"
          d="M7-2.2q1-2 2.7-2M7.8-1.4q1.5-.9 2.7-.4M-2 3.8l-.6 2M1.5 3.9l.2 1.9"
        />
        <g className="solstice-dusting">
          <circle cx="-2.6" cy="5" r="1.2" />
          <circle cx="1.7" cy="5.2" r="1.2" />
        </g>
      </g>
    </Stage>
  );
}

/* Tanabata: wishes on bamboo beside the river of stars. */

const bambooLeaf = "M0 0Q3.8-2.5 9 .4 3.8 2 0 0Z";

function BambooLeaves() {
  return (
    <g className="tanabata-leaf">
      {[-28, 14, 52].map((angle) => (
        <path key={angle} d={bambooLeaf} transform={`rotate(${angle})`} />
      ))}
    </g>
  );
}

/** Paper only: small marks suggest folds and brushwork without lettering. */
function WishStrip({ tone }: { tone: number }) {
  return (
    <g className={`tanabata-paper-${tone}`}>
      <path className="tanabata-thread" d="M0-3V0" />
      <path d="M-2.4 0h4.8v11.5l-2.4-.9-2.4.9Z" />
      <path className="tanabata-crease" d="M-1 2.6v5.6M.9 2v4" />
    </g>
  );
}

const fallingLeaves = Array.from({ length: 9 }, (_, index) => index);

function TanabataAtmosphere({ intensity }: SeasonalArtProps) {
  return (
    <span className="sky-art sky-atmosphere tanabata">
      <span className="tanabata-river">
        <span className="tanabata-dust" />
        <span className="tanabata-dust tanabata-dust-near" />
      </span>
      {["weaver", "herder"].map((star) => (
        <svg
          aria-hidden="true"
          key={star}
          className={`tanabata-lover tanabata-${star}`}
          viewBox="0 0 40 40"
        >
          <circle cx="20" cy="20" r="11" />
          <g transform="translate(20 20) scale(1.9)">
            <Glint />
          </g>
        </svg>
      ))}
      {fallingLeaves.slice(0, Math.ceil(intensity * 9)).map((index) => {
        const duration = 27 + ((index * 5) % 13);
        return (
          <span
            key={index}
            className="tanabata-fall"
            style={vars({
              "--sky-column": `${(index * 47 + 12) % 100}%`,
              "--sky-rest": `${(index * 37 + 9) % 94}%`,
              "--sky-time": `${duration}s`,
              "--sky-delay": `${-duration * (((index * 31 + 5) % 41) / 41)}s`,
              "--sky-depth": 0.3 + (index % 3) * 0.12,
            })}
          >
            <svg aria-hidden="true" viewBox="0 0 12 4">
              <path
                className="tanabata-leaf"
                d="M0 2Q5-1.5 12 2.3 5 4.5 0 2Z"
              />
            </svg>
          </span>
        );
      })}
    </span>
  );
}

function TanabataComposer() {
  return (
    <span className="sky-art sky-trim tanabata">
      <span className="tanabata-culm" />
      {[3, 18, 37, 58, 76, 93].map((at, index) => (
        <Piece key={at} at={at} width={30}>
          <path className="tanabata-node" d="M9 3.5v3.5M10.6 3.5v3.5" />
          <g
            transform={`translate(10 4) scale(${index % 2 ? 1 : -1} 1) rotate(-22) scale(.92)`}
          >
            <path className="tanabata-leaf" d={bambooLeaf} />
            <path
              className="tanabata-leaf"
              d={bambooLeaf}
              transform="rotate(24)"
            />
          </g>
        </Piece>
      ))}
    </span>
  );
}

function PaperLantern() {
  return (
    <>
      <path className="tanabata-thread" d="M7 0v1.5" />
      <path className="tanabata-paper-1" d="M7 1.2 9.8 3 7 4.8 4.2 3Z" />
      <path className="tanabata-tassel" d="M6 4.8v2M7 4.8V7M8 4.8v2" />
    </>
  );
}

function TanabataLedge() {
  return (
    <span className="sky-art sky-trim tanabata">
      <span className="tanabata-string" />
      {[7, 21, 35, 50, 64, 78, 92].map((at, index) => (
        <Piece key={at} at={at} width={14}>
          {index % 2 ? (
            <PaperLantern />
          ) : (
            <g
              transform={`translate(7 .8) rotate(${index % 4 ? 9 : -8}) scale(.62 .5)`}
            >
              <WishStrip tone={index % 3} />
            </g>
          )}
        </Piece>
      ))}
    </span>
  );
}

function TanabataAvatar() {
  return (
    <Frame event="tanabata">
      <path className="tanabata-pole" d="M3 36V0" />
      <path className="tanabata-joint" d="M1 10.5h4M1 23.5h4" />
      <path className="tanabata-twig" d="M3 10Q9 2 30 3" />
      <g transform="translate(11 4.5) scale(.72)">
        <BambooLeaves />
      </g>
      <g transform="translate(4 24) rotate(28) scale(.62)">
        <BambooLeaves />
      </g>
      <g transform="translate(31 5.5) rotate(-5) scale(.86)">
        <WishStrip tone={0} />
      </g>
    </Frame>
  );
}

function TanabataToast() {
  return (
    <span className="sky-art sky-trim tanabata">
      <svg
        aria-hidden="true"
        className="sky-piece sky-toast-mark"
        viewBox="0 0 52 7"
      >
        <path className="tanabata-thread" d="M0 1Q24 4 52 .5" />
        <g className="tanabata-streamers">
          <path
            className="tanabata-paper-0"
            d="M34 2.2Q24-.6 13 2.4L15 3.3Q25 .9 34 3.5Z"
          />
          <path
            className="tanabata-paper-2"
            d="M34 3.5Q23 2.5 9 5L11.5 5.8Q24 3.7 34 4.8Z"
          />
        </g>
        <circle className="tanabata-paper-1" cx="36" cy="3.5" r="2.7" />
        <path
          className="tanabata-crease"
          d="M33.8 2.5 38 4.6M34 4.9 37.8 2M36 1v5"
        />
      </svg>
    </span>
  );
}

/** One paper wish slips its thread, rides the wind and becomes a star. */
function WishOnWind() {
  return (
    <Stage event="tanabata" seconds={7.4}>
      <path
        className="tanabata-wind"
        pathLength="1"
        d="M-116 19C-70 8-30 28 14 18S62 5 78 15 98 27 104 13"
      />
      <path
        className="tanabata-wind tanabata-wind-low"
        pathLength="1"
        d="M-84 28C-40 20-8 31 34 26S84 20 132 27 190 21 232 25"
      />
      <path className="tanabata-pole" d="M-4 34Q-4 18 0 0" />
      <path className="tanabata-joint" d="m-6 24 4 .2M-5.3 12l4 .4" />
      <g className="tanabata-bough">
        <path className="tanabata-twig" d="M-3 12Q12 1 45 6" />
        {[
          [9, 5.5, -34],
          [21, 4, 3],
          [34, 4.7, -38],
          [45, 6, 0],
        ].map(([x, y, angle]) => (
          <g key={x} transform={`translate(${x} ${y}) rotate(${angle})`}>
            <BambooLeaves />
          </g>
        ))}
        {[14, 27].map((x, index) => (
          <g key={x} transform={`translate(${x} ${8.3 - index})`}>
            <g
              className="tanabata-flutter"
              style={vars({ "--sky-delay": `${index * -0.4}s` })}
            >
              <WishStrip tone={index + 1} />
            </g>
          </g>
        ))}
      </g>
      <g className="tanabata-wish">
        <g className="tanabata-turn">
          <WishStrip tone={0} />
        </g>
      </g>
      <g transform="translate(104 11)">
        <circle className="tanabata-ripple" r="9" />
        <g className="tanabata-star">
          <Glint />
        </g>
      </g>
    </Stage>
  );
}

const magpies = [18, 32, 46, 60, 74, 88, 102].map((x, index) => ({
  x,
  y: 18.5 + ((x - 60) / 42) ** 2 * 7,
  facing: index < 4 ? 1 : -1,
  delay: Math.abs(index - 3) * 0.13,
}));

function Magpie() {
  return (
    <>
      <g className="tanabata-magpie">
        <path d="M8.6-.4Q6.8-3 4-2 1-2.2-3-.4L-12 1.8-11.2 3-3 2Q3 3.8 6 1.2Z" />
        <path d="m8.2-.9 2.9.9-2.9.5Z" />
      </g>
      <path
        className="tanabata-down"
        d="M5.2 1.2Q1.5 3.2-2.5 1.8 1 .3 5.2 1.2Z"
      />
      <g className="tanabata-perch">
        <g className="tanabata-wing">
          <path className="tanabata-magpie" d="M3-1Q1-8-6.5-9.5-5.5-4-3 0Z" />
          <path
            className="tanabata-down"
            d="M1.9-2.2Q.4-5.6-2.6-6.9-2.4-3.5-.9-1Z"
          />
        </g>
      </g>
    </>
  );
}

/** Magpies join wings across the star river so two lights can meet. */
function MagpieBridge() {
  return (
    <Stage event="tanabata" seconds={7.8}>
      <g className="tanabata-current">
        <path d="M-140 28.4q15-4 30 0t30 0 30 0 30 0 30 0 30 0 30 0 30 0 30 0 30 0 30 0 30 0 30 0" />
        <path d="M-140 30.2q15-3 30 0t30 0 30 0 30 0 30 0 30 0 30 0 30 0 30 0 30 0 30 0 30 0 30 0" />
      </g>
      {magpies.map(({ x, y, facing, delay }) => (
        <g
          key={x}
          transform={`translate(${x} ${y}) scale(${facing * 0.86} .86)`}
        >
          <g
            className="tanabata-gather"
            style={vars({ "--sky-delay": `${delay}s` })}
          >
            <Magpie />
          </g>
        </g>
      ))}
      {[1, -1].map((side) => (
        <g key={side} transform={`translate(60 0) scale(${side} 1)`}>
          <g className="tanabata-cross">
            <g className={side > 0 ? "tanabata-star-a" : "tanabata-star-b"}>
              <circle className="tanabata-aura" r="4.5" />
              <Glint />
            </g>
          </g>
        </g>
      ))}
      <g transform="translate(60 9)">
        <circle className="tanabata-meet" r="8" />
        <circle className="tanabata-meet tanabata-meet-late" r="13" />
      </g>
    </Stage>
  );
}

/* Perseids: a dark horizon, turning stars and brief fire. */

function Meteor({ length = 40 }: { length?: number }) {
  return (
    <>
      <path className="perseids-tail" d={`M0-1.3 ${-length} 0 0 1.3Z`} />
      <path className="perseids-core" d={`M0-.7 ${-length * 0.45} 0 0 .7Z`} />
      <circle className="perseids-head" r="1.4" />
    </>
  );
}

const showers = [
  { left: 78, top: 9, time: 23, delay: -4 },
  { left: 46, top: 21, time: 31, delay: -19 },
  { left: 92, top: 38, time: 37, delay: -29 },
  { left: 62, top: 58, time: 43, delay: -12 },
];

function PerseidsAtmosphere({ intensity }: SeasonalArtProps) {
  return (
    <span className="sky-art sky-atmosphere perseids">
      <span className="perseids-stars" />
      <span className="perseids-stars perseids-stars-near" />
      <svg aria-hidden="true" className="perseids-figure" viewBox="0 0 120 90">
        <path d="M8 74 31 52 55 47 73 22 104 11M55 47 82 63 111 60M31 52 24 26" />
        <g className="perseids-star">
          {[
            [8, 74],
            [31, 52],
            [55, 47],
            [73, 22],
            [104, 11],
            [82, 63],
            [111, 60],
            [24, 26],
          ].map(([x, y]) => (
            <circle key={x} cx={x} cy={y} r=".8" />
          ))}
        </g>
      </svg>
      {showers
        .slice(0, Math.ceil(intensity * showers.length))
        .map(({ left, top, time, delay }) => (
          <span
            key={left}
            className="perseids-streak"
            style={{
              left: `${left}%`,
              top: `${top}%`,
              ...vars({ "--sky-time": `${time}s`, "--sky-delay": `${delay}s` }),
            }}
          />
        ))}
    </span>
  );
}

function Pine({ x, height }: { x: number; height: number }) {
  const top = 7 - height;
  return (
    <path
      d={`M${x} ${top}l1.5 ${height * 0.42}h-.7l1.5 ${height * 0.4}h-1.7V7h-1.2V${top + height * 0.82}h-1.7l1.5 ${-height * 0.4}h-.7Z`}
    />
  );
}

function PerseidsComposer() {
  return (
    <span className="sky-art sky-trim perseids">
      <svg
        aria-hidden="true"
        className="perseids-ridge"
        viewBox="0 0 200 7"
        preserveAspectRatio="none"
      >
        <path d="M0 6.2 14 4.8 27 5.7 45 3.7 58 5.3 76 4.7 95 6 118 4.2 131 5.4 152 3.5 169 5.5 184 4.6 200 6.1V7H0Z" />
      </svg>
      {[5, 13, 31, 52, 69, 84, 95].map((at, index) => (
        <Piece key={at} at={at} width={22}>
          <g className="perseids-pines">
            <Pine x={4} height={4.6} />
            <Pine x={8.5} height={6.6} />
            {index % 2 === 0 && <Pine x={13.5} height={5.4} />}
            {index % 3 === 0 && <Pine x={18} height={4} />}
          </g>
        </Piece>
      ))}
    </span>
  );
}

const chart = [
  [3, 5],
  [15, 2],
  [27, 4],
  [41, 1.5],
  [52, 5.3],
] as const;

function PerseidsLedge() {
  return (
    <span className="sky-art sky-trim perseids">
      {[17, 50, 83].map((at, index) => (
        <Piece key={at} at={at} width={56}>
          <path className="perseids-link" d="M3 5 15 2 27 4 41 1.5 52 5.3" />
          {chart.map(([x, y], star) =>
            star === index + 1 ? (
              <g
                key={x}
                className="perseids-ember"
                transform={`translate(${x} ${y}) scale(.55)`}
              >
                <Glint />
              </g>
            ) : (
              <circle key={x} className="perseids-star" cx={x} cy={y} r="1" />
            ),
          )}
        </Piece>
      ))}
    </span>
  );
}

function PerseidsAvatar() {
  return (
    <Frame event="perseids">
      <path
        className="perseids-trails"
        d="M1.5 17A16 16 0 0 1 10 3.5M14 2A16.5 16.5 0 0 1 24 2.3M34.5 21A17 17 0 0 1 28 32M23 34.3A17 17 0 0 1 13 34.2M4 23A15 15 0 0 0 8 29.5"
      />
      <g transform="translate(29 7) rotate(-43)">
        <g transform="scale(-1 1)">
          <path className="perseids-tail" d="M0-1.6-9 0 0 1.6Z" />
        </g>
        <g className="perseids-ember" transform="scale(1.15)">
          <Glint />
        </g>
      </g>
      <circle className="perseids-star" cx="4.5" cy="31.5" r="1.2" />
    </Frame>
  );
}

function PerseidsToast() {
  return (
    <span className="sky-art sky-trim perseids">
      <svg
        aria-hidden="true"
        className="sky-piece sky-toast-mark"
        viewBox="0 0 74 7"
      >
        <path className="perseids-link" d="M50 5 60 2 70 4.5" />
        <circle className="perseids-star" cx="60" cy="2" r="1" />
        <circle className="perseids-star" cx="70" cy="4.5" r="1" />
        <g transform="translate(50 5) rotate(5)">
          <g className="perseids-arrive">
            <Meteor />
          </g>
        </g>
      </svg>
    </span>
  );
}

const goose = [
  { x: 103, y: 11, size: 0.45 },
  { x: 96, y: 8, size: 0.7 },
  { x: 82, y: 14, size: 0.5 },
  { x: 68, y: 18, size: 0.85 },
  { x: 45, y: 22, size: 0.6 },
  { x: 27, y: 20, size: 0.5 },
];
const gooseWing = [
  { x: 71, y: 8, size: 0.5 },
  { x: 60, y: 3, size: 0.6 },
  { x: 50, y: 12, size: 0.55 },
  { x: 32, y: 7, size: 0.75 },
];

function ConstellationStar({ x, y, size }: (typeof goose)[number]) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <g
        className="perseids-settle"
        style={vars({ "--sky-x": `${66 - x}px`, "--sky-y": `${14 - y}px` })}
      >
        <g className="perseids-star" transform={`scale(${size})`}>
          <Glint />
          <circle r="1.7" />
        </g>
      </g>
    </g>
  );
}

/** A meteor shatters; its sparks settle as a goose that takes one wingbeat. */
function GooseConstellation() {
  return (
    <Stage event="perseids" seconds={7.4}>
      <g transform="translate(66 14) rotate(9)">
        <g className="perseids-plunge">
          <Meteor length={78} />
        </g>
      </g>
      <g transform="translate(66 14)">
        <path
          className="perseids-burst"
          d="M0-11V-6M8-8 5-5M12 0H7M8 8 5 5M0 11V7M-8 8l3-3M-12 0h5M-8-8l3 3"
        />
      </g>
      <g className="perseids-goose">
        <path
          className="perseids-link perseids-draw"
          pathLength="1"
          d="M103 11 96 8 82 14 68 18 45 22 27 20"
        />
        {goose.map((star) => (
          <ConstellationStar key={star.x} {...star} />
        ))}
        <g className="perseids-wingbeat">
          <path
            className="perseids-link perseids-draw"
            pathLength="1"
            d="M60 3 71 8 68 18 50 12 32 7 45 22"
          />
          {gooseWing.map((star) => (
            <ConstellationStar key={star.x} {...star} />
          ))}
        </g>
      </g>
    </Stage>
  );
}

/** A fox keeps watch while its telescope swings after the falling light. */
function FoxObservatory() {
  return (
    <Stage event="perseids" seconds={7.6}>
      {[
        { x: 22, y: 9, delay: 1.3, scale: 0.8 },
        { x: 96, y: 11, delay: 3.1, scale: 1 },
        { x: 176, y: 8, delay: 3.5, scale: 0.6 },
        { x: -52, y: 10, delay: 3.8, scale: 0.7 },
      ].map(({ x, y, delay, scale }) => (
        <g
          key={x}
          transform={`translate(${x} ${y}) rotate(12) scale(${scale})`}
        >
          <g
            className="perseids-pass"
            style={vars({ "--sky-delay": `${delay}s` })}
          >
            <Meteor length={46} />
          </g>
        </g>
      ))}
      <g className="perseids-camp">
        <path
          className="perseids-hill"
          d="M-6 34Q12 28.5 40 29T82 28.5 126 34Z"
        />
        <g transform="translate(34 30)">
          <g className="perseids-brush">
            <path
              className="perseids-fur"
              d="M0-1Q-12 2-15-5-16-11-11-12.5-11.5-6-5-5.5Z"
            />
            <path
              className="perseids-cream"
              d="M-14.9-6Q-15.5-11-11-12.5-11.2-9.5-12-7.5Z"
            />
          </g>
          <path
            className="perseids-fur"
            d="M-4 0Q-5.5-7 0-11.5L5-13 7.5-8Q6.5-4 7.5 0Z"
          />
          <path
            className="perseids-cream"
            d="M5.2-11.5Q8-8 6.3-3.5 3.8-6.5 5.2-11.5Z"
          />
          <path className="perseids-paw" d="M4-4.5V0M7 0H3" />
          <g transform="translate(4 -12)">
            <g className="perseids-gaze">
              <path
                className="perseids-fur"
                d="M-4 1.5Q-5-3-3-5L-3.3-9.5.2-6.6 2.2-6.5 4.5-9 5-4.5 10.5-1 5.5 1.5Q1 3.5-4 1.5Z"
              />
              <path
                className="perseids-cream"
                d="M10.5-1 5.5 1.5Q2.5 2.5 0 2.3 3-.6 5.8-1.5Z"
              />
              <circle className="perseids-eye" cx="4.3" cy="-2.9" r=".75" />
              <circle className="perseids-eye" cx="10.1" cy="-.9" r=".7" />
            </g>
          </g>
        </g>
        <g transform="translate(70 17)">
          <path className="perseids-tripod" d="M0 0-6 12.5M0 0l6 12.5M0 0v11" />
          <g className="perseids-track">
            <path
              className="perseids-tube"
              d="M-11-1.3h4v-.9h11v-.9h9.5v6.2H4v-.9H-7v-.9h-4Z"
            />
            <path className="perseids-band" d="M4-3v6M10.5-3v6" />
            <g transform="translate(14 0)">
              <g className="perseids-lens">
                <Glint />
              </g>
            </g>
          </g>
          <circle className="perseids-band" r="1.3" />
        </g>
      </g>
    </Stage>
  );
}

const solstice: SeasonalVisuals = {
  Atmosphere: SolsticeAtmosphere,
  ornaments: {
    composer: SolsticeComposer,
    ledge: SolsticeLedge,
    avatar: SolsticeAvatar,
    toast: SolsticeToast,
  },
  scenes: [
    { id: "solstice-sun-gate", durationMs: 7200, Art: SunGate },
    { id: "solstice-bee-visit", durationMs: 7600, Art: BeeVisit },
  ],
};

const tanabata: SeasonalVisuals = {
  Atmosphere: TanabataAtmosphere,
  ornaments: {
    composer: TanabataComposer,
    ledge: TanabataLedge,
    avatar: TanabataAvatar,
    toast: TanabataToast,
  },
  scenes: [
    { id: "tanabata-wish-on-wind", durationMs: 7400, Art: WishOnWind },
    { id: "tanabata-magpie-bridge", durationMs: 7800, Art: MagpieBridge },
  ],
};

const perseids: SeasonalVisuals = {
  Atmosphere: PerseidsAtmosphere,
  ornaments: {
    composer: PerseidsComposer,
    ledge: PerseidsLedge,
    avatar: PerseidsAvatar,
    toast: PerseidsToast,
  },
  scenes: [
    { id: "perseids-goose", durationMs: 7400, Art: GooseConstellation },
    { id: "perseids-observatory", durationMs: 7600, Art: FoxObservatory },
  ],
};

type SkyEventId = Extract<
  SeasonalEventId,
  "summer-solstice" | "tanabata" | "perseids"
>;

/** Each event looks the same whether the calendar or the user selected it. */
export const sky: Readonly<Record<SkyEventId, SeasonalVisualTheme>> = {
  "summer-solstice": () => solstice,
  tanabata: () => tanabata,
  perseids: () => perseids,
};
