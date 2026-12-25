// Bare trees, each one sheet from its roots to its claws.
import { cut, type Point, strip, trace } from "../../kit";

export interface Limb {
  readonly line: readonly Point[];
  readonly thick: number;
  readonly thin?: number;
  /** Limbs that leave it, each at a share of the way along it. */
  readonly forks?: readonly (readonly [share: number, limb: Limb])[];
}

/** Bare wood loses most of its width near the foot. A fork begins on the middle
 * line of its limb, so that no blunt end looks out of it. */
export function grow({ line, thick, thin = 0.7, forks = [] }: Limb): string {
  const places = trace(line, 3);
  const wood = strip(places, (share) => thick + (thin - thick) * share ** 0.72);
  return (
    wood +
    forks
      .map(([share, fork]) => {
        const { x, y } = places[Math.round(share * (places.length - 1))];
        return grow({ ...fork, line: [[x, y], ...fork.line] });
      })
      .join("")
  );
}

const old = [
  grow({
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
  }),
  grow({
    line: [
      [237, 254],
      [226, 263],
      [204, 271],
    ],
    thick: 13,
    thin: 1.6,
  }),
  grow({
    line: [
      [239, 254],
      [252, 262],
      [278, 266],
    ],
    thick: 13,
    thin: 1.6,
  }),
].join("");

/** Its hollow goes right through the paper. */
export const TREE = cut(
  old,
  "M234 233C231.5 225 233 217 238.5 213C243 218 243.5 227 239.5 234.5C238 236.5 235 236 234 233Z",
);
