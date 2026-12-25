// The lamp of the picture: its shade is a punched card, folded, and the holes are
// thrown on the wall. It is large on the desk and small on the composer.
import { Cast, type Point, polygon, Sheet } from "../../kit";

/** The pleats of the shade, from its left to its right. Every second one looks at
 * the light. */
function shade() {
  const count = 11;
  const [top, foot] = [
    { y: -36, half: 25 },
    { y: 28, half: 55 },
  ];
  const at = (index: number, level: number): Point => {
    // Pleats look narrower where the round shade turns away.
    const across = Math.sin(((index / count) * 2 - 1) * 1.42) / Math.sin(1.42);
    const half = top.half + (foot.half - top.half) * level;
    const bow = Math.sqrt(1 - (across * 0.98) ** 2);
    const y = top.y + (foot.y - top.y) * level;
    return [
      across * half,
      y + bow * (level ? 7 : 3) + (index % 2 ? 1.6 : -1.6),
    ];
  };
  const pleats = Array.from({ length: count }, (_, index) => ({
    lit: index % 2 === 0,
    d: polygon([
      at(index, 0),
      at(index + 1, 0),
      at(index + 1, 1),
      at(index, 1),
    ]),
  }));
  const bits = [
    [0.24, 0.4, 0.56, 0.72],
    [0.32, 0.64],
    [0.24, 0.48, 0.8],
    [0.4, 0.56, 0.72],
    [0.24, 0.64],
    [0.32, 0.48, 0.72],
  ];
  const punched = bits
    .flatMap((levels, pleat) =>
      levels.map((level) => {
        const index = pleat * 2;
        const on = (share: number, down: number): Point => {
          const [a, b] = [at(index, down), at(index + 1, down)];
          return [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share];
        };
        return polygon([
          on(0.3, level),
          on(0.7, level),
          on(0.7, level + 0.09),
          on(0.3, level + 0.09),
        ]);
      }),
    )
    .join("");
  return { pleats, punched };
}
const SHADE = shade();

/** The holes of the shade on the wall: they grow with the way and lie along it. */
export const PATTERN = Array.from({ length: 20 }, (_, ray) => {
  const angle = ((-204 + ray * 11.6) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return [80, 101, 126, 156, 192]
    .filter((_, ring) => ((ray * 7 + ring * 5 + ray * ring) % 9) % 3 !== 0)
    .map((radius) => {
      const [half, long] = [radius * 0.028, radius * 0.05];
      const point = (along: number, across: number): Point => [
        cos * (radius + along) - sin * across,
        sin * (radius + along) + cos * across,
      ];
      return polygon(
        [
          point(-long, -half),
          point(-long, half),
          point(long, half * 1.12),
          point(long, -half * 1.12),
        ],
        1,
      );
    })
    .join("");
}).join("");

/** Around the bulb at 0 0, 110 px wide and 72 high. */
export const Shade = () => (
  <Cast step={3}>
    {SHADE.pleats.map(({ lit, d }) => (
      <Sheet
        key={d}
        tone={lit ? "pleat1" : "pleat2"}
        edge={0}
        lamp={[0, 8, 58]}
        d={d}
      />
    ))}
    <Sheet tone="pierced" edge={0} d={SHADE.punched} />
  </Cast>
);
