// Painted eggs: a coloured shell and paper cuts laid around it, each another one.
import {
  Cast,
  type CastProps,
  curve,
  cut,
  disc,
  type Folded,
  Line,
  leaf,
  type Point,
  petal,
  Sheet,
} from "../../kit";
import { around, type Egg, type EggPlace, egg, strip } from "./egg";

const whole = ({ lit, shade }: Folded) => lit + shade;
const flower = (
  x: number,
  y: number,
  r: number,
  petals: number,
  wide: number,
) =>
  Array.from({ length: petals }, (_, index) => {
    const turn = (index * 360) / petals;
    const angle = (turn * Math.PI) / 180;
    return whole(
      petal({
        x: x + Math.sin(angle) * r * 0.2,
        y: y - Math.cos(angle) * r * 0.2,
        turn,
        length: r * 0.8,
        width: r * wide,
        notch: 0,
      }),
    );
  }).join("");

/** What is laid on a shell, drawn flat for an egg `k` times 60 px high. */
interface Cuts {
  /** The light paper. */
  readonly main: string;
  /** A second colour on top of it. */
  readonly accent?: string;
  /** Lines too thin to be cut, with their width. */
  readonly lines?: readonly [d: string, width: number];
}
type Pattern = (shell: Egg, k: number) => Cuts;

/** Teeth like a crack in the shell, all around. */
const cracks: Pattern = (shell, k) => {
  const step = 9 * k;
  return {
    main:
      cut(
        strip(
          shell,
          { y: -6 * k, deep: 5.4 * k, step },
          { y: 7.6 * k, deep: 5.4 * k, step },
        ),
        around(shell, step, (x) => disc(x, 0.8 * k, 1.9 * k), 0.5),
      ) +
      strip(shell, { y: -18.4 * k }, { y: -16.4 * k }) +
      strip(shell, { y: 17.4 * k }, { y: 19.2 * k }) +
      around(shell, step, (x) =>
        whole(leaf({ x, y: -20.6 * k, length: 9 * k, width: 5.6 * k })),
      ),
  };
};

/** A twig with leaves that runs around the shell in waves. */
const garland: Pattern = (shell, k) => {
  const step = 15 * k;
  const wave = (x: number) => Math.sin((x / step) * Math.PI) * 4.4 * k;
  const line = Array.from({ length: 21 }, (_, index): Point => {
    const x = ((index - 10) / 10) * (shell.side - 1.5 * k);
    return [x, wave(x)];
  });
  return {
    lines: [shell.wrap(curve(line)), 1.5 * k],
    main:
      around(shell, step / 2, (x, index) => {
        const up = index % 2 ? 1 : -1;
        return whole(
          leaf({
            x,
            y: wave(x),
            turn: up > 0 ? 34 : 146,
            length: 9.4 * k,
            width: 5 * k,
          }),
        );
      }) +
      strip(shell, { y: -15.4 * k }, { y: -13.6 * k }) +
      strip(shell, { y: 14.6 * k }, { y: 16.2 * k }),
    accent:
      around(shell, step / 2, (x) => disc(x, -20 * k, 1.8 * k)) +
      around(shell, step, (x) => disc(x, wave(x) - 8.6 * k, 1.7 * k), 0.5) +
      around(shell, step, (x) => disc(x, wave(x) + 9.2 * k, 1.7 * k), 0.5),
  };
};

/** Daisies between two rows of scallops. */
const daisies: Pattern = (shell, k) => ({
  main:
    around(shell, 21 * k, (x) => flower(x, -1.4 * k, 9.4 * k, 9, 0.36)) +
    around(shell, 7 * k, (x) =>
      whole(leaf({ x, y: -15 * k, length: 7.4 * k, width: 6 * k, belly: 0.3 })),
    ) +
    around(shell, 7 * k, (x) =>
      whole(
        leaf({
          x,
          y: 12.6 * k,
          turn: 180,
          length: 6.6 * k,
          width: 6 * k,
          belly: 0.3,
        }),
      ),
    ),
  accent:
    around(shell, 21 * k, (x) => disc(x, -1.4 * k, 2.6 * k)) +
    around(shell, 21 * k, (x) => disc(x, -6.4 * k, 1.5 * k), 0.5) +
    around(shell, 21 * k, (x) => disc(x, 3.6 * k, 1.5 * k), 0.5),
});

