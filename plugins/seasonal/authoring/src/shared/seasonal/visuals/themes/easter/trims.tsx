// The small paper on the app's edges: turf with eggs that somebody has hidden, a
// burrow on the sidebar, eggs on ribbons, a shell for a vase, the toast, the avatar.
import type { ReactNode } from "react";
import {
  arch,
  Cast,
  type CastProps,
  curve,
  disc,
  Emblem,
  Firelight,
  Fold,
  type Folded,
  Glow,
  Hang,
  Hanging,
  Line,
  leaf,
  Mat,
  Paper,
  Pivot,
  type Point,
  Rim,
  Sheet,
  Stand,
  ToastTint,
} from "../../kit";
import { around, type Egg, type EggPlace, egg } from "./egg";
import { rosette } from "./lantern";
import { PaintedEgg, type PaintedEggProps } from "./painted";
import { type Blade, Primrose, Tuft, turf } from "./plants";

const PAPER = "easter-paper";
const whole = ({ lit, shade }: Folded) => lit + shade;

/** Ground on an edge: its foot fills the last row, and both ends run out flat. */
const Turf = ({
  tone = "sod",
  crest,
  tall,
  seed,
}: {
  tone?: "sod" | "sod-far";
  crest: readonly Point[];
  tall: number;
  seed: string;
}) => (
  <Cast step={1}>
    <Sheet
      tone={tone}
      edge={0.4}
      d={turf(crest, 1, { tall, step: 3.8, lean: -0.3, seed })}
    />
  </Cast>
);

/** An egg in the grass. Its foot stands on the last row of the edge. */
const Hidden = (painted: Omit<PaintedEggProps, "step" | "y">) => (
  <PaintedEgg {...painted} y={0.8 - painted.height * 0.42} step={1} />
);

/** What stands on an edge and gives way to the wind: a Paper that grows up from its foot
 * at 0 0. `sway` is large enough for its tip to be seen moving. */
const Swaying = ({
  x,
  y = 1,
  swing = 5,
  sway,
  box,
  children,
}: {
  x: number;
  y?: number;
  swing?: number;
  sway: number;
  box: string;
  children: ReactNode;
}) => (
  <Hanging x={x} y={y} thread={0} swing={swing} sway={sway}>
    <Paper viewBox={box}>{children}</Paper>
  </Hanging>
);

/** Twigs of willow that somebody has stuck into the ground: `[lean, height]`. */
const Rods = ({
  of,
}: {
  of: readonly (readonly [lean: number, height: number])[];
}) => (
  <Cast step={1}>
    {of.map(([lean, height]) => {
      const at = (share: number): Point => [
        lean * share ** 1.5,
        -height * share,
      ];
      return (
        <g key={lean}>
          <Line tone="bark" width={0.8} d={curve([at(0), at(0.5), at(1)])} />
          {[0.4, 0.6, 0.8, 1].map((share, bud) => {
            const [bx, by] = at(share);
            return (
              <Fold
                key={share}
                tone="silver"
                edge={0.3}
                {...leaf({
                  x: bx,
                  y: by + 0.6,
                  turn: lean * 2.4 + (share === 1 ? 0 : bud % 2 ? 34 : -34),
                  length: 4.2,
                  width: 2.6,
                  belly: 0.48,
                })}
              />
            );
          })}
        </g>
      );
    })}
  </Cast>
);

/** Two leaves and a flower, for a place of 12 px. */
const SmallPrimrose = ({
  x,
  y,
  r = 4.6,
  turn = 0,
}: {
  x: number;
  y: number;
  r?: number;
  turn?: number;
}) => (
  <>
    <Cast step={1}>
      {[-74, 70].map((side) => (
        <Fold
          key={side}
          tone="herb"
          edge={0.4}
          {...leaf({
            x,
            y: y + r * 0.7,
            turn: side,
            length: r * 2,
            width: r * 0.95,
            belly: 0.58,
          })}
        />
      ))}
    </Cast>
    <Primrose x={x} y={y} r={r} turn={turn} step={1} />
  </>
);

