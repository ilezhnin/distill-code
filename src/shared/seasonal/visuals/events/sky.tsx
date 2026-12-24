import {
  type ComponentType,
  type CSSProperties,
  type ReactNode,
  useId,
} from "react";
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

/** Fixed-size art in a trim. Its base sits on the surface edge at y=8 and the
 * last unit covers the one-pixel overlap. */
function Piece({ width, children }: { width: number; children: ReactNode }) {
  return (
    <svg
      aria-hidden="true"
      className="sky-piece"
      width={width}
      viewBox={`0 0 ${width} 9`}
      preserveAspectRatio="xMidYMax meet"
    >
      {children}
    </svg>
  );
}

const trimRepeats = Array.from({ length: 8 }, (_, index) => index);

/** Repeats whole motifs from edge to edge. Those that do not fit wrap into
 * hidden rows, so no width cuts or stretches one. */
function Trim({
  event,
  motifs,
}: {
  event: string;
  motifs: readonly ComponentType[];
}) {
  return (
    <span className={`sky-art sky-trim ${event}`}>
      {trimRepeats.flatMap((repeat) =>
        motifs.map((Motif) => <Motif key={`${Motif.name}-${repeat}`} />),
      )}
    </span>
  );
}

/** Scene lengths in milliseconds, shared by the runtime timer and the CSS clock. */
const duration = {
  sunGate: 11_400,
  beeVisit: 12_000,
  wishOnWind: 11_600,
  magpieBridge: 12_400,
  goose: 12_000,
  observatory: 12_000,
};