/** A net of thin strips with a dot in every mesh. */
const net: Pattern = (shell, k) => {
  const step = 13 * k;
  const [up, down] = [-15 * k, 14 * k];
  /** Only as far as it can be seen, or it would run along the outline. */
  const strand = (x: number, lean: number) => {
    const reach = step * 2 * lean;
    const ends = [-shell.side, shell.side].map(
      (end) => (end - x) / reach + 0.5,
    );
    const [from, to] = [
      Math.max(0, Math.min(...ends)),
      Math.min(1, Math.max(...ends)),
    ];
    if (to - from < 0.1) return "";
    return curve(
      [0, 0.25, 0.5, 0.75, 1].map((part): Point => {
        const share = from + (to - from) * part;
        return [x + reach * (share - 0.5), up + (down - up) * share];
      }),
    );
  };
  return {
    lines: [
      shell.wrap(
        [-3, -2, -1, 0, 1, 2, 3]
          .map((order) => strand(order * step, 1) + strand(order * step, -1))
          .join(""),
      ),
      1.4 * k,
    ],
    main:
      strip(shell, { y: up - 1.6 * k }, { y: up }) +
      strip(shell, { y: down }, { y: down + 1.6 * k }) +
      around(shell, step / 2, (x) => disc(x, up - 5 * k, 1.6 * k)),
    accent: around(shell, step, (x) => disc(x, (up + down) / 2, 2.1 * k), 0.5),
  };
};

/** One broad band of teeth: all that can be seen on an egg of ten px. */
const band: Pattern = (shell, k) => ({
  main: strip(
    shell,
    { y: -5 * k, deep: 8 * k, step: 15 * k },
    { y: 6 * k, deep: 8 * k, step: 15 * k },
  ),
});

/** Two rings, and dots between them. */
const beads: Pattern = (shell, k) => ({
  main:
    strip(shell, { y: -12 * k }, { y: -8.4 * k }) +
    strip(shell, { y: 9 * k }, { y: 12.6 * k }) +
    around(shell, 13 * k, (x) => disc(x, 0.4 * k, 3.6 * k)),
  accent: around(shell, 13 * k, (x) => disc(x, -20 * k, 2.8 * k)),
});

export const patterns = { cracks, garland, daisies, net, band, beads };

export interface PaintedEggProps extends EggPlace {
  readonly tone: "rose" | "sky" | "violet" | "butter";
  readonly pattern: keyof typeof patterns;
  /** Tones of the paper that is laid on it. */
  readonly paper?: string;
  readonly accent?: string;
  readonly step?: CastProps["step"];
  readonly glow?: CastProps["glow"];
}

export function PaintedEgg({
  tone,
  pattern,
  paper = "shell",
  accent = "yolk",
  step = 2,
  glow,
  ...place
}: PaintedEggProps) {
  const { x = 0, y = 0, height } = place;
  const shell = egg(place);
  const cuts = patterns[pattern](shell, height / 60);
  // The room light on something round: from the top left, never glossy.
  const light = [x - height * 0.17, y - height * 0.24, height * 0.82] as const;
  return (
    <Cast step={step} glow={glow}>
      <Sheet tone={tone} lamp={light} d={shell.shell} />
      <Cast step={1}>
        {cuts.lines && (
          <Line tone={paper} width={cuts.lines[1]} d={cuts.lines[0]} />
        )}
        <Sheet tone={paper} edge={0} lamp={light} d={shell.wrap(cuts.main)} />
        {cuts.accent && (
          <Sheet
            tone={accent}
            edge={0}
            lamp={light}
            d={shell.wrap(cuts.accent)}
          />
        )}
      </Cast>
    </Cast>
  );
}