const blades = (
  ...of: readonly (readonly [
    dx: number,
    turn: number,
    length: number,
    bend: number,
  ])[]
): Blade[] =>
  of.map(([dx, turn, length, bend]) => [
    dx,
    0,
    turn,
    length,
    Math.max(2.2, length * 0.17),
    bend,
  ]);

export const ChatRim = () => (
  <Rim className={PAPER}>
    <Stand
      width={330}
      life={
        <Swaying x={33} sway={5} box="-13 -19 28 20">
          <Tuft
            step={1}
            blades={blades(
              [-2, -30, 15, -36],
              [0, -8, 18, -18],
              [3, 16, 15, 30],
              [5, 40, 11, 34],
            )}
          />
        </Swaying>
      }
    >
      <Turf
        tone="sod-far"
        seed="chat far"
        tall={5}
        crest={[
          [2, 1],
          [22, -2.4],
          [70, -4.6],
          [130, -3.2],
          [200, -1.6],
          [324, 1],
        ]}
      />
    </Stand>
    <Stand
      width={330}
      life={
        <Swaying x={121} y={-1} sway={9} box="-14 -11 26 12">
          <SmallPrimrose x={-4} y={-4.4} turn={10} />
          <SmallPrimrose x={6} y={-2.2} r={3.8} turn={-18} />
        </Swaying>
      }
    >
      <Hidden tone="sky" pattern="garland" x={57} height={14.8} turn={-19} />
      <Hidden tone="rose" pattern="cracks" x={71} height={17.4} turn={6} />
      <Hidden
        tone="butter"
        pattern="net"
        paper="rose"
        accent="shell"
        x={94}
        height={14}
        turn={43}
      />
      <Turf
        seed="chat near"
        tall={5.6}
        crest={[
          [10, 1],
          [30, -1.6],
          [80, -2.2],
          [120, -2.4],
          [190, -0.6],
          [286, 1],
        ]}
      />
      <Hidden tone="violet" pattern="beads" x={214} height={11} turn={-22} />
      <Turf
        seed="chat end"
        tall={4}
        crest={[
          [196, 1],
          [214, -0.2],
          [240, 1],
        ]}
      />
    </Stand>
    <Stand
      side="right"
      width={150}
      life={
        <Swaying x={96} sway={6} box="-13 -17 26 18">
          <Tuft
            step={1}
            blades={blades(
              [-3, -36, 12, -32],
              [0, -10, 16, -20],
              [3, 14, 13, 30],
            )}
          />
        </Swaying>
      }
    >
      <Turf
        tone="sod-far"
        seed="answer far"
        tall={4.6}
        crest={[
          [0, 1],
          [60, -2.4],
          [104, -3.4],
          [150, 1],
        ]}
      />
    </Stand>
    <Stand side="right" width={150}>
      <Hidden tone="violet" pattern="daisies" x={80} height={16} turn={-14} />
      <Turf
        seed="answer near"
        tall={4.6}
        crest={[
          [22, 1],
          [74, -1.4],
          [104, -1.8],
          [138, 1],
        ]}
      />
    </Stand>
  </Rim>
);

/** An egg of ten px on its ribbon. */
const Charm = ({
  x,
  thread,
  height,
  swing,
  sway,
  ...painted
}: {
  x: number;
  thread: number;
  swing: number;
  sway: number;
} & Pick<PaintedEggProps, "tone" | "pattern" | "height" | "paper">) => (
  <Hanging x={x} thread={thread} tone="ribbon" swing={-swing} sway={sway}>
    <Paper viewBox={`-7 -2 14 ${height + 4}`}>
      <PaintedEgg {...painted} height={height} y={height * 0.58} step={1} />
      <Cast step={1}>
        {[-1, 1].map((side) => (
          <Sheet
            key={side}
            tone="ribbon"
            edge={0.3}
            d={whole(
              leaf({ turn: side * 98, length: 4.4, width: 3, belly: 0.62 }),
            )}
          />
        ))}
      </Cast>
    </Paper>
  </Hanging>
);

export const ChatHang = () => (
  <Hang className={PAPER}>
    <Charm
      x={150}
      thread={2.8}
      swing={5}
      sway={6.4}
      height={11.4}
      tone="butter"
      pattern="band"
      paper="rose"
    />
    <Charm
      x={164}
      thread={6}
      swing={7}
      sway={5.6}
      height={8.6}
      tone="sky"
      pattern="band"
    />
  </Hang>
);

