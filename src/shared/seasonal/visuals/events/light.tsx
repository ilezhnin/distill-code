import type { ComponentType, CSSProperties, ReactNode } from "react";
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

const sceneDurations = {
  mouse: 12_000,
  scarecrow: 12_000,
  kindling: 12_000,
  relay: 12_500,
  dragon: 12_500,
  plum: 12_500,
} as const;

/** Scenes are drawn at 1:1 in the 34px ledge and shrink whole on narrow ones.
 * CSS keyframes run on the same clock that removes the scene. */
function Stage({
  scene,
  children,
}: {
  scene: keyof typeof sceneDurations;
  children: ReactNode;
}) {
  return (
    <span
      className="light-art light-stage"
      style={{ "--light-scene": `${sceneDurations[scene]}ms` } as ArtVariables}
    >
      <Figure
        className={`light-scene light-${scene}-scene`}
        viewBox="0 0 200 34"
      >
        {children}
      </Figure>
    </span>
  );
}

/** Evenly scattered, repeatable positions; negative delays start mid-flight.
 * Beside a transcript the stylesheet folds the places into its two margins. */
function drift(index: number, duration: number, sway: number): ArtVariables {
  return {
    "--light-place": (index * 0.5698 + 0.09) % 1,
    "--light-side": index % 2,
    "--light-duration": `${duration}s`,
    "--light-delay": `${-duration * ((index * 0.7549 + 0.13) % 1)}s`,
    "--light-reach": `${sway}px`,
  };
}

function particles(intensity: number, most: number): number[] {
  return Array.from({ length: Math.ceil(intensity * most) }, (_, i) => i);
}

/** The longest run each surface can show, in pixels. */
const runLength = { sidebar: 640, chat: 2200, composer: 800, toast: 640 };

/** Repeats a 9px-high motif. Only whole motifs show, centred on the edge.
 * Rims meet their surface at y=8 and the composer at y=9. */
function run(
  surface: keyof typeof runLength,
  width: number,
  Motif: ComponentType,
) {
  const steps = particles(1, runLength[surface] / width);
  return function Run() {
    return (
      <span className={`light-art light-run light-${surface}`}>
        {steps.map((step) => (
          <Figure key={step} viewBox={`0 0 ${width} 9`}>
            <Motif />
          </Figure>
        ))}
      </span>
    );
  };
}

