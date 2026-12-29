// Bare trees, each one sheet from its roots to its claws, and the twigs that the wind
// moves on them.
import { cut, type Point, strip, trace } from "../../kit";
import { placed } from "./shapes";

export interface Limb {
  readonly line: readonly Point[];
  readonly thick: number;
  readonly thin?: number;
  /** Limbs that leave it, each at a share of the way along it. */
  readonly forks?: readonly (readonly [share: number, limb: Limb])[];
  /** From this share of its way on, the wind moves it, with all its forks there. */
  readonly nods?: number;
}

/** What nods: its joint, and its shape around that. */
export interface Twig {
  readonly x: number;
  readonly y: number;
  readonly d: string;
}

/** Bare wood loses most of its width near the foot. A fork begins on the middle
 * line of its limb, so that no blunt end looks out of it. */
export function grow({ line, thick, thin = 0.7, forks = [], nods = 1 }: Limb): {
  readonly wood: string;
  readonly twigs: readonly Twig[];
} {
  const places = trace(line, 3);
  const end = places.length - 1;
  const piece = (from: number, to: number) =>
    strip(
      places.slice(from, to + 1),
      (share) =>
        thick + (thin - thick) * ((from + (to - from) * share) / end) ** 0.72,
    );
  const joint = Math.round(nods * end);
  const parts = forks.map(([share, fork]) => {
    const order = Math.round(share * end);
    const { x, y } = places[order];
    const { wood, twigs } = grow({ ...fork, line: [[x, y], ...fork.line] });
    return { free: order > joint, wood, twigs };
  });
  const joined = (free: boolean) =>
    parts.map((part) => (part.free === free ? part.wood : "")).join("");
  const twigs = parts.flatMap((part) => part.twigs);
  if (joint === end) return { wood: piece(0, end) + joined(false), twigs };
  const [x, y] = [places[joint].x, places[joint].y].map(Math.round);
  // The wood goes on under the twig for a bit, so that its joint never opens.
  return {
    wood: piece(0, joint + 1) + joined(false),
    twigs: [
      { x, y, d: placed(piece(joint, end) + joined(true), -x, -y) },
      ...twigs,
    ],
  };
}

const old = grow({
  line: [
    [238, 276],
    [234, 246],
    [241, 218],
    [233, 190],
    [241, 156],
    [229, 122],
    [235, 92],
    [222, 64],
    [228, 32],
  ],
  thick: 25,
  nods: 0.7,
  forks: [
    // The limb that reaches over the pumpkin.
    [
      0.33,
      {
        line: [
          [222, 170],
          [207, 150],
          [187, 138],
          [168, 118],
          [146, 101],
        ],
        thick: 12.5,
        nods: 0.66,
        forks: [
          [
            0.42,
            {
              line: [
                [201, 126],
                [192, 110],
                [191, 86],
              ],
              thick: 5,
            },
          ],
          [
            0.58,
            {
              line: [
                [176, 137],
                [161, 145],
                [146, 139],
              ],
              thick: 4.6,
            },
          ],
          [
            0.72,
            {
              line: [
                [162, 104],
                [166, 87],
                [157, 69],
              ],
              thick: 4,
            },
          ],
          [
            0.9,
            {
              line: [
                [140, 107],
                [126, 98],
              ],
              thick: 2.4,
            },
          ],
        ],
      },
    ],
    // The one that leans away from it.
    [
      0.38,
      {
        line: [
          [255, 168],
          [254, 141],
          [268, 117],
          [266, 93],
          [279, 69],
        ],
        thick: 11,
        forks: [
          [
            0.36,
            {
              line: [
                [245, 121],
                [250, 99],
              ],
              thick: 4.4,
            },
          ],
          [
            0.6,
            {
              line: [
                [279, 107],
                [285, 90],
              ],
              thick: 3.6,
            },
          ],
          [
            0.78,
            {
              line: [
                [257, 79],
                [262, 60],
              ],
              thick: 3,
            },
          ],
        ],
      },
    ],
    [
      0.58,
      {
        line: [
          [219, 107],
          [209, 95],
          [206, 73],
        ],
        thick: 5,
      },
    ],
    [
      0.72,
      {
        line: [
          [247, 78],
          [246, 57],
          [257, 39],
        ],
        thick: 4.4,
      },
    ],
    [
      0.86,
      {
        line: [
          [211, 53],
          [212, 33],
        ],
        thick: 3,
      },
    ],
  ],
});
const roots = [
  grow({
    line: [
      [237, 254],
      [226, 263],
      [204, 271],
    ],
    thick: 13,
    thin: 1.6,
  }).wood,
  grow({
    line: [
      [239, 254],
      [252, 262],
      [278, 266],
    ],
    thick: 13,
    thin: 1.6,
  }).wood,
].join("");

/** Its hollow goes right through the paper. */
export const TREE = cut(
  old.wood + roots,
  "M234 233C231.5 225 233 217 238.5 213C243 218 243.5 227 239.5 234.5C238 236.5 235 236 234 233Z",
);
/** Its crown, and the end of the limb over the pumpkin. */
export const TWIGS = old.twigs;