const burrow = arch({ x: 47, base: 1, width: 15, height: 11.4 });

export const SidebarRim = () => (
  <Rim className={PAPER}>
    <Stand
      width={220}
      life={
        <>
          <Swaying x={148} sway={5.4} box="-9 -21 22 22">
            <Rods
              of={[
                [-5, 13],
                [1, 17],
                [7, 11.5],
              ]}
            />
          </Swaying>
          <Swaying x={69} sway={6} box="-11 -16 24 17">
            <Tuft
              step={1}
              blades={blades(
                [-2, -26, 13, -34],
                [0, 4, 15, 12],
                [3, 30, 11, 34],
              )}
            />
          </Swaying>
        </>
      }
    >
      <Turf
        tone="sod-far"
        seed="side far"
        tall={3.6}
        crest={[
          [0, 1],
          [22, -7],
          [46, -13],
          [76, -8],
          [116, -3],
          [168, -1.4],
          [218, 1],
        ]}
      />
    </Stand>
    <Stand width={220}>
      <Sheet tone="burrow" edge={0} d={burrow} />
      <Hidden tone="rose" pattern="cracks" x={48} height={11} turn={-15} />
      <Hidden
        tone="butter"
        pattern="beads"
        paper="rose"
        x={88}
        height={14}
        turn={18}
      />
      <Turf
        seed="side near"
        tall={4.4}
        crest={[
          [0, 1],
          [16, -1.4],
          [34, -1.2],
          [40, 0],
          [54, 0],
          [62, -1.8],
          [110, -1.8],
          [150, -0.6],
          [204, 1],
        ]}
      />
      <SmallPrimrose x={24} y={-6} r={4} turn={12} />
    </Stand>
    <Stand
      side="right"
      width={128}
      life={
        <Swaying x={86} sway={5.4} box="-10 -21 22 22">
          <Rods
            of={[
              [-6, 11],
              [0.6, 16.5],
              [6, 13],
            ]}
          />
        </Swaying>
      }
    >
      <Turf
        tone="sod-far"
        seed="side answer"
        tall={4}
        crest={[
          [0, 1],
          [52, -2],
          [92, -3],
          [128, 1],
        ]}
      />
    </Stand>
    <Stand side="right" width={128}>
      <Turf
        seed="side answer near"
        tall={3.8}
        crest={[
          [20, 1],
          [72, -0.8],
          [100, -1.2],
          [124, 1],
        ]}
      />
    </Stand>
  </Rim>
);

/** How far the light reaches in a small lantern: its middle and its radius. */
const lightOf = ({ x = 0, y = 0, height }: EggPlace) =>
  [x, y + height * 0.047, height * 0.57] as const;

/** The lamp of the picture in small: the same light, and only a few large holes. */
function SmallLantern({
  place,
  shell,
  holes,
  tone = "light",
  step,
}: {
  place: EggPlace;
  shell: Egg;
  holes: string;
  /** What is in the holes. `light-low` waits for a light that lives over it. */
  tone?: "light" | "light-low";
  step: CastProps["step"];
}) {
  const { x = 0, y = 0, height } = place;
  const light = lightOf(place);
  const heart = [x, y + height * 0.07, height * 0.43] as const;
  return (
    <>
      <Cast step={step}>
        <Sheet tone="lantern" edge={0.6} lamp={light} d={shell.shell} />
        <Sheet tone="lantern-heart" edge={0} lamp={heart} d={shell.shell} />
      </Cast>
      <Sheet tone={tone} edge={0} lamp={light} d={holes} />
    </>
  );
}

const LAMPLET = { x: 39, y: -7.2, height: 18, turn: 9 } as const;
const lamplet = egg(LAMPLET);
const lampletHoles = lamplet.wrap(
  [
    around(lamplet, 2.9, (x) =>
      whole(leaf({ x, y: -5.6, length: 2.9, width: 1.6, belly: 0.45 })),
    ),
    rosette([0, -0.3], 6, [0.9, 4], 2),
    ...[-1, 1].map((side) =>
      whole(leaf({ x: 0, y: 6.2, turn: side * 50, length: 3.6, width: 1.7 })),
    ),
  ].join(""),
);

