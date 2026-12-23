import type { CSSProperties, ReactNode } from "react";
import type { SeasonalEventId } from "../../calendar";
import type {
  SeasonalArtProps,
  SeasonalVisuals,
  SeasonalVisualTheme,
} from "../theme";
import "./light.css";

type ArtVariables = CSSProperties & Record<`--${string}`, string | number>;

function Figure({
  viewBox,
  className,
  style,
  stretch = false,
  children,
}: {
  viewBox: string;
  className?: string;
  style?: ArtVariables;
  stretch?: boolean;
  children: ReactNode;
}) {
  return (
    <svg
      className={className}
      viewBox={viewBox}
      style={style}
      preserveAspectRatio={stretch ? "none" : "xMinYMax meet"}
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

/** Scenes are drawn at 1:1 in the 34px ledge and shrink whole on narrow ones. */
function Stage({
  name = "",
  children,
}: {
  name?: string;
  children: ReactNode;
}) {
  return (
    <Figure
      className={`light-art light-scene ${name}`.trimEnd()}
      viewBox="0 0 200 34"
    >
      {children}
    </Figure>
  );
}

/** Evenly scattered, repeatable positions; negative delays start mid-flight. */
function drift(index: number, duration: number, sway: number): ArtVariables {
  return {
    left: `${(index * 56.98 + 9) % 100}%`,
    "--light-duration": `${duration}s`,
    "--light-delay": `${-duration * ((index * 0.7549 + 0.13) % 1)}s`,
    "--light-sway": `${sway}px`,
  };
}

function particles(intensity: number, most: number): number[] {
  return Array.from({ length: Math.ceil(intensity * most) }, (_, i) => i);
}

// Harvest: ripe grain, a climbing mouse and an unconvincing scarecrow.

/** Lies along +x from the cut end of the stalk, 27 units long. */
function Ear() {
  return (
    <>
      <path
        className="light-straw-line"
        d="M0 0h11M12-1.6l7-1.6m-4 1.8 8-1.4M21 0h6M12 1.6l7 1.6m-4-1.8 8 1.4"
      />
      {[10, 12.4, 14.8, 17.2].map((x) => (
        <g key={x} className="light-grain">
          <ellipse
            rx="1.8"
            ry=".9"
            transform={`translate(${x} -1.1) rotate(-28)`}
          />
          <ellipse
            rx="1.8"
            ry=".9"
            transform={`translate(${x} 1.1) rotate(28)`}
          />
        </g>
      ))}
      <ellipse className="light-grain" cx="20" rx="2" ry=".9" />
    </>
  );
}

function HarvestAir({ intensity }: SeasonalArtProps) {
  return (
    <span className="light-art light-air">
      <Figure className="light-field" viewBox="0 0 600 90" stretch>
        <path d="M0 34Q150 6 310 30T600 18M0 52Q170 22 330 46T600 36M0 72Q190 40 350 64T600 56M60 90Q170 58 300 54M230 90Q300 66 390 60M410 90Q440 72 520 58" />
      </Figure>
      <Figure className="light-geese" viewBox="0 0 74 40">
        <path d="M66 20q-4-4-7-2 3 0 4 3-3 1-4 4 4 0 7-5ZM54 13q-4-4-7-2 3 0 4 3M43 8q-4-4-7-2 3 0 4 3M30 4q-4-4-7-2 3 0 4 3M53 27q-4-3-7-1 3 0 4 3M41 32q-4-3-7-1 3 0 4 3M28 36q-4-3-7-1 3 0 4 3M15 38q-4-3-7-1 3 0 4 3" />
      </Figure>
      {particles(intensity, 24).map((index) => {
        const near = index % 3;
        return (
          <span
            key={index}
            className="light-fall"
            style={{
              ...drift(
                index,
                36 - near * 6 + (index % 5),
                18 + (index % 4) * 11,
              ),
              opacity: 0.3 + near * 0.17,
            }}
          >
            {index % 2 ? (
              <Figure
                className="light-chaff"
                viewBox="0 0 14 6"
                style={{ width: 8 + near * 2 }}
              >
                <path d="M1 5Q6 4 13 1M4 4.5 9 .8" />
              </Figure>
            ) : (
              <Figure
                className="light-samara"
                viewBox="0 0 16 8"
                style={{ width: 9 + near * 3 }}
              >
                <path
                  className="light-samara-wing"
                  d="M4 5C6 1 12-.5 15 2 14 5 9 6.6 4 6Z"
                />
                <path
                  className="light-samara-vein"
                  d="M4 5.5Q9 4 14 2.4M7 4.8l3-3"
                />
                <ellipse cx="3" cy="5.6" rx="2.4" ry="1.8" />
              </Figure>
            )}
          </span>
        );
      })}
    </span>
  );
}

function HarvestComposer() {
  return (
    <span className="light-art light-trim">
      <span className="light-stubble" />
      {[52, 58, 74, 90].map((left, index) => (
        <Figure
          key={left}
          className="light-piece"
          viewBox="0 -3.5 28 7"
          style={{ left: `${left}%`, scale: index % 2 ? "-1 1" : undefined }}
        >
          <Ear />
        </Figure>
      ))}
    </span>
  );
}

function HarvestLedge() {
  return (
    <span className="light-art light-trim">
      <span className="light-plait" />
      <Figure
        className="light-piece"
        viewBox="0 -3.5 28 7"
        style={{ right: 0 }}
      >
        <Ear />
      </Figure>
      <Figure className="light-piece" viewBox="0 0 18 7" style={{ right: 24 }}>
        <path
          className="light-russet"
          d="M9 3.5Q4-1 1 1.2 2 5 9 3.5 14-1 17 1.2 16 5 9 3.5L6 6.8M9 3.5l3 3.3"
        />
      </Figure>
    </span>
  );
}

function HarvestAvatar() {
  return (
    <span className="light-art light-frame light-harvest-frame">
      <Figure viewBox="0 0 32 32">
        <g transform="translate(3 28) rotate(-90) scale(.72)">
          <Ear />
        </g>
        <g transform="translate(4 29) scale(.72)">
          <Ear />
        </g>
        <path className="light-russet" d="M1.5 27.5 6 31M1.6 31 6 27.4" />
      </Figure>
    </span>
  );
}

function HarvestToast() {
  return (
    <span className="light-art light-trim">
      <Figure className="light-piece" viewBox="0 -3.5 28 7" style={{ left: 4 }}>
        <Ear />
      </Figure>
      <Figure className="light-piece" viewBox="0 0 24 7" style={{ right: 5 }}>
        <path
          className="light-apple"
          d="M5 2.2C2.6.9 1 2.4 1.3 4.2 1.6 6 3.5 7.2 5 6.4 6.5 7.2 8.4 6 8.7 4.2 9 2.4 7.4.9 5 2.2ZM17 3.1C15.2 2 14 3.2 14.2 4.6 14.4 6 15.9 7 17 6.4 18.1 7 19.6 6 19.8 4.6 20 3.2 18.8 2 17 3.1Z"
        />
        <path className="light-leaf" d="M5 2.2Q5.4.2 8 .2 7.4 2 5 2.2Z" />
        <path className="light-straw-line" d="M17 3.1 17.6 1M2.8 3.4l-.2 1" />
      </Figure>
    </span>
  );
}

function Stalk({ x, height }: { x: number; height: number }) {
  return (
    <g transform={`translate(${x} 34)`}>
      <g className="light-stalk">
        <path className="light-straw-line" d={`M0 0V${-height}M0-5Q5-8 6-13`} />
        <g transform={`translate(0 ${-height + 9}) rotate(-90) scale(.85)`}>
          <Ear />
        </g>
      </g>
    </g>
  );
}

function MouseScene() {
  return (
    <Stage>
      <Stalk x={44} height={12} />
      <Stalk x={118} height={15} />
      <Stalk x={129} height={10} />
      <g transform="translate(74 34)">
        <g className="light-stalk">
          <g className="light-bend-low">
            <path className="light-straw-line" d="M0 0V-8M0-2Q-5-4-7-9" />
            <g transform="translate(0 -8)">
              <g className="light-bend-high">
                <g transform="rotate(-90) scale(.85)">
                  <Ear />
                </g>
              </g>
            </g>
          </g>
        </g>
      </g>
      <ellipse className="light-grain light-dropped-grain" rx="2" ry="1.2" />
      <g className="light-mouse">
        <g className="light-scurry">
          <path className="light-mouse-tail" d="M-7-1.5C-12 1-11-5-17-3" />
          <path
            className="light-mouse-fur"
            d="M-7-.6C-9.5-3-6-8-1-8 2-8 3.5-7 5-6.3L10-2.6C10.6-1.4 9-.4 7-.4Z"
          />
          <circle className="light-mouse-fur" cx="2.4" cy="-7.6" r="2.4" />
          <circle className="light-mouse-ear" cx="2.6" cy="-7.4" r="1.3" />
          <circle className="light-ink-dot" cx="6.1" cy="-4.2" r=".7" />
          <circle className="light-mouse-ear" cx="10" cy="-2.4" r=".7" />
          <path className="light-mouse-tail" d="M-5-.3h3m5 0h3" />
          <ellipse
            className="light-grain light-carried-grain"
            cx="11.4"
            cy="-1.6"
            rx="2"
            ry="1.2"
          />
        </g>
      </g>
    </Stage>
  );
}

function ScarecrowScene() {
  return (
    <Stage name="light-scarecrow-scene">
      <path
        className="light-straw-line"
        d="M78 34l1-4m4 4-1-5m52 5 1-5m4 5-1-4m6 4 1-3m-78 3 1-3"
      />
      <g className="light-scarecrow">
        <g transform="translate(22 6.8) scale(.8)">
          <path className="light-post" d="M110 34V17" />
          <path
            className="light-coat"
            d="M95 21.6 106 20.6h8l11 1v3.4l-9-.4 1.6 6.4-3.8-1-3.6 1.6-3.8-1.4-4 1 2-6.6-9 .4Z"
          />
          <path className="light-patch" d="m111 25 3-.4.4 2.8-3 .4ZM107 21v7" />
          <path
            className="light-straw-line"
            d="M95 22l-4-1.4m4 2.4-4.6.4m4.6.8-4 1.8M125 22l4-1.4m-4 2.4 4.6.4m-4.6.8 4 1.8"
          />
          <path
            className="light-sack"
            d="M106.4 17C106 13.4 108 12.6 110 12.6s4 .8 3.6 4.4c-.4 3-2 4-3.6 4s-3.2-1-3.6-4Z"
          />
          <path
            className="light-stitch"
            d="m107.8 15.6 1.3 1.3m0-1.3-1.3 1.3m3.1-1.3 1.3 1.3m0-1.3-1.3 1.3M108.4 19q1.6.9 3.2 0"
          />
          <path
            className="light-straw-line light-tuft"
            d="M110 13V8.4m-1 4.6-2.6-3.6M111 13l2.6-3.6"
          />
        </g>
      </g>
      <g className="light-hat-flight">
        <g transform="translate(22 6.8) scale(.8)">
          <path
            className="light-hat"
            d="M103 14Q106 12.6 106.6 12.4L108 7.4Q110 6.2 112.4 7.6L113.6 12.4Q115 12.8 117 14 110 15.4 103 14Z"
          />
        </g>
      </g>
      <g className="light-crow">
        <g transform="scale(.78)">
          <g className="light-crow-body">
            <path d="M0-1.6V0m2.6-1.8V0" />
            <path d="M-5-4-13-1.4-12-.2-4-1.4Z" />
            <path d="M-7-2C-5-7 0-8 3-8.6 5-10.4 8-9.4 8.3-7.2L12-6 8.2-5.4C7-2.4 3-1-1-1.2Z" />
            <path
              className="light-crow-folded"
              d="M-8-1.8C-5-6 0-7 3-5.8 1-3-3-1.8-8-1.8Z"
            />
            <g transform="translate(0 -5)">
              <g className="light-crow-open">
                <path
                  className="light-flap"
                  d="M3 .4C1-5-3-8-10-9l1.6 2.6-2.6.2L-7-3.4l-2.4.6L-3 1.4Z"
                />
              </g>
            </g>
            <circle className="light-crow-eye" cx="5.8" cy="-7.6" r=".7" />
          </g>
        </g>
      </g>
    </Stage>
  );
}

const harvest: SeasonalVisuals = {
  Atmosphere: HarvestAir,
  ornaments: {
    composer: HarvestComposer,
    ledge: HarvestLedge,
    avatar: HarvestAvatar,
    toast: HarvestToast,
  },
  scenes: [
    { id: "harvest-mouse", durationMs: 8200, Art: MouseScene },
    { id: "harvest-scarecrow", durationMs: 7800, Art: ScarecrowScene },
  ],
};

// Flock lantern festival: folded paper birds bring light over still water.

/** Open-bottomed sky lantern, 16 by 19, resting on its rim at the origin. */
function SkyLantern({ kindle }: { kindle?: string }) {
  return (
    <>
      <path
        className="light-paper"
        d="M-5-1C-7-5-8.4-10-7.4-14-6.6-18-3-19 0-19S6.6-18 7.4-14C8.4-10 7-5 5-1Z"
      />
      <g className={kindle}>
        <path
          className="light-glow"
          d="M-5-1C-7-5-8.4-10-7.4-14-6.6-18-3-19 0-19S6.6-18 7.4-14C8.4-10 7-5 5-1Z"
        />
        <path
          className="light-core"
          d="M-3.4-1C-5-5-4.6-11 0-13 4.6-11 5-5 3.4-1Z"
        />
        <path className="light-flame" d="M0-6.4Q2.4-3.4 0-1.6-2.4-3.4 0-6.4Z" />
      </g>
      <path
        className="light-rib"
        d="M-2-1C-3.4-6-3.6-14 0-19 3.6-14 3.4-6 2-1M-5-1H5M-5-1Q0 .8 5-1"
      />
    </>
  );
}

/** Folded paper bird facing +x, centred on the body. */
function PaperBird() {
  return (
    <>
      <g className="light-flap light-far-flap">
        <path className="light-fold-dark" d="M1-1 5-10-3 0Z" />
      </g>
      <path className="light-fold-mid" d="M-11-3-3-1 4-1.6 1 3Z" />
      <path className="light-fold-light" d="M4-1.6 7.4-5 1 3Z" />
      <path className="light-fold-dark" d="M7.4-5 11.4-3 6.4-3.6Z" />
      <g className="light-flap">
        <path className="light-fold-light" d="M3-1-7-10-3 .4Z" />
        <path className="light-fold-mid" d="M-7-10-6-2-3 .4Z" />
      </g>
    </>
  );
}

const lanternShapes = [
  "M2 2.4H6Q7.6 4.2 6 6H2Q.4 4.2 2 2.4Z",
  "M2.2 2.2H5.8V6.4H2.2Z",
  "M4 2 6.8 4.2 4 6.6 1.2 4.2Z",
];

function Bead({ shape }: { shape: number }) {
  return (
    <>
      <path className="light-glow" d={lanternShapes[shape]} />
      <path className="light-rib" d="M4 1V2.2M2.6 2.2h2.8M4 2.4v3.8" />
    </>
  );
}

function LanternAir({ intensity }: SeasonalArtProps) {
  return (
    <span className="light-art light-air">
      <Figure className="light-water" viewBox="0 0 600 70" stretch>
        <path d="M40 12h70m50 0h22M300 8h90m46 0h30M10 26h46m70 0h110m90 0h40m90 0h96M80 42h100m60 0h34m80 0h130M20 58h80m90 0h140m60 0h50m50 0h70" />
      </Figure>
      {particles(intensity, 17).map((index) => {
        const near = index % 3;
        return (
          <span
            key={index}
            className="light-rise"
            style={{
              ...drift(
                index,
                64 - near * 11 + (index % 4) * 3,
                14 + (index % 5) * 9,
              ),
              opacity: 0.26 + near * 0.16,
            }}
          >
            <span className="light-halo" />
            <Figure
              className="light-swing"
              viewBox="-9 -20 18 21"
              style={{ width: 7 + near * 5 }}
            >
              <SkyLantern />
            </Figure>
          </span>
        );
      })}
    </span>
  );
}

function LanternComposer() {
  return (
    <span className="light-art light-trim light-run">
      {particles(1, 14).map((step) => (
        <Figure
          key={step}
          viewBox="0 0 72 7"
          style={{ "--light-delay": `${-step * 1.7}s` }}
        >
          <path className="light-cord" d="M0 .5Q36 2.6 72 .5" />
          <g transform="translate(32 .4)" className="light-breathe">
            <Bead shape={step % 3} />
          </g>
          <path className="light-cord" d="M0 .5V2.4M13 1.1v2.2M57 1.2v2.2" />
          <circle className="light-pip" cx="13" cy="3.8" r=".8" />
          <circle className="light-pip" cx="57" cy="3.9" r=".8" />
        </Figure>
      ))}
    </span>
  );
}

function LanternLedge() {
  return (
    <span className="light-art light-trim">
      <span className="light-wire" />
      {[8, 14, 22, 66].map((left, index) => (
        <Figure
          key={left}
          className="light-piece"
          viewBox="0 0 11 7"
          style={{ left: `${left}%`, scale: index % 3 ? undefined : "-1 1" }}
        >
          <path className="light-fold-mid" d="M0 5.6 4 2.6 7.4 3 6 6Z" />
          <path
            className="light-fold-light"
            d="M7.4 3 8 .6 6 6ZM2.4 4 7 3 5 6Z"
          />
          <path className="light-fold-dark" d="M8 .6 10.8 1.8 7.8 2Z" />
        </Figure>
      ))}
      {[42, 84].map((left) => (
        <Figure
          key={left}
          className="light-piece light-breathe"
          viewBox="0 0 8 7"
          style={{ left: `${left}%` }}
        >
          <Bead shape={0} />
        </Figure>
      ))}
    </span>
  );
}

function LanternAvatar() {
  return (
    <span className="light-art light-frame light-lantern-frame">
      <Figure viewBox="0 0 32 32">
        <path
          className="light-rib"
          d="M1 7Q4.4 16 1 25M31 13Q28.6 19 31 25M11 31Q16 28.8 21 31M10 1.4H20"
        />
        <path className="light-cord" d="M26 0v3" />
        <g className="light-breathe" transform="translate(20.8 .8) scale(1.3)">
          <Bead shape={0} />
        </g>
        <path className="light-cord" d="M26 9v2.6m-1-2.6-.4 2m1.8-2 .4 2" />
      </Figure>
    </span>
  );
}

function LanternToast() {
  return (
    <span className="light-art light-trim">
      <Figure className="light-piece" viewBox="0 0 64 7" style={{ right: 4 }}>
        <path
          className="light-ripple"
          d="M2 6.3h12m4 0h10m10 0h10m5 0h9M8 5h7m34 0h6"
        />
        <g className="light-breathe">
          <path className="light-glow" d="M27.4 4.6 28.4.6H37.6L38.6 4.6Z" />
          <path
            className="light-flame"
            d="M33 1.2Q34.6 3 33 4.4 31.4 3 33 1.2Z"
          />
        </g>
        <path className="light-fold-mid" d="M24 4.4H42L39 6.8H27Z" />
      </Figure>
    </span>
  );
}

const kindled = [38, 88, 138];

function KindlingScene() {
  return (
    <Stage>
      {kindled.map((x, index) => (
        <g key={x} transform={`translate(${x} 33)`}>
          <ellipse
            className="light-pool"
            rx="15"
            ry="1.4"
            style={{ "--light-turn": index } as ArtVariables}
          />
          <g
            className="light-release"
            style={{ "--light-turn": index } as ArtVariables}
          >
            <SkyLantern kindle="light-kindle" />
          </g>
        </g>
      ))}
      <g className="light-firefly">
        <circle className="light-firefly-halo" cx="-2.6" cy=".5" r="5.4" />
        <circle className="light-firefly-halo" cx="-2.6" cy=".5" r="4" />
        <circle className="light-firefly-halo" cx="-2.6" cy=".5" r="2.6" />
        <g className="light-firefly-wings">
          <path d="M-.6-1C-4-5-6-4-5-2-4-.6-2-.4-.6-1ZM.4-1.2C1-6 4-6 4-4 4-2 2-1 .4-1.2Z" />
        </g>
        <path className="light-ink-shape" d="M-2.4-.4Q1-2 3 0 1 1.6-2 1Z" />
        <circle className="light-flame" cx="-2.6" cy=".5" r="1.5" />
      </g>
    </Stage>
  );
}

function RelayScene() {
  return (
    <Stage name="light-procession">
      <g className="light-relay">
        <path className="light-cord" d="M11 9C28 21 70 21 86 9" />
        {[27, 48, 69].map((x, index) => (
          <g key={x} transform={`translate(${x} ${index === 1 ? 17.6 : 15.4})`}>
            <g
              className="light-swing"
              style={{ "--light-delay": `${-index * 0.6}s` } as ArtVariables}
            >
              <path
                className="light-glow"
                d="M-3.6 2.4H3.6Q6.4 6.4 3.6 10.6H-3.6Q-6.4 6.4-3.6 2.4Z"
              />
              <path
                className="light-core"
                d="M-1.8 4H1.8Q3.2 6.4 1.8 9H-1.8Q-3.2 6.4-1.8 4Z"
              />
              <path
                className="light-rib"
                d="M0 0V2.4M-3 2.4H3M-3 10.6H3M0 10.6v3M-1.4 2.6Q-3 6.4-1.4 10.4M1.4 2.6Q3 6.4 1.4 10.4"
              />
            </g>
          </g>
        ))}
        <g transform="translate(0 12)">
          <g className="light-bob">
            <PaperBird />
          </g>
        </g>
        <g transform="translate(97 12)">
          <g className="light-bob light-bob-late">
            <PaperBird />
          </g>
        </g>
      </g>
      <g className="light-straggler">
        <g className="light-bob">
          <g transform="scale(.68)">
            <PaperBird />
          </g>
          <path className="light-cord" d="M7-2V4" />
          <g transform="translate(3 2.6)">
            <Bead shape={2} />
          </g>
        </g>
      </g>
    </Stage>
  );
}

const lanternFestival: SeasonalVisuals = {
  Atmosphere: LanternAir,
  ornaments: {
    composer: LanternComposer,
    ledge: LanternLedge,
    avatar: LanternAvatar,
    toast: LanternToast,
  },
  scenes: [
    { id: "lantern-kindling", durationMs: 9400, Art: KindlingScene },
    { id: "lantern-relay", durationMs: 9000, Art: RelayScene },
  ],
};

// Lunar New Year: cut paper, plum blossom and a dragon after its pearl.

function PlumBlossom() {
  return (
    <>
      {[0, 72, 144, 216, 288].map((angle) => (
        <circle
          key={angle}
          className="light-plum"
          cy="-2.3"
          r="1.9"
          transform={`rotate(${angle})`}
        />
      ))}
      <path
        className="light-gilt-line"
        d="M0 0V-2M0 0 1.9-.6M0 0 1.2 1.6M0 0-1.2 1.6M0 0-1.9-.6"
      />
    </>
  );
}

const cloudScroll =
  "M2 26H70C80 26 82 14 72 13 65 12.6 63 21 69 21.4M66 14C66 4 50 1 46 10 41 5 32 8 33 16 34 22 42 21 41 16M33 16C26 10 16 14 19 21";

function LunarAir({ intensity }: SeasonalArtProps) {
  return (
    <span className="light-art light-air">
      {[0, 1, 2, 3, 4].map((index) => (
        <Figure
          key={index}
          className="light-cloud"
          viewBox="0 0 82 28"
          style={{
            top: `${[9, 27, 48, 66, 85][index]}%`,
            width: [104, 66, 132, 78, 110][index],
            "--light-duration": `${[170, 230, 145, 210, 185][index]}s`,
            "--light-delay": `${[-20, -150, -100, -45, -160][index]}s`,
          }}
        >
          <path d={cloudScroll} />
        </Figure>
      ))}
      {particles(intensity, 24).map((index) => {
        const near = index % 3;
        return (
          <span
            key={index}
            className="light-fall"
            style={{
              ...drift(
                index,
                33 - near * 5 + (index % 5),
                10 + (index % 4) * 9,
              ),
              opacity: 0.32 + near * 0.18,
            }}
          >
            <Figure
              className="light-scrap"
              viewBox="0 0 8 8"
              style={{ width: 4 + near * 1.7 }}
            >
              {index % 4 === 0 ? (
                <path
                  className="light-gilt"
                  d="M4 0 5 3 8 4 5 5 4 8 3 5 0 4 3 3Z"
                />
              ) : (
                <path
                  className="light-red"
                  d="M1 2 6 .6 7.4 5 5 5.4 4.6 7 2 7.4Z"
                />
              )}
            </Figure>
          </span>
        );
      })}
    </span>
  );
}

function LunarComposer() {
  return (
    <span className="light-art light-trim light-lunar-trim">
      <span className="light-fret" />
      <span className="light-fret light-fret-end" />
      {[58, 61, 76].map((left, index) => (
        <Figure
          key={left}
          className="light-piece"
          viewBox="-4.5 -4.5 9 9"
          style={{ left: `${left}%`, height: index === 1 ? 5 : 7 }}
        >
          <PlumBlossom />
        </Figure>
      ))}
    </span>
  );
}

function LunarLedge() {
  return (
    <span className="light-art light-trim light-run">
      {particles(1, 11).map((step) => (
        <Figure key={step} viewBox="0 0 24 7">
          <path className="light-gilt-line" d="M0 1Q6 0 12 1T24 1" />
          {[4, 12, 20].map((x, place) => (
            <g
              key={x}
              transform={`translate(${x} 1) rotate(${place % 2 ? 24 : -24})`}
            >
              <path className="light-red" d="M-1.2.8H1.2V5.6H-1.2Z" />
              <path
                className="light-gilt-line"
                d="M-1.2 1.6H1.2M-1.2 4.8H1.2"
              />
            </g>
          ))}
        </Figure>
      ))}
    </span>
  );
}

function LunarAvatar() {
  return (
    <span className="light-art light-frame light-lunar-frame">
      <Figure viewBox="0 0 32 32">
        <path
          className="light-gilt-line"
          d="M2 11V2H11V5H5V8M30 21V30H21V27H27V24M2 25V30H7"
        />
        <path className="light-branch" d="M31 13Q29 8 25 6.4 21 5 18.6 1.6" />
        <g transform="translate(26 5.6)">
          <PlumBlossom />
        </g>
        <circle className="light-plum" cx="19" cy="2.4" r="1.3" />
        <circle className="light-plum" cx="30" cy="12" r="1.2" />
      </Figure>
    </span>
  );
}

function LunarToast() {
  return (
    <span className="light-art light-trim">
      <Figure className="light-piece" viewBox="0 0 70 7" style={{ right: 4 }}>
        <path className="light-red-line" d="M0 3.5H24M38 3.5H46" />
        <path
          className="light-red-line"
          d="M24 3.5 27.4.6 34.6 6.4 38 3.5 34.6.6 27.4 6.4ZM27.6 3.5 31 .6 34.4 3.5 31 6.4Z"
        />
        <path className="light-gilt" d="M46 1.8h3v3.4h-3Z" />
        <path
          className="light-red-line"
          d="M49 2.2Q58 1 68 1.8M49 3.1Q58 2.6 69 3.4M49 4Q58 4.4 68 5M49 4.8Q57 6 66 6.4"
        />
      </Figure>
    </span>
  );
}

const coils = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1];

function coilDelay(place: number): ArtVariables {
  return { "--light-delay": `${-3 + place * 0.15}s` };
}

function DragonScene() {
  return (
    <Stage name="light-procession">
      <g className="light-dragon">
        <g className="light-coil" style={coilDelay(11)}>
          <path
            className="light-gilt"
            d="M-84 18C-92 17-95 11-102 11-99 14-100 15-104 16-100 18-100 20-103 23-96 24-91 21-84 19Z"
          />
        </g>
        {coils.map((place) => {
          const size = 1 - Math.max(0, place - 5) * 0.1;
          return (
            <g key={place} transform={`translate(${-place * 8} 18)`}>
              <g className="light-coil" style={coilDelay(place)}>
                <g transform={`scale(${size})`}>
                  <path
                    className="light-gilt"
                    d="M-4-3.6-3-8.6 0-5.4 3.4-7.6 4-3.4Z"
                  />
                  <ellipse className="light-red" rx="6.4" ry="4.8" />
                  <path
                    className="light-gilt-line"
                    d="M-3-2.6Q0 0-3 2.8M1-3Q4 0 1 3.2"
                  />
                  <path
                    className="light-gilt"
                    d="M-5 2.8Q0 6.4 5 2.8 4 5.8 0 5.8T-5 2.8Z"
                  />
                  {place % 4 === 2 && (
                    <path
                      className="light-gilt-line"
                      d="M-1 4.4-3 8l-2.4.4M-3 8l.4 2M-3 8l2 .8"
                    />
                  )}
                </g>
              </g>
            </g>
          );
        })}
        <g transform="translate(2 18)">
          <g className="light-coil" style={coilDelay(0)}>
            <path
              className="light-gilt"
              d="M-1-5-9-9-6-4-12-4-7-.4-12 3-6 3.2-8 8 0 5Z"
            />
            <path className="light-gilt" d="M3-5C2-9-1-11-5-12-3-9-2-7 0-4Z" />
            <path
              className="light-red"
              d="M-4 3C-6-3-1-6.4 4-5.6L7-4Q10-5.6 13-4.6C15-3.6 15-1.4 14 0L8 .6 12.6 3C10 6 1 6.6-4 3Z"
            />
            <path
              className="light-cut"
              d="M14 0 8 .6 12.6 3 9.4 2.8 6 .8 9-.4Z"
            />
            <circle className="light-cut" cx="4" cy="-2" r="1.8" />
            <circle className="light-ink-dot" cx="4.6" cy="-2" r=".9" />
            <path
              className="light-gilt-line"
              d="M12-3.6C16-8 17-3 21-6M1-4.6 6.4-4M3 5.4Q3 8 0 9.4M6 5.2Q7 8 5 9.6"
            />
          </g>
        </g>
        <g transform="translate(36 16)">
          <g className="light-pearl">
            <path
              className="light-red-line"
              d="M-4-4Q-3-9 1-9-1-7 2-6M4-4Q8-5 8-1 6-2 5 1"
            />
            <circle className="light-gilt" r="4" />
            <path
              className="light-pearl-swirl"
              d="M-2 .6Q-1.6-2.4 1-1.8 2.8-.6 1 1.2"
            />
          </g>
        </g>
      </g>
    </Stage>
  );
}

/** Each cracker sends a scrap to the branch, where it opens as a blossom. */
const sparks = [
  { tier: 25, x: 72, y: 13 },
  { tier: 19, x: 113, y: 8 },
  { tier: 13, x: 133, y: 24 },
  { tier: 7, x: 154, y: 10 },
];

function PlumScene() {
  return (
    <Stage name="light-plum-scene">
      <path className="light-branch" d="M20 2.4 38 .8" />
      <path
        className="light-gilt-line light-fuse"
        d="M30 1.5V33"
        pathLength="1"
      />
      <path
        className="light-branch light-grow"
        pathLength="1"
        d="M200 33C176 32 154 25 133 24S92 21 72 13"
      />
      <path
        className="light-branch light-grow light-twig"
        pathLength="1"
        d="M122 23.4Q112 17 113 8"
      />
      <path
        className="light-branch light-grow light-twig"
        pathLength="1"
        d="M160 26.4Q150 19 154 10"
      />
      {sparks.map(({ tier, x, y }, index) => {
        const turn = { "--light-turn": index } as ArtVariables;
        const flight = {
          ...turn,
          "--light-from-x": `${30 - x}px`,
          "--light-from-y": `${tier - y}px`,
        } as ArtVariables;
        return (
          <g key={x}>
            <g transform={`translate(30 ${tier})`}>
              <g className="light-cracker" style={turn}>
                <path
                  className="light-red"
                  d="M-1-2.4-3.4-1.4-5.4 3-3 4ZM1-2.4 3.4-1.4 5.4 3 3 4Z"
                />
                <path
                  className="light-gilt-line"
                  d="m-4.8 1.6 2.4 1m7.2-1-2.4 1"
                />
              </g>
              <path
                className="light-gilt-line light-burst"
                style={turn}
                d="M0-3V-7M3-1 7-3M3 2 6 5M-3-1-7-3M-3 2-6 5"
              />
            </g>
            <g transform={`translate(${x} ${y})`}>
              <path
                className="light-red light-flying-scrap"
                style={flight}
                d="M-2-1.4 1.6-2 2 1-1.4 2Z"
              />
              <g className="light-open" style={turn}>
                <g transform="scale(1.25)">
                  <PlumBlossom />
                </g>
              </g>
            </g>
          </g>
        );
      })}
      <circle className="light-fuse-spark" cx="30" r="1.7" />
    </Stage>
  );
}

const lunarNewYear: SeasonalVisuals = {
  Atmosphere: LunarAir,
  ornaments: {
    composer: LunarComposer,
    ledge: LunarLedge,
    avatar: LunarAvatar,
    toast: LunarToast,
  },
  scenes: [
    { id: "lunar-dragon", durationMs: 8800, Art: DragonScene },
    { id: "lunar-plum", durationMs: 9200, Art: PlumScene },
  ],
};

export const light = {
  harvest: () => harvest,
  "flock-lantern-festival": () => lanternFestival,
  "lunar-new-year": () => lunarNewYear,
} satisfies Partial<Record<SeasonalEventId, SeasonalVisualTheme>>;