/** Units 0–120 are always visible; wider composers reveal up to -120–240. */
function Stage({
  event,
  duration,
  children,
}: {
  event: string;
  duration: number;
  children: ReactNode;
}) {
  return (
    <span
      className={`sky-art sky-scene ${event}`}
      style={vars({ "--sky-duration": `${duration}ms` })}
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

function Emblem({ event, children }: { event: string; children: ReactNode }) {
  return (
    <span className={`sky-art sky-emblem ${event}`}>
      <svg aria-hidden="true" viewBox="0 0 28 28">
        {children}
      </svg>
    </span>
  );
}

function Glint() {
  return <path d="M0-4Q.5-.5 4 0 .5.5 0 4-.5.5-4 0-.5-.5 0-4Z" />;
}

/* Summer solstice: a flowering meadow under the longest light. */

const petals = [0, 60, 120, 180, 240, 300];

/** Six joined petals with one outline, so the flower survives at 7px. */
function Daisy() {
  return (
    <>
      {["solstice-petal-edge", "solstice-petal"].map((layer, inner) => (
        <g key={layer} className={layer}>
          {petals.map((angle) => (
            <circle
              key={angle}
              cy="-2.4"
              r={inner ? 1.35 : 1.9}
              transform={`rotate(${angle})`}
            />
          ))}
        </g>
      ))}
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

/** Leaves that point left are mirrored, so both sides of a sprig curl up. */
function leafTransform(x: number, y: number, angle: number) {
  const mirror = Math.abs(angle) > 90 ? " scale(1 -1)" : "";
  return `translate(${x} ${y}) rotate(${angle})${mirror}`;
}

const solsticeLeaf = "M0 0Q3.2-3 8-.8 3.8 2.4 0 0Z";

function SolsticeLeaves({
  leaves,
}: {
  leaves: readonly (readonly [x: number, y: number, angle: number])[];
}) {
  return (
    <g className="solstice-leaf">
      {leaves.map(([x, y, angle]) => (
        <path key={x} d={solsticeLeaf} transform={leafTransform(x, y, angle)} />
      ))}
    </g>
  );
}

function DaisyTuft() {
  return (
    <Piece width={42}>
      <path
        className="solstice-leaf"
        d="M1 9Q10 6.4 21 6.6T41 9ZM8 8.4Q8.6 4.6 5.4 2.2 10.6 4 10.4 8.4ZM12.4 8.2Q12 4.6 14 2.6 14.8 5 14.8 8.2ZM27.4 8.2Q27.2 5 29.4 1.6 30.6 5 29.8 8.2ZM31.6 8.4Q32 5 36.2 3.4 33.8 5.6 34 8.4Z"
      />
      <g transform="translate(21 4.6) scale(.92)">
        <Daisy />
      </g>
    </Piece>
  );
}

function BudTuft() {
  return (
    <Piece width={30}>
      <path
        className="solstice-leaf"
        d="M1 9Q8 6.8 15 7T29 9ZM6 8.4Q6.6 5 3.6 3 8.6 4.4 8.4 8.4ZM12 8Q11.6 4 14.4 1.2 15 4.6 14.4 8ZM20.6 8.2Q21 5 24.8 3.4 22.6 5.6 23 8.2Z"
      />
      <circle className="solstice-gold" cx="18.6" cy="4.4" r="1.7" />
      <circle className="solstice-gold" cx="9.6" cy="3" r="1.4" />
    </Piece>
  );
}

function DaisySpray() {
  return (
    <Piece width={66}>
      <path className="solstice-vine" d="M3 8.5Q18 6.4 33 7.8T63 8.5" />
      <SolsticeLeaves
        leaves={[
          [12, 8, -164],
          [19, 7.4, -146],
          [27, 7.2, -160],
          [39, 7.8, -20],
          [47, 8.2, -34],
          [54, 8.4, -16],
        ]}
      />
      <g transform="translate(33 4.6) scale(.92)">
        <Daisy />
      </g>
    </Piece>
  );
}

function BudSpray() {
  return (
    <Piece width={44}>
      <path className="solstice-vine" d="M3 8.5Q13 6.8 22 7.8T41 8.5" />
      <SolsticeLeaves
        leaves={[
          [11, 8, -166],
          [18, 7.4, -138],
          [26, 7.6, -42],
          [33, 8.2, -14],
        ]}
      />
      <circle className="solstice-gold" cx="22" cy="4.6" r="2.3" />
    </Piece>
  );
}

function SolsticeComposer() {
  return (
    <Trim event="solstice solstice-ground" motifs={[DaisyTuft, BudTuft]} />
  );
}

function SolsticeRim() {
  return <Trim event="solstice" motifs={[DaisySpray, BudSpray]} />;
}

function SolsticeAvatar() {
  return (
    <Frame event="solstice">
      <path
        className="solstice-vine"
        d="M4.4 24V14.5Q4.4 4.4 14.5 4.4H21M31.6 13V21.5Q31.6 31.6 21.5 31.6H14"
      />
      <g transform="scale(.7)">
        <SolsticeLeaves
          leaves={[
            [6.2, 33, -118],
            [6.4, 26, -60],
            [7, 18, -112],
            [15, 6.6, 28],
            [45.2, 19, 62],
            [45, 26, 120],
            [44.6, 34, 68],
            [36, 45, -152],
          ]}
        />
      </g>
      <g transform="translate(28.5 7.5) scale(.78)">
        <Daisy />
      </g>
      <g transform="translate(7.6 28.4) scale(.7)">
        <Daisy />
      </g>
    </Frame>
  );
}

function SolsticeEmblem() {
  return (
    <Emblem event="solstice">
      <g transform="translate(14 14)">
        <g className="solstice-sun-petals">
          {[0, 45, 90, 135, 180, 225, 270, 315].map((angle) => (
            <path
              key={angle}
              d="M-2.6-5.4Q-3-9 0-11.6 3-9 2.6-5.4Z"
              transform={`rotate(${angle})`}
            />
          ))}
        </g>
        <circle className="solstice-sun-disc" r="5.6" />
        <path className="solstice-sun-shine" d="M-3.2-1.2Q-2.6-3 -.6-3.5" />
      </g>
    </Emblem>
  );
}

const openingFlowers = [
  { x: 27, height: 9 },
  { x: 95, height: 8 },
  { x: 9, height: 12 },
  { x: 111, height: 13 },
  { x: -22, height: 9 },
  { x: 144, height: 10 },
  { x: -62, height: 13 },
  { x: 182, height: 12 },
  { x: -98, height: 9 },
  { x: 218, height: 9 },
];

/** The solstice sun climbs through a stone gate, wakes the meadow outward and
 * comes to rest on the lintel. */
function SunGate() {
  const light = useId();
  const ceiling = useId();
  return (
    <Stage event="solstice" duration={duration.sunGate}>
      <svg aria-hidden="true" x="-120" y="0" width="360" height="31.5">
        <g transform="translate(120 0)">
          <radialGradient
            id={light}
            gradientUnits="userSpaceOnUse"
            cx="60"
            cy="24"
            r="150"
          >
            <stop className="solstice-light" offset=".05" />
            <stop className="solstice-light" offset="1" stopOpacity="0" />
          </radialGradient>
          {/* The beams melt away before they reach the top of the scene. */}
          <linearGradient id={`${ceiling}-fade`} x1="0" y1="0" x2="0" y2="1">
            <stop offset=".06" stopColor="#fff" stopOpacity="0" />
            <stop offset=".5" stopColor="#fff" />
          </linearGradient>
          <mask
            id={ceiling}
            maskUnits="userSpaceOnUse"
            x="-120"
            y="0"
            width="360"
            height="32"
          >
            <rect
              fill={`url(#${ceiling}-fade)`}
              x="-120"
              y="0"
              width="360"
              height="32"
            />
          </mask>
          <g mask={`url(#${ceiling})`}>
            <path
              className="solstice-beam"
              fill={`url(#${light})`}
              d="M60 24-100 5v7ZM60 24-100 19v7ZM60 24 220 5v7ZM60 24 220 19v7ZM60 24 0 0h20ZM60 24 120 0h-20ZM60 24 49 0h22Z"
            />
          </g>
          <g transform="translate(60 0)">
            <g className="solstice-sun">
              <circle className="solstice-halo" r="6.8" />
              <circle className="solstice-gold" r="5" />
            </g>
          </g>
        </g>
      </svg>
      <ellipse className="solstice-pool" cx="60" cy="32" rx="150" ry="2" />
      <g className="solstice-stones">
        <path d="M43.5 32 44.6 18l6.2-.6 1 14.6ZM68.3 32l1-14.7 6.4 1L76.6 32ZM39.6 18.6l1-4.2 19.5-1 18.7.8 1.7 4-20.4.8Z" />
        <path d="m12.5 32 1.4-10.7 4.2-2 3.4 2.6L22 32ZM99.5 32l.6-9.5 5-2.3 3 3.2.6 8.6Z" />
        <path
          className="solstice-chisel"
          d="m46.8 21 .2 4.6m26-2.6-.4 5M47 16l8-.6m8 .2 9 .5M16 23l-.4 4m87.7-1 .2 3"
        />
      </g>
      <g className="sky-present">
        {openingFlowers.map(({ x, height }, index) => (
          <g key={x} transform={`translate(${x} 33)`}>
            <g
              className="solstice-grow"
              style={vars({
                "--sky-delay": `${3 + Math.floor(index / 2) * 0.42}s`,
              })}
            >
              <path
                className="solstice-blade"
                d={`M0 0Q-1.5${-height / 2} 0${-height}M0-1Q3-3 4-6`}
              />
              <g transform={`translate(0 ${-height}) scale(.86)`}>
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
  { angle: -105, dx: 46, dy: -5 },
  { angle: -65, dx: 66, dy: -3 },
  { angle: -22, dx: 88, dy: -6 },
  { angle: 20, dx: 74, dy: 2 },
  { angle: 62, dx: 104, dy: -2 },
  { angle: 103, dx: 57, dy: 5 },
];

/** A bumblebee bows a daisy, leaves dusted, and its wake frees the seeds. */
function BeeVisit() {
  return (
    <Stage event="solstice" duration={duration.beeVisit}>
      <g className="sky-present" transform="translate(18 34)">
        <path className="solstice-blade" d="M0 0Q-2-7 1-13M0-2q-5-2-6-7" />
        <g transform="translate(1 -13) scale(.8)">
          <Daisy />
        </g>
      </g>
      <g transform="translate(54 34)">
        <g className="solstice-bow">
          <path className="solstice-blade" d="M0 0Q2-7 0-14M.7-4q5-1 7-6" />
          <g transform="translate(0 -14) scale(1.2 .85)">
            <Daisy />
          </g>
        </g>
      </g>
      <g transform="translate(100 34)">
        <g className="sky-present solstice-puff">
          <path className="solstice-blade" d="M0 0Q-2-8 0-16" />
          <circle className="solstice-seed" cy="-16" r="1.5" />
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
                transform={`translate(0 -16) rotate(${angle})`}
                d="M0-1.5V-6M0-4-2.4-6.4M0-4 2.4-6.4M0-4-1.2-7M0-4 1.2-7"
              />
            </g>
          ))}
        </g>
      </g>
      <path
        className="solstice-hum"
        pathLength="1"
        d="M-118 18C-90 26-72 10-44 14-18 20-8 20 8 15 26 9 40 12 50 14"
      />
      <g className="solstice-bee">
        <g className="solstice-bob">
          <g className="solstice-tilt">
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

/** Paper only, without lettering. */
function WishStrip({ tone }: { tone: number }) {
  return (
    <g className={`tanabata-paper-${tone}`}>
      <path className="tanabata-thread" d="M0-3V0" />
      <path d="M-2.4 0h4.8v11.5l-2.4-1.4-2.4 1.4Z" />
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

/** Leaves are 10 units long; keep every tip inside its piece, which clips. */
function TrimLeaves({
  leaves,
}: {
  leaves: readonly (readonly [
    x: number,
    y: number,
    angle: number,
    size?: number,
  ])[];
}) {
  return (
    <g className="tanabata-leaf">
      {leaves.map(([x, y, angle, size = 1]) => (
        <path
          key={`${x}/${angle}`}
          d="M0 0Q4-3 10 .3 4.2 2.4 0 0Z"
          transform={`${leafTransform(x, y, angle)} scale(${size})`}
        />
      ))}
    </g>
  );
}

/** A wish short enough to hang clear of the surface below a low twig. */
function TrimWish({ x, y, tone }: { x: number; y: number; tone: number }) {
  return (
    <path
      className={`tanabata-paper-${tone}`}
      d={`M${x - 2.4} ${y}h4.8v5.6l-2.4-1.3-2.4 1.3Z`}
    />
  );
}

/** Two bent canes share a twig that holds three wishes over the edge. */
function WishArch() {
  return (
    <Piece width={58}>
      <path className="tanabata-cane" d="M4 9C8 3 17 1.5 29 1.7S50 3 54 9" />
      <TrimLeaves
        leaves={[
          [11.4, 3.8, -176],
          [46.6, 3.8, -4],
        ]}
      />
      <TrimWish x={19} y={2.2} tone={0} />
      <TrimWish x={29} y={2} tone={1} />
      <TrimWish x={39} y={2.2} tone={2} />
    </Piece>
  );
}

function BambooSprig() {
  return (
    <Piece width={36}>
      <TrimLeaves
        leaves={[
          [17, 8.8, -166],
          [17.4, 8.6, -138],
          [18, 8.8, -96, 0.78],
          [18.6, 8.6, -44],
          [19, 8.8, -14],
        ]}
      />
    </Piece>
  );
}

/** A bamboo shoot bends under a single wish. */
function WishShoot({ tone }: { tone: number }) {
  return (
    <Piece width={42}>
      <TrimLeaves
        leaves={[
          [13, 8.8, -164],
          [13.4, 8.6, -128],
          [14.6, 8.8, -30],
        ]}
      />
      <path className="tanabata-cane" d="M27 9Q26.6 1.6 34 1.8" />
      <TrimWish x={34} y={2} tone={tone} />
    </Piece>
  );
}

function CoralShoot() {
  return <WishShoot tone={0} />;
}

function IndigoShoot() {
  return <WishShoot tone={2} />;
}

function TanabataComposer() {
  return (
    <Trim event="tanabata" motifs={[CoralShoot, BambooSprig, IndigoShoot]} />
  );
}

function TanabataRim() {
  return <Trim event="tanabata" motifs={[WishArch, BambooSprig]} />;
}

function TanabataAvatar() {
  return (
    <Frame event="tanabata">
      <path className="tanabata-cane" d="M5 25V14.5Q5 5 14.5 5H27.5" />
      <g transform="scale(.72)">
        <TrimLeaves
          leaves={[
            [21, 7.6, 28],
            [7, 24, 62],
            [7, 34, 100],
            [7, 34, 40],
          ]}
        />
      </g>
      <path
        className="tanabata-paper-0"
        d="M26.4 6h4.4v9.6l-2.2-1.5-2.2 1.5Z"
      />
    </Frame>
  );
}

function TanabataEmblem() {
  return (
    <Emblem event="tanabata">
      <path className="tanabata-bough-line" d="M3.4 6.8Q14 2.4 24.6 6.8" />
      <g className="tanabata-streamers">
        <path
          className="tanabata-paper-2"
          d="M4.4 7.6h4.2v11.2l-2.1-1.7-2.1 1.7Z"
        />
        <path
          className="tanabata-paper-1"
          d="M19.4 7.6h4.2v11.2l-2.1-1.7-2.1 1.7Z"
        />
        <path
          className="tanabata-paper-0"
          d="M9.6 6.4h8.8v18.4L14 21.6l-4.4 3.2Z"
        />
        <g className="tanabata-wish-star" transform="translate(14 13)">
          <Glint />
        </g>
      </g>
      <g className="tanabata-leaf">
        <path d="M12.6 4.6Q9 .8 3.4 3 7.4 6.6 12.6 4.6Z" />
        <path d="M15.4 4.6Q19 .8 24.6 3 20.6 6.6 15.4 4.6Z" />
      </g>
    </Emblem>
  );
}

/** One paper wish slips its thread, rides the wind and becomes a star. */
function WishOnWind() {
  return (
    <Stage event="tanabata" duration={duration.wishOnWind}>
      <path
        className="tanabata-wind"
        pathLength="1"
        d="M-116 19C-70 10-30 28 14 20S62 9 78 17 98 27 102 15"
      />
      <path
        className="tanabata-wind tanabata-wind-low"
        pathLength="1"
        d="M-84 28C-40 20-8 31 34 26S84 20 132 27 190 21 232 25"
      />
      <path className="tanabata-pole" d="M9 34Q8.4 18 12.4 4.4" />
      <path className="tanabata-joint" d="m7.4 25 3.2.1M8.2 14.6l3.2.5" />
      <g className="tanabata-bough">
        <path className="tanabata-twig" d="M10.4 13Q26 6.4 53 10.4" />
        {[
          [22, 9.6, -2],
          [35, 8.8, 12],
          [53, 10.4, 16],
        ].map(([x, y, angle]) => (
          <g key={x} transform={`translate(${x} ${y}) rotate(${angle})`}>
            <BambooLeaves />
          </g>
        ))}
        {[18, 31].map((x, index) => (
          <g key={x} transform={`translate(${x} ${13.4 - index})`}>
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
        <g className="tanabata-lift">
          <g className="tanabata-turn">
            <WishStrip tone={0} />
          </g>
        </g>
      </g>
      <g transform="translate(100 14)">
        <circle className="tanabata-ripple" r="9" />
        <g className="tanabata-star">
          <Glint />
        </g>
      </g>
    </Stage>
  );
}

/** The middle bird lands first and leaves last, each on its own wingbeat. */
const magpies = [16, 30.7, 45.3, 60, 74.7, 89.3, 104].map((x, index) => {
  const outward = Math.abs(index - 3);
  return {
    x,
    y: 21.8 + ((x - 60) / 44) ** 2 * 4.6,
    facing: index < 4 ? 1 : -1,
    arrive: outward * 0.2,
    leave: (3 - outward) * 0.2,
    flap: 0.22 + ((index * 3) % 7) * 0.021,
  };
});

function Magpie() {
  return (
    <>
      <path
        className="tanabata-magpie"
        d="M6 .2Q4.4 3.4 0 3.4-3.4 3.2-5 1.6L-9.4 2.6-9-.2-4-1.4Q0-3.4 4.4-3Z"
      />
      <path
        className="tanabata-down"
        d="M6 .1Q4.4 3.2.4 3.2-2.6 3-3.6 1.6 1.4 1.6 3.4-2Z"
      />
      <circle className="tanabata-magpie" cx="6" cy="-3.8" r="2.5" />
      <path className="tanabata-beak" d="m8.2-4.9 3 1.3-3 .9Z" />
      <circle className="tanabata-down" cx="6.8" cy="-4.4" r=".7" />
      <g className="tanabata-perch">
        <g className="tanabata-wing">
          <path className="tanabata-magpie" d="M3-1Q1-8-6-9-5.5-4-3 0Z" />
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
    <Stage event="tanabata" duration={duration.magpieBridge}>
      <g className="tanabata-current">
        <path d="M-140 29.4q15-3.4 30 0t30 0 30 0 30 0 30 0 30 0 30 0 30 0 30 0 30 0 30 0 30 0 30 0 30 0" />
        <path d="M-140 31.4q15-2.6 30 0t30 0 30 0 30 0 30 0 30 0 30 0 30 0 30 0 30 0 30 0 30 0 30 0 30 0" />
      </g>
      {magpies.map(({ x, y, facing, arrive, leave, flap }) => (
        <g
          key={x}
          transform={`translate(${x} ${y}) scale(${facing * 0.78} .78)`}
        >
          <g
            className="tanabata-gather"
            style={vars({ "--sky-delay": `${arrive}s` })}
          >
            <g
              className="tanabata-depart"
              style={vars({
                "--sky-delay": `${leave}s`,
                "--sky-flap": `${flap}s`,
              })}
            >
              <Magpie />
            </g>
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
      <g transform="translate(60 11.6)">
        <circle className="tanabata-meet" r="6" />
        <circle className="tanabata-meet tanabata-meet-late" r="9.6" />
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

/** Two broad tiers read as a tree at one pixel per unit. */
function Pine({ x, height }: { x: number; height: number }) {
  const top = 8.6 - height;
  const tier = height * 0.46;
  return (
    <path
      d={`M${x} ${top}l2.2 ${tier}h-1l2 ${tier}h-2.4V9h-1.6V${top + 2 * tier}h-2.4l2-${tier}h-1Z`}
    />
  );
}

function PineStand() {
  return (
    <Piece width={56}>
      <path className="perseids-ridge" d="M1 9Q12 6.2 25 6.6T38 7 55 9Z" />
      <g className="perseids-pines">
        <Pine x={14} height={6} />
        <Pine x={21} height={7.8} />
        <Pine x={28.4} height={6.6} />
        <Pine x={40} height={5.4} />
      </g>
    </Piece>
  );
}

function PinePair() {
  return (
    <Piece width={40}>
      <path className="perseids-ridge" d="M1 9Q12 6 21 6.6T39 9Z" />
      <g className="perseids-pines">
        <Pine x={16} height={6.8} />
        <Pine x={23.6} height={5.4} />
      </g>
    </Piece>
  );
}

type Point = readonly [x: number, y: number];

/** A star figure rising from a low ridge; one of its stars burns warmer. */
function RisingFigure({
  width,
  ridge,
  link,
  stars,
  glint,
}: {
  width: number;
  ridge: string;
  link: string;
  stars: readonly Point[];
  glint: Point;
}) {
  return (
    <Piece width={width}>
      <path className="perseids-ridge" d={ridge} />
      <path className="perseids-figure-link" d={link} />
      <g className="perseids-star">
        {stars.map(([x, y]) => (
          <circle key={x} cx={x} cy={y} r="1.3" />
        ))}
      </g>
      <g
        className="perseids-ember"
        transform={`translate(${glint[0]} ${glint[1]}) scale(.68)`}
      >
        <Glint />
        <circle r="2" />
      </g>
    </Piece>
  );
}

function DipperRise() {
  return (
    <RisingFigure
      width={64}
      ridge="M1 9Q16 6.4 30 7T63 9Z"
      link="M7 7.8 17 4.6 27 5.4 37 3.8 40 7.2M37 3.8 52 2 57 7.8"
      stars={[
        [7, 7.8],
        [17, 4.6],
        [27, 5.4],
        [52, 2],
        [57, 7.8],
      ]}
      glint={[37, 3.8]}
    />
  );
}

function CrownRise() {
  return (
    <RisingFigure
      width={52}
      ridge="M1 9Q14 7.4 26 6.6T51 9Z"
      link="M6 7.8 15 3.8 25.4 6.4 36 2 45 7.8"
      stars={[
        [6, 7.8],
        [25.4, 6.4],
        [36, 2],
        [45, 7.8],
      ]}
      glint={[15, 3.8]}
    />
  );
}

function SwanRise() {
  return (
    <RisingFigure
      width={58}
      ridge="M1 9Q20 6.2 34 7.2T57 9Z"
      link="M6 7.8 22 5 35 3.8 50 2M28 7.6 35 3.8 30 1.8M50 2 52 7.8"
      stars={[
        [6, 7.8],
        [22, 5],
        [30, 1.8],
        [50, 2],
        [52, 7.8],
      ]}
      glint={[35, 3.8]}
    />
  );
}

function PerseidsComposer() {
  return <Trim event="perseids" motifs={[PineStand, PinePair]} />;
}

function PerseidsRim() {
  return <Trim event="perseids" motifs={[DipperRise, CrownRise, SwanRise]} />;
}

function PerseidsAvatar() {
  return (
    <Frame event="perseids">
      <path
        className="perseids-trails"
        d="M4.2 15.6A14 14 0 0 0 9 28.7M31.8 20.4A14 14 0 0 1 25 30.1"
      />
      <path
        className="perseids-comet"
        d="M28.6 5.4Q18 1.6 7.4 7.6 18 4.4 27.6 9.4Z"
      />
      <g className="perseids-ember" transform="translate(28.4 7.6) scale(.9)">
        <Glint />
        <circle r="1.9" />
      </g>
    </Frame>
  );
}

function PerseidsEmblem() {
  return (
    <Emblem event="perseids">
      <g className="perseids-star">
        {[
          [21.6, 5.8],
          [5.8, 20.8],
        ].map(([x, y]) => (
          <g key={x} transform={`translate(${x} ${y}) scale(.75)`}>
            <Glint />
            <circle r="1.7" />
          </g>
        ))}
      </g>
      <g className="perseids-arrive">
        <path
          className="perseids-comet"
          d="M3 3Q13.6 6.6 21.4 14L14.4 21Q7 13.4 3 3Z"
        />
        <path
          className="perseids-comet-core"
          d="M7.4 7.4Q14.4 10.8 19.4 15.6L16.4 18.6Q11 14 7.4 7.4Z"
        />
        <path
          className="perseids-comet-star"
          d="M18 10.4 19.9 15.1 24.9 15.5 21 18.7 22.3 23.6 18 20.9 13.7 23.6 15 18.7 11.1 15.5 16.1 15.1Z"
        />
      </g>
    </Emblem>
  );
}

const goose = [
  { x: 104, y: 12.6, size: 0.6 },
  { x: 92, y: 16.4, size: 0.45 },
  { x: 80, y: 23.4, size: 0.55 },
  { x: 57, y: 25.8, size: 0.7 },
  { x: 39, y: 22.4, size: 0.45 },
  { x: 29, y: 17.6, size: 0.6 },
];
const gooseWing = [
  { x: 78, y: 18, size: 0.5 },
  { x: 62, y: 9, size: 0.55 },
  { x: 37, y: 6.6, size: 0.75 },
  { x: 51, y: 15.8, size: 0.45 },
];
const gooseBody =
  "M110 14.2 104.6 11.2Q101 9.8 98.4 12 91 16.4 80 16.8 62 17 46 19L29 17.6 39 22.6Q54 27 70 25.4 82 23.6 90 19 96 16.4 101.6 15.2Z";
const gooseFeathers =
  "M78 18 62 9 46 5.8 36 6.6 47 10.6 42 12.4 52 15.4 50 17.6 59 20Z";

function ConstellationStar({ x, y, size }: (typeof goose)[number]) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <g
        className="perseids-settle"
        style={vars({ "--sky-x": `${64 - x}px`, "--sky-y": `${16 - y}px` })}
      >
        <g className="perseids-star" transform={`scale(${size})`}>
          <Glint />
          <circle r="1.7" />
        </g>
      </g>
    </g>
  );
}

/** A meteor shatters; its sparks settle as a goose that flies on. */
function GooseConstellation() {
  return (
    <Stage event="perseids" duration={duration.goose}>
      <g transform="translate(60 16) rotate(5)">
        <g className="perseids-plunge">
          <Meteor length={56} />
        </g>
      </g>
      <g transform="translate(60 16)">
        <path
          className="perseids-burst"
          d="M0-11V-6M8-8 5-5M12 0H7M8 8 5 5M0 11V7M-8 8l3-3M-12 0h5M-8-8l3 3"
        />
      </g>
      <g transform="translate(-4 0)">
        <g className="perseids-goose">
          <g className="perseids-wingbeat">
            <path
              className="perseids-figure-fill"
              d="M78 18Q77 8 66 3.6 66 11 61 18Z"
            />
          </g>
          <path className="perseids-figure-fill" d={gooseBody} />
          <path
            className="perseids-link perseids-draw"
            pathLength="1"
            d={gooseBody}
          />
          {goose.map((star) => (
            <ConstellationStar key={star.x} {...star} />
          ))}
          <g className="perseids-wingbeat">
            <path className="perseids-figure-fill" d={gooseFeathers} />
            <path
              className="perseids-link perseids-draw"
              pathLength="1"
              d={gooseFeathers}
            />
            {gooseWing.map((star) => (
              <ConstellationStar key={star.x} {...star} />
            ))}
          </g>
        </g>
      </g>
    </Stage>
  );
}

/** A fox keeps watch while its telescope swings after the falling light. */
function FoxObservatory() {
  return (
    <Stage event="perseids" duration={duration.observatory}>
      {[
        { x: 22, y: 10, delay: 2.1, scale: 0.8 },
        { x: 96, y: 11, delay: 5.1, scale: 1 },
        { x: 176, y: 9, delay: 5.9, scale: 0.6 },
        { x: -52, y: 11, delay: 6.6, scale: 0.7 },
        { x: 104, y: 9, delay: 8.2, scale: 0.8 },
      ].map(({ x, y, delay, scale }) => (
        <g key={x} transform={`translate(${x} ${y}) rotate(5) scale(${scale})`}>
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
    "sidebar-rim": SolsticeRim,
    "chat-rim": SolsticeRim,
    avatar: SolsticeAvatar,
    "toast-rim": SolsticeRim,
    "toast-emblem": SolsticeEmblem,
  },
  scenes: [
    { id: "solstice-sun-gate", durationMs: duration.sunGate, Art: SunGate },
    { id: "solstice-bee-visit", durationMs: duration.beeVisit, Art: BeeVisit },
  ],
};

const tanabata: SeasonalVisuals = {
  Atmosphere: TanabataAtmosphere,
  ornaments: {
    composer: TanabataComposer,
    "sidebar-rim": TanabataRim,
    "chat-rim": TanabataRim,
    avatar: TanabataAvatar,
    "toast-rim": TanabataRim,
    "toast-emblem": TanabataEmblem,
  },
  scenes: [
    {
      id: "tanabata-wish-on-wind",
      durationMs: duration.wishOnWind,
      Art: WishOnWind,
    },
    {
      id: "tanabata-magpie-bridge",
      durationMs: duration.magpieBridge,
      Art: MagpieBridge,
    },
  ],
};

const perseids: SeasonalVisuals = {
  Atmosphere: PerseidsAtmosphere,
  ornaments: {
    composer: PerseidsComposer,
    "sidebar-rim": PerseidsRim,
    "chat-rim": PerseidsRim,
    avatar: PerseidsAvatar,
    "toast-rim": PerseidsRim,
    "toast-emblem": PerseidsEmblem,
  },
  scenes: [
    {
      id: "perseids-goose",
      durationMs: duration.goose,
      Art: GooseConstellation,
    },
    {
      id: "perseids-observatory",
      durationMs: duration.observatory,
      Art: FoxObservatory,
    },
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