/** Half a shell with its broken edge, which is a vase now. */
const VASE = egg({ x: 19, y: -7, height: 21, width: 17 });
const broken = (() => {
  const teeth = Array.from({ length: 9 }, (_, index): Point => {
    const x = -8.5 + index * 2.125;
    return [x, (index % 2 ? -4.6 : -1.4) + Math.abs(x) * 0.1];
  });
  const rim = teeth
    .map(([x, y]) => `${(19 + x).toFixed(2)} ${(y - 8.2).toFixed(2)}`)
    .join("L");
  return `M${rim}C27.6 -2.6 23.4 1 19 1C14.6 1 10.4 -2.6 10.5 -9.6Z`;
})();

/** The left wing of the composer. The scenes draw it once more in front of their
 * puppets, so it brings its own colours. */
export const ComposerWing = () => (
  <Rim className={PAPER}>
    <Pivot x={LAMPLET.x + 3} y={5} className="easter-lamplight">
      <Glow
        color="var(--easter-halo)"
        x={0}
        y={0}
        size={[100, 48]}
        strength={1}
      />
      <Firelight flame="small lantern">
        <Glow
          color="var(--easter-ember)"
          x={0}
          y={0}
          size={[76, 46]}
          strength={1}
        />
      </Firelight>
    </Pivot>
    <Stand
      width={300}
      life={
        <Swaying x={19} y={-9} sway={5} box="-13 -18 26 19">
          <Tuft
            step={1}
            blades={[
              [-3, 0, -26, 14, 2.6, -34],
              [-1, 0, -6, 17, 2.8, -14],
              [2, 0, 14, 14.5, 2.6, 24],
              [4, 0, 34, 10, 2.4, 30],
            ]}
          />
          <Primrose x={7.4} y={-6} r={3.9} turn={8} step={1} />
          <Primrose x={-5.4} y={-5.2} r={3.3} turn={-20} step={1} />
        </Swaying>
      }
    >
      <Turf
        tone="sod-far"
        seed="wing far"
        tall={3}
        crest={[
          [0, 1],
          [12, -2.6],
          [40, -3],
          [90, -1.6],
          [200, -0.8],
          [298, 1],
        ]}
      />
    </Stand>
    <Stand
      width={300}
      life={
        <Firelight flame="small lantern">
          <Paper viewBox="30 -18 18 20">
            <Sheet
              tone="light"
              edge={0}
              lamp={lightOf(LAMPLET)}
              d={lampletHoles}
            />
          </Paper>
        </Firelight>
      }
    >
      <Cast step={2}>
        <Sheet tone="shell" d={broken} />
        <Sheet
          tone="sky"
          edge={0}
          d={VASE.wrap(around(VASE, 4.6, (x) => disc(x, 2.6, 1.05)))}
        />
        <Sheet
          tone="rose"
          edge={0}
          d={VASE.wrap(around(VASE, 4.6, (x) => disc(x, 5.2, 0.8), 0.5))}
        />
      </Cast>
      <SmallLantern
        place={LAMPLET}
        shell={lamplet}
        holes={lampletHoles}
        tone="light-low"
        step={1}
      />
    </Stand>
    <Stand width={300}>
      <Turf
        seed="wing near"
        tall={3}
        crest={[
          [2, 1],
          [16, -1],
          [48, -1.4],
          [110, -0.6],
          [180, -0.8],
          [270, 1],
        ]}
      />
    </Stand>
  </Rim>
);

export const Composer = () => (
  <>
    <ComposerWing />
    <Rim className={PAPER}>
      <Stand
        side="right"
        width={190}
        life={
          <Swaying x={134} sway={6.4} box="-12 -16 24 17">
            <Tuft
              step={1}
              blades={blades(
                [-3, -34, 11, -32],
                [0, -8, 14, -16],
                [3, 18, 11, 30],
              )}
            />
          </Swaying>
        }
      >
        <Turf
          tone="sod-far"
          seed="right far"
          tall={4}
          crest={[
            [0, 1],
            [90, -1],
            [140, -2.8],
            [190, 1],
          ]}
        />
        <Hidden tone="sky" pattern="cracks" x={150} height={15} turn={15} />
      </Stand>
      <Stand side="right" width={190}>
        <Turf
          seed="right near"
          tall={4}
          crest={[
            [40, 1],
            [120, -1],
            [160, -1.6],
            [186, 1],
          ]}
        />
        <SmallPrimrose x={121} y={-4} r={3.8} turn={16} />
      </Stand>
    </Rim>
  </>
);