function Emblem({ children }: { children: ReactNode }) {
  return (
    <span className="light-art light-emblem">
      <Figure viewBox="0 0 28 28">{children}</Figure>
    </span>
  );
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

/** A filled ear for small placements, 22 units along +x from its cut end. */
function BoldEar() {
  return (
    <>
      <path className="light-stem" d="M0 0H8" />
      <path
        className="light-grain light-contour"
        d="M7 0 9.4-2.7 11.4-1.8 13.4-2.9 15.3-1.8 17.4-2.5 19-1.2 22 0 19 1.2 17.4 2.5 15.3 1.8 13.4 2.9 11.4 1.8 9.4 2.7Z"
      />
      <path
        className="light-crease"
        d="M10.2-1.2 12 0 10.2 1.2M13.8-1.3 15.6 0 13.8 1.3M17.2-1 18.6 0 17.2 1"
      />
    </>
  );
}

function HarvestAir({ intensity }: SeasonalArtProps) {
  return (
    <span className="light-art light-air">
      <Figure className="light-field" viewBox="0 0 600 90" stretch>
        <path d="M0 34Q150 6 310 30T600 18M0 52Q170 22 330 46T600 36M0 72Q190 40 350 64T600 56M60 90Q170 58 300 54M230 90Q300 66 390 60M410 90Q440 72 520 58" />
      </Figure>
      <span className="light-sky">
        <Figure className="light-geese" viewBox="0 0 74 40">
          <path d="M66 20q-4-4-7-2 3 0 4 3-3 1-4 4 4 0 7-5ZM54 13q-4-4-7-2 3 0 4 3M43 8q-4-4-7-2 3 0 4 3M30 4q-4-4-7-2 3 0 4 3M53 27q-4-3-7-1 3 0 4 3M41 32q-4-3-7-1 3 0 4 3M28 36q-4-3-7-1 3 0 4 3M15 38q-4-3-7-1 3 0 4 3" />
        </Figure>
      </span>
      {particles(intensity, 24).map((index) => {
        const near = index % 3;
        return (
          <span
            key={index}
            className="light-drift light-fall"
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

/** Starts and ends outside the motif, so repeats join without a seam. */
const ropeStrands = particles(1, 10);

function HarvestMotif() {
  return (
    <>
      <path
        className="light-grain light-contour"
        d={`M-12 9.4V6.8${"q3-1.8 6 0t6 0".repeat(ropeStrands.length)}V9.4`}
      />
      <path
        className="light-crease"
        d={ropeStrands
          .map((strand) => `M${strand * 12 - 10.4} 8.8l3-2.4m3.4 2.6 3-2`)
          .join("")}
      />
      <g transform="translate(43 6) rotate(191)">
        <BoldEar />
      </g>
      <g transform="translate(53 6) rotate(-11)">
        <BoldEar />
      </g>
      <path
        className="light-russet light-contour"
        d="M48 2.2C45 .8 42 2.4 42 5.4 42 8 45 9 48 9S54 8 54 5.4C54 2.4 51 .8 48 2.2Z"
      />
      <path
        className="light-crease"
        d="M48 2.4V9M45.4 2.4Q43.8 5.6 45.6 8.6M50.6 2.4Q52.2 5.6 50.4 8.6"
      />
      <path className="light-stalk-end" d="M48 2.2 48.5.7 50 .8" />
      <path
        className="light-russet light-contour"
        d="M9 3.4C6.8 2 4.8 3.4 5 5.6 5.2 7.8 7.2 9.2 9 8.4 10.8 9.2 12.8 7.8 13 5.6 13.2 3.4 11.2 2 9 3.4Z"
      />
      <path className="light-leaf" d="M9 3.4Q9.2.8 12.4.8 12 3.2 9 3.4Z" />
      <path
        className="light-leaf light-contour"
        d="M84 8.4C82.6 5.4 84.6 2.4 89.4 2 90 5.8 88 8.6 84 8.4Z"
      />
      <path className="light-crease" d="M84.4 8Q86.4 5.6 88.4 3.4" />
    </>
  );
}

function PlaitMotif() {
  return (
    <>
      {[4, 12].map((x, strand) => (
        <ellipse
          key={x}
          className="light-grain light-contour"
          rx="5.4"
          ry="2.2"
          transform={`translate(${x} 5.5) rotate(${strand % 2 ? 32 : -32})`}
        />
      ))}
      <path className="light-crease" d="M1.4 4 6.4 7M9.6 7 14.6 4" />
    </>
  );
}

function StubbleMotif() {
  return (
    <>
      <path
        className="light-stubble"
        d="M12 9 9.6 3.6M12.4 9 13 1.8M12.8 9 16 4.4M38 9 35.6 4.6M38.4 9 38.8 2.6M38.8 9 41.6 3.8M96 9 93.4 3.8M96.4 9 96.8 1.8M96.8 9 100 4.8"
      />
      <g transform="translate(55 6.4) rotate(-7)">
        <BoldEar />
      </g>
      <ellipse
        className="light-grain light-contour"
        cx="83"
        cy="7.6"
        rx="2"
        ry="1.2"
      />
    </>
  );
}

function HarvestAvatar() {
  return (
    <span className="light-art light-frame light-harvest-frame">
      <Figure viewBox="0 0 32 32">
        <g transform="translate(6.6 26) rotate(-92) scale(.78)">
          <BoldEar />
        </g>
        <g transform="translate(6 25.8) rotate(3) scale(.78)">
          <BoldEar />
        </g>
        <path
          className="light-russet light-contour"
          d="M6.8 25 4.6 23 4.4 26.2ZM6.8 25 8.8 27.4 5.6 27.8Z"
        />
        <circle
          className="light-russet light-contour"
          cx="6.8"
          cy="25"
          r="1.3"
        />
      </Figure>
    </span>
  );
}

function SheafEmblem() {
  return (
    <Emblem>
      <path
        className="light-grain light-contour"
        d="M11 16.6 5.6 25.2H18.4L13 16.6Z"
      />
      <path
        className="light-crease"
        d="M11.4 18.6 9 24.6M12.6 18.6 13.6 24.6"
      />
      {[-58, 58, -29, 29, 0].map((angle) => (
        <g
          key={angle}
          className="light-sheaf"
          transform={`translate(12.4 17) rotate(${angle - 90}) scale(.62)`}
        >
          <BoldEar />
        </g>
      ))}
      <path className="light-russet light-contour" d="M9.8 15.4H14.6V18H9.8Z" />
      <path
        className="light-russet light-contour"
        d="M20.4 18C17.6 16.2 15.2 18 15.5 20.8 15.8 23.8 18.2 25.9 20.4 24.8 22.6 25.9 25 23.8 25.3 20.8 25.6 18 23.2 16.2 20.4 18Z"
      />
      <path className="light-stalk-end" d="M20.4 18V15.4" />
      <path
        className="light-leaf light-contour"
        d="M20.6 16.6Q21.4 13.8 25 14 24.4 16.8 20.6 16.6Z"
      />
    </Emblem>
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
    <Stage scene="mouse">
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
    <Stage scene="scarecrow">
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
      <g className="light-theft">
        <g transform="translate(22 6.8) scale(.8)">
          <path
            className="light-hat light-contour"
            d="M103 14Q106 12.6 106.6 12.4L108 7.4Q110 6.2 112.4 7.6L113.6 12.4Q115 12.8 117 14 110 15.4 103 14Z"
          />
        </g>
        <g className="light-crow">
          <g transform="scale(.86)">
            <g className="light-crow-body">
              <path className="light-crow-leg" d="M-.4-1.8V0M2.4-1.8V0" />
              <path d="M-5-4.4-14-2.6-13.4-.4-3-1Z" />
              <path d="M-8-2.4C-6-7-1-7.8 2.4-8 4.2-10.8 8.4-10.2 8.8-7.2L13.2-5.8 8.6-4.8C7.6-2-1.6.2-8-2.4Z" />
              <path
                className="light-crow-folded"
                d="M-9.6-2.2C-6-6.6-1-7 2.6-5.8 1-2.6-4-1.2-9.6-2.2Z"
              />
              <g transform="translate(0 -5)">
                <g className="light-crow-open">
                  <path
                    className="light-flap"
                    d="M3.4.6C2-4-2-7-9-8.4L-7.8-5.8-11-5.4-8.6-3.2-10.6-2-3.4 1.8Z"
                  />
                </g>
              </g>
              <circle className="light-crow-eye" cx="5.9" cy="-7.4" r=".9" />
            </g>
          </g>
        </g>
      </g>
    </Stage>
  );
}

const harvest: SeasonalVisuals = {
  Atmosphere: HarvestAir,
  ornaments: {
    composer: run("composer", 104, StubbleMotif),
    "sidebar-rim": run("sidebar", 96, HarvestMotif),
    "chat-rim": run("chat", 96, HarvestMotif),
    avatar: HarvestAvatar,
    "toast-rim": run("toast", 16, PlaitMotif),
    "toast-emblem": SheafEmblem,
  },
  scenes: [
    { id: "harvest-mouse", durationMs: sceneDurations.mouse, Art: MouseScene },
    {
      id: "harvest-scarecrow",
      durationMs: sceneDurations.scarecrow,
      Art: ScarecrowScene,
    },
  ],
};

// Flock lantern festival: folded paper birds bring light over still water.

/** Open-bottomed sky lantern, 16 by 19, resting on its rim at the origin. */
function SkyLantern({ kindle }: { kindle?: string }) {
  return (
    <>
      <path
        className="light-paper light-contour"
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
        <path className="light-fold-dark light-fold" d="M1-1 5-10-3 0Z" />
      </g>
      <path className="light-fold-mid light-fold" d="M-11-3-3-1 4-1.6 1 3Z" />
      <path className="light-fold-light light-fold" d="M4-1.6 7.4-5 1 3Z" />
      <path className="light-fold-dark light-fold" d="M7.4-5 11.4-3 6.4-3.6Z" />
      <g className="light-flap">
        <path className="light-fold-light light-fold" d="M3-1-7-10-3 .4Z" />
        <path className="light-fold-mid light-fold" d="M-7-10-6-2-3 .4Z" />
      </g>
    </>
  );
}

/** Round paper lantern standing on its rim at the origin, 8.6 by 8.4. */
function RoundLantern() {
  return (
    <>
      <path
        className="light-glow light-contour"
        d="M-1.8-1.4C-5.1-1.8-5.1-6.4-1.8-6.8H1.8C5.1-6.4 5.1-1.8 1.8-1.4Z"
      />
      <ellipse className="light-core" cy="-4.1" rx="2" ry="1.9" />
      <path
        className="light-cap"
        d="M-.5-8.4H.5V-7.8H2V-6.5H-2V-7.8H-.5ZM-2-1.7H2V.2H-2Z"
      />
    </>
  );
}

/** Folded paper bird at rest, facing +x with its base at the origin. */
function RestingBird() {
  return (
    <>
      <path
        className="light-fold-dark light-fold"
        d="M-9-5.6-2-3.8 1 .2H-3.6Z"
      />
      <path
        className="light-fold-mid light-fold"
        d="M.6.2 2-4.6 4.4-8 5.8-5.4Z"
      />
      <path
        className="light-fold-light light-fold"
        d="M-6-7.8 2.4-4.4.8.2-2.8-1Z"
      />
      <path
        className="light-fold-dark light-fold"
        d="M4.4-8 8.6-5.8 5.4-5.4Z"
      />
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
            className="light-drift light-rise"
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

/** Birds and lanterns stand on the edge, each lantern in its own light. */
function RoostMotif() {
  return (
    <>
      <path
        className="light-pool-rest"
        d="M-1 9.4Q16.5 5.8 34 9.4ZM72 9.4Q82.5 6.6 93 9.4Z"
      />
      <g transform="translate(13.5 8.8)">
        <RoundLantern />
      </g>
      <g transform="translate(25.5 8.8) scale(.74)">
        <RoundLantern />
      </g>
      <g transform="translate(48.5 8.8)">
        <RestingBird />
      </g>
      <g transform="translate(66.5 8.8) scale(-.76 .76)">
        <RestingBird />
      </g>
      <g transform="translate(82.5 8.8) scale(.88)">
        <RoundLantern />
      </g>
    </>
  );
}

function GarlandMotif() {
  return (
    <>
      <path
        className="light-cap"
        d="M0 9.4V.2H1.2V.6Q60 3.4 118.8.6V.2H120V9.4H118.8V1.8Q60 3.5 1.2 1.8V9.4Z"
      />
      {[24, 60, 96].map((x, index) => (
        <g
          key={x}
          transform={`translate(${x} ${index === 1 ? 8 : 7.6}) scale(.68)`}
        >
          <RoundLantern />
        </g>
      ))}
    </>
  );
}

/** A lit paper boat rides each pair of waves. */
function WaterMotif() {
  return (
    <>
      <path
        className="light-fold-dark"
        d="M-10.25 9.4V6.4q5.125-2.8 10.25 0t10.25 0t10.25 0t10.25 0t10.25 0t10.25 0t10.25 0t10.25 0t10.25 0t10.25 0V9.4Z"
      />
      <g transform="translate(41 6.4) scale(.68)">
        <RoundLantern />
      </g>
      <path
        className="light-fold-light light-fold"
        d="M31 4.6 37.4 5.8H44.6L51 4.6 47 9H35Z"
      />
      <path
        className="light-fold-mid light-fold"
        d="M-15 10V8.2q5.125-2.4 10.25 0t10.25 0t10.25 0t10.25 0t10.25 0t10.25 0t10.25 0t10.25 0t10.25 0t10.25 0t10.25 0V10Z"
      />
    </>
  );
}

function LanternAvatar() {
  return (
    <span className="light-art light-frame light-lantern-frame">
      <Figure viewBox="0 0 32 32">
        <path className="light-cord" d="M24 2.6V4.4" />
        <g className="light-breathe" transform="translate(24 9.8) scale(.7)">
          <RoundLantern />
        </g>
        <g transform="translate(10 28.2) scale(.66)">
          <RestingBird />
        </g>
      </Figure>
    </span>
  );
}

function LanternEmblem() {
  return (
    <Emblem>
      <path
        className="light-emblem-cord"
        d="M14 5V2.4M14 22v3.6M11.4 22v2.4M16.6 22v2.4"
      />
      <path
        className="light-glow light-contour"
        d="M10 5.6C1.6 7.4 1.6 18.6 10 20.6H18C26.4 18.6 26.4 7.4 18 5.6Z"
      />
      <ellipse className="light-core" cx="14" cy="13.4" rx="5" ry="5.8" />
      <path
        className="light-flame"
        d="M14 9.4Q17.4 13.6 14 16.8 10.6 13.6 14 9.4Z"
      />
      <path
        className="light-crease"
        d="M10.4 6Q5.4 13 10.4 20.4M17.6 6Q22.6 13 17.6 20.4"
      />
      <path className="light-cap" d="M9 4.2H19V6.4H9ZM9 19.8H19V22.2H9Z" />
    </Emblem>
  );
}

const kindled = [38, 88, 138];

function KindlingScene() {
  return (
    <Stage scene="kindling">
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
        <circle
          className="light-flame light-contour"
          cx="-2.6"
          cy=".5"
          r="1.5"
        />
      </g>
    </Stage>
  );
}

function RelayScene() {
  return (
    <Stage scene="relay">
      <g className="light-relay">
        <path className="light-cord" d="M11 9C28 21 70 21 86 9" />
        {[27, 48, 69].map((x, index) => (
          <g key={x} transform={`translate(${x} ${index === 1 ? 17.6 : 15.4})`}>
            <g
              className="light-swing"
              style={{ "--light-delay": `${-index * 0.6}s` } as ArtVariables}
            >
              <path
                className="light-glow light-contour"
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
        <g className="light-straggler">
          <g className="light-bob">
            <g transform="scale(.7)">
              <PaperBird />
            </g>
            <path className="light-cord" d="M4-1V4" />
            <g transform="translate(4 11.4) scale(.9)">
              <RoundLantern />
            </g>
          </g>
        </g>
      </g>
    </Stage>
  );
}

const lanternFestival: SeasonalVisuals = {
  Atmosphere: LanternAir,
  ornaments: {
    composer: run("composer", 120, GarlandMotif),
    "sidebar-rim": run("sidebar", 96, RoostMotif),
    "chat-rim": run("chat", 96, RoostMotif),
    avatar: LanternAvatar,
    "toast-rim": run("toast", 82, WaterMotif),
    "toast-emblem": LanternEmblem,
  },
  scenes: [
    {
      id: "lantern-kindling",
      durationMs: sceneDurations.kindling,
      Art: KindlingScene,
    },
    { id: "lantern-relay", durationMs: sceneDurations.relay, Art: RelayScene },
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
      <span className="light-sky">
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
      </span>
      {particles(intensity, 24).map((index) => {
        const near = index % 3;
        return (
          <span
            key={index}
            className="light-drift light-fall"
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
    <span className="light-art light-composer light-lunar-trim">
      <span className="light-fret" />
      <span className="light-fret light-fret-end" />
      <Figure className="light-spray" viewBox="0 0 92 9">
        <path
          className="light-branch"
          d="M1 8.4C16 8.4 24 6.4 38 6.2S66 7.2 91 3.6M30 6.8Q34 3.4 40 2.6M62 6.6Q68 7.6 74 8.2"
        />
        {[
          { x: 22, y: 4.6, size: 0.92 },
          { x: 43, y: 4.4, size: 0.8 },
          { x: 58, y: 4.6, size: 0.96 },
          { x: 78, y: 4.6, size: 0.84 },
        ].map(({ x, y, size }) => (
          <g key={x} transform={`translate(${x} ${y}) scale(${size})`}>
            <PlumBlossom />
          </g>
        ))}
        <circle className="light-plum" cx="90" cy="3.6" r="1.4" />
      </Figure>
    </span>
  );
}

/** Red paper-cut clouds and gold ingots on a gilt rail. */
function PaperCutMotif() {
  return (
    <>
      <path className="light-gilt" d="M0 7.4H32V9.4H0Z" />
      <path
        className="light-red light-contour-red"
        d="M3 8.4C.6 8.4.6 4.8 3.2 4.6 3 1.4 7.4.2 10 2.2 12.6.2 17 1.4 16.8 4.6 19.4 4.8 19.4 8.4 17 8.4Z"
      />
      <path
        className="light-cut-line"
        d="M5 6.6Q5 4 7.4 4.4M15 6.6Q15 4 12.6 4.4M10 4V6.8"
      />
      <path
        className="light-gilt light-contour"
        d="M20.4 3.6C21.2 5.4 22.8 5.6 23.4 5 23.8 2.4 27.4 2.4 27.8 5 28.4 5.6 30 5.4 30.8 3.6 31.2 6.8 29.6 8.6 27.6 8.6H23.6C21.6 8.6 20 6.8 20.4 3.6Z"
      />
    </>
  );
}

const cordWidth = 35.5;
const cordStrands = particles(1, 6).map(
  (strand) => ((strand + 0.5) * cordWidth) / 6,
);

function CordMotif() {
  return (
    <>
      {cordStrands.map((x) => (
        <ellipse
          key={x}
          className="light-gilt light-contour"
          rx="4"
          ry="1.9"
          transform={`translate(${x} 6.3) rotate(-28)`}
        />
      ))}
      <path
        className="light-red light-contour-red"
        d="M17.75.5 22.75 4.8 17.75 9.2 12.75 4.8Z"
      />
      <path
        className="light-cut-line"
        d="M15.35 4.8 17.75 2.7 20.15 4.8 17.75 6.9Z"
      />
    </>
  );
}

function LunarAvatar() {
  return (
    <span className="light-art light-frame light-lunar-frame">
      <Figure viewBox="0 0 32 32">
        <path
          className="light-gilt-line"
          d="M5.4 13V5.4H13V8H8V10M26.6 19V26.6H19V24H24V22"
        />
        <path
          className="light-branch"
          d="M27.8 14Q27.4 10 24.4 7.2 21.4 5.2 18 4.6"
        />
        <g transform="translate(24.4 7) scale(.9)">
          <PlumBlossom />
        </g>
        <circle className="light-plum" cx="18.4" cy="4.7" r="1.4" />
        <circle className="light-plum" cx="27.7" cy="13.4" r="1.3" />
      </Figure>
    </span>
  );
}

const knotLoops =
  "M14 5C10.8 1.6 17.2 1.6 14 5M10.4 8.4C-.4 2.8-.4 18.2 10.4 12.6M17.6 8.4C28.4 2.8 28.4 18.2 17.6 12.6";

function KnotEmblem() {
  return (
    <Emblem>
      <g className="light-knot">
        <path className="light-knot-edge" d={knotLoops} />
        <path d={knotLoops} />
      </g>
      <path
        className="light-red light-contour-red"
        d="M11.8 19H16.2L17.2 26.2H10.8Z"
      />
      <path
        className="light-cut-line"
        d="M13 21.4 12.7 25.4M15 21.4 15.3 25.4"
      />
      <path
        className="light-red light-contour-red"
        d="M14 3.4 21.2 10.5 14 17.6 6.8 10.5Z"
      />
      <path
        className="light-knot-gilt"
        d="M12 8.5 16 12.5M16 8.5 12 12.5M14 6.6 17.9 10.5 14 14.4 10.1 10.5Z"
      />
      <path className="light-gilt light-contour" d="M11.4 17H16.6V19.8H11.4Z" />
    </Emblem>
  );
}

/** Coils taper towards the tail and overlap at every phase of the wave. */
const coils = Array.from({ length: 12 }, (_, index) => {
  const taper = (place: number) => 1 - Math.max(0, place - 6) * 0.08;
  let offset = 0;
  for (let place = 1; place <= index + 1; place++) offset += 7.4 * taper(place);
  return { place: index + 1, size: taper(index + 1), offset };
}).reverse();
const tail = coils[0];

function coilDelay(place: number): ArtVariables {
  return { "--light-delay": `${-3 + place * 0.12}s` };
}

function DragonScene() {
  return (
    <Stage scene="dragon">
      <g className="light-dragon">
        <g transform={`translate(${-tail.offset} 18)`}>
          <g className="light-coil" style={coilDelay(tail.place)}>
            <path
              className="light-gilt"
              d="M1-1.6C-6-2-9-8-17-8-13.4-4.4-14.4-3-19-1.6-14.4 0-14.4 2.4-18 6-10.4 7-6 3-1 2Z"
            />
          </g>
        </g>
        {coils.map(({ place, size, offset }) => (
          <g key={place} transform={`translate(${-offset} 18)`}>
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
        ))}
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
    <Stage scene="plum">
      <path
        className="light-branch light-hook"
        pathLength="1"
        d="M20 3.4 38 1.8"
      />
      <path
        className="light-gilt-line light-fuse"
        d="M30 2.4V33.9"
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
      {[sparks[1], sparks[3]].map(({ x, y }, index) => (
        <g key={x} transform={`translate(${x} ${y})`}>
          <ellipse
            className="light-plum light-petal"
            rx="2"
            ry="1.4"
            style={{ "--light-turn": index } as ArtVariables}
          />
        </g>
      ))}
      <circle className="light-fuse-spark" cx="30" r="1.7" />
    </Stage>
  );
}

const lunarNewYear: SeasonalVisuals = {
  Atmosphere: LunarAir,
  ornaments: {
    composer: LunarComposer,
    "sidebar-rim": run("sidebar", 32, PaperCutMotif),
    "chat-rim": run("chat", 32, PaperCutMotif),
    avatar: LunarAvatar,
    "toast-rim": run("toast", cordWidth, CordMotif),
    "toast-emblem": KnotEmblem,
  },
  scenes: [
    { id: "lunar-dragon", durationMs: sceneDurations.dragon, Art: DragonScene },
    { id: "lunar-plum", durationMs: sceneDurations.plum, Art: PlumScene },
  ],
};

export const light = {
  harvest: () => harvest,
  "flock-lantern-festival": () => lanternFestival,
  "lunar-new-year": () => lunarNewYear,
} satisfies Partial<Record<SeasonalEventId, SeasonalVisualTheme>>;