export const ToastCard = () => (
  <ToastTint
    className={PAPER}
    tint="var(--easter-tint)"
    line="var(--easter-line)"
  />
);

/** A toast shows only 8 px above its edge, so these eggs are small and one lies. */
export const ToastRim = () => (
  <Rim className={PAPER}>
    <Stand width={136}>
      <Turf
        tone="sod-far"
        seed="toast far"
        tall={3.2}
        crest={[
          [0, 1],
          [16, -1.4],
          [44, -2],
          [90, -0.8],
          [136, 1],
        ]}
      />
      <Hidden tone="sky" pattern="cracks" x={25} height={9} turn={-66} />
      <Hidden tone="rose" pattern="band" x={37} height={8} turn={13} />
      <Turf
        seed="toast near"
        tall={2.4}
        crest={[
          [6, 1],
          [28, 0],
          [60, -0.4],
          [110, 1],
        ]}
      />
      <SmallPrimrose x={51} y={-3.2} r={3.5} turn={12} />
    </Stand>
  </Rim>
);

const PIN = { x: 14, y: 16.2, height: 25.4, turn: -6 } as const;
const pin = egg(PIN);
const pinHoles = pin.wrap(
  [
    around(pin, 3.1, (x) =>
      whole(leaf({ x, y: -9, length: 4.2, width: 2.1, belly: 0.45 })),
    ),
    around(pin, 2.4, (x) => disc(x, -7.6, 0.52)),
    rosette([0, -0.8], 8, [1.5, 5.5], 1.9),
    disc(0, -0.8, 0.95),
    [-1, 1]
      .map(
        (side) =>
          whole(leaf({ x: 0, y: 8.4, turn: side * 52, length: 5, width: 2 })) +
          disc(side * 6.6, -2, 0.8) +
          disc(side * 6.4, 1.8, 0.65),
      )
      .join(""),
  ].join(""),
);
const pinStem = pin.wrap(
  curve([
    [0, 9],
    [0, 6],
    [0, 4],
  ]),
);

/** The lamp of the picture as a pin. Its slot clips, so the shadow needs air. */
export const ToastEmblem = () => (
  <Emblem className={PAPER}>
    <g transform="translate(1.6 0.2) scale(0.885)">
      <SmallLantern place={PIN} shell={pin} holes={pinHoles} step={2} />
      <Line tone="light" width={0.8} d={pinStem} />
    </g>
  </Emblem>
);

const twig: readonly Point[] = [
  [-0.6, 13],
  [3, 7.4],
  [8.6, 3.4],
  [14, 2.2],
];

export const Avatar = () => (
  <Mat className={PAPER} tone="mat">
    <Cast step={1}>
      <Line tone="bark" width={0.9} d={curve(twig)} />
      {(
        [
          [2.3, 8.4, -6],
          [5.4, 5.4, 78],
          [8.8, 3.5, 30],
          [13.6, 2.2, 82],
        ] as const
      ).map(([x, y, turn]) => (
        <Fold
          key={x}
          tone="silver"
          edge={0.3}
          {...leaf({ x, y, turn, length: 4, width: 2.5, belly: 0.5 })}
        />
      ))}
    </Cast>
    <PaintedEgg
      tone="rose"
      pattern="band"
      x={29.4}
      y={30.2}
      height={8.6}
      turn={14}
      step={1}
    />
    <Cast step={1}>
      <Sheet
        tone="sod"
        edge={0.35}
        d={turf(
          [
            [-1, 34],
            [8, 33],
            [20, 34.4],
            [30, 32.8],
            [37, 32],
          ],
          37,
          { tall: 2.6, step: 2, seed: "avatar" },
        )}
      />
    </Cast>
  </Mat>
);
