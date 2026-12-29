// The ways of the three swallows. All birds share one loop, so what two of them do to
// each other is always the same.

const LOOP = 84;
/** The moment of the loop that the still picture shows. */
const STILL = 6;
const FRAME = 1 / 60;

/** Ways through the sky in px of the piece: down in a dive, around, and up again. Everybody comes and goes over the top. */
const birds = {
  first: {
    size: 1.04,
    speed: 1,
    passes: [
      {
        start: 0,
        way: [
          [34, -44],
          [46, 50],
          [78, 178],
          [134, 318],
          [204, 430],
          [282, 478],
          [348, 440],
          [382, 344],
          [398, 220],
          [406, 90],
          [408, -44],
        ],
      },
      {
        start: 52,
        way: [
          [404, -44],
          [388, 84],
          [348, 228],
          [286, 366],
          [214, 462],
          [142, 486],
          [88, 438],
          [60, 338],
          [46, 208],
          [40, 80],
          [38, -44],
        ],
      },
    ],
  },
  second: {
    size: 0.76,
    speed: 0.96,
    passes: [
      {
        start: 1.9,
        way: [
          [70, -40],
          [80, 30],
          [106, 140],
          [156, 258],
          [216, 340],
          [278, 366],
          [326, 326],
          [346, 240],
          [354, 130],
          [358, 40],
          [360, -40],
        ],
      },
      {
        start: 31,
        way: [
          [330, -40],
          [318, 60],
          [278, 180],
          [216, 276],
          [150, 312],
          [98, 276],
          [72, 190],
          [62, 80],
          [58, -40],
        ],
      },
    ],
  },
  third: {
    size: 0.54,
    speed: 0.66,
    passes: [
      {
        start: 1.2,
        way: [
          [216, -30],
          [226, 40],
          [252, 118],
          [296, 176],
          [344, 180],
          [376, 132],
          [388, 56],
          [392, -30],
        ],
      },
      {
        start: 54.6,
        way: [
          [96, -30],
          [106, 44],
          [142, 120],
          [198, 158],
          [250, 134],
          [280, 70],
          [292, -30],
        ],
      },
    ],
  },
};

const mix = (a, b, share) => a + (b - a) * share;
const clamp = (value, low = 0, high = 1) =>
  Math.min(high, Math.max(low, value));
const smooth = (value) => {
  const share = clamp(value);
  return share * share * (3 - 2 * share);
};

/** Points 1 px apart on the smooth line through `points`. */
function line(points) {
  const near = (index) => points[clamp(index, 0, points.length - 1)];
  const fine = [];
  for (let part = 0; part < points.length - 1; part++) {
    const [a, b, c, d] = [-1, 0, 1, 2].map((offset) => near(part + offset));
    for (let step = 0; step < 400; step++) {
      const t = step / 400;
      fine.push(
        [0, 1].map(
          (axis) =>
            0.5 *
            (2 * b[axis] +
              (c[axis] - a[axis]) * t +
              (2 * a[axis] - 5 * b[axis] + 4 * c[axis] - d[axis]) * t ** 2 +
              (3 * b[axis] - a[axis] - 3 * c[axis] + d[axis]) * t ** 3),
        ),
      );
    }
  }
  const even = [fine[0]];
  for (let index = 1, left = 1; index < fine.length; index++) {
    const [[ax, ay], [bx, by]] = [fine[index - 1], fine[index]];
    left -= Math.hypot(bx - ax, by - ay);
    if (left > 0) continue;
    even.push([bx, by]);
    left += 1;
  }
  return even;
}

/** The value between two entries of a list. */
const between = (list, index) => {
  const low = clamp(Math.floor(index), 0, list.length - 2);
  return mix(list[low], list[low + 1], index - low);
};
/** Every entry as the mean of its neighbours, `reach` to each side. */
const calm = (list, reach) =>
  list.map((_, index) => {
    const part = list.slice(Math.max(0, index - reach), index + reach + 1);
    return part.reduce((sum, value) => sum + value, 0) / part.length;
  });

/** One pass as a pose for each frame. */
function fly({ start, way }, { size, speed }) {
  const points = line(way);
  const [xs, ys] = [0, 1].map((axis) =>
    calm(
      points.map((point) => point[axis]),
      6,
    ),
  );
  const at = (list, index) => list[clamp(index, 0, list.length - 1)];
  const left = xs.at(-1) < xs[0];
  const heading = calm(
    points.map((_, index) => {
      const turn =
        (Math.atan2(
          at(ys, index + 8) - at(ys, index - 8),
          at(xs, index + 8) - at(xs, index - 8),
        ) *
          180) /
        Math.PI;
      return left && turn < 0 ? turn + 360 : turn;
    }),
    10,
  );
  /** How sharply it turns, in degrees for each px. */
  const bend = calm(
    heading.map(
      (_, index) =>
        Math.abs(at(heading, index + 8) - at(heading, index - 8)) / 16,
    ),
    24,
  );

  const poses = [];
  const beats = [];
  let climbing;
  const deep = Math.max(...ys);
  for (let far = 0, time = 0; far < points.length - 1; time += FRAME) {
    const [x, y, turn] = [
      between(xs, far),
      between(ys, far),
      between(heading, far),
    ];
    /** 1 straight down, -1 straight up. */
    const fall = Math.sin((turn * Math.PI) / 180);
    // It gains speed on its way down and spends it on its way up.
    const pace =
      mix(78, 112, clamp(y / deep)) * mix(1, 0.62, smooth(-fall * 1.1)) * speed;
    if (climbing === undefined && fall < -0.55) climbing = time;
    poses.push({
      at: start + time,
      x,
      y,
      turn,
      bank: smooth((between(bend, far) - 0.16) / 0.75),
      dive: smooth(fall),
    });
    far += pace * FRAME;
  }
  // Two quick beats, a glide, two more, a longer glide.
  for (const later of [0.15, 1.85, 4.1])
    beats.push(climbing + later, climbing + later + 0.17);
  return poses.map(({ at: now, x, y, turn, bank, dive }) => {
    const beat = beats.find(
      (from) => now - start >= from && now - start < from + 0.17,
    );
    const stroke =
      beat === undefined
        ? 1
        : 1 - 0.52 * Math.sin(((now - start - beat) / 0.17) * Math.PI);
    // Wings are drawn back in a dive and lean into the turn. They are never edge on.
    const wings = mix(mix(1, 0.86, dive), 0.62, bank) * stroke;
    return { at: now, x, y, turn, across: (left ? -1 : 1) * size * wings };
  });
}

/** Leaves out every pose that a straight line between two others hits anyway. */
function thin(poses) {
  const kept = [poses[0]];
  let from = 0;
  while (from < poses.length - 1) {
    let to = from + 1;
    for (let next = to + 1; next < poses.length && next - from < 90; next++) {
      const fits = poses.slice(from + 1, next).every((pose) => {
        const share =
          (pose.at - poses[from].at) / (poses[next].at - poses[from].at);
        const off = (name) =>
          Math.abs(
            mix(poses[from][name], poses[next][name], share) - pose[name],
          );
        return (
          Math.hypot(off("x"), off("y")) < 0.45 &&
          off("turn") < 1 &&
          off("across") < 0.025
        );
      });
      if (!fits) break;
      to = next;
    }
    kept.push(poses[to]);
    from = to;
  }
  return kept;
}

const fix = (value, digits = 1) => String(+value.toFixed(digits));
// The box of a bird is ten px of the drawing, so percent of it shrink with the piece.
const pose = ({ x, y, turn, across }, size) =>
  `translate: ${fix(x * 10, 0)}% ${fix(y * 10, 0)}%; rotate: ${fix(turn)}deg; scale: ${fix(size, 2)} ${fix(across, 2)};`;

/** How one bird stands in the still picture, and all its passes. */
function flight([name, bird]) {
  const passes = bird.passes.map((pass) => fly(pass, bird));
  const share = (at, digits = 2) => `${fix((at / LOOP) * 100, digits)}%`;
  const keys = [];
  for (const poses of passes) {
    const kept = thin(poses);
    const [first, last] = [kept[0], kept.at(-1)];
    // Out of sight it is switched off and carried to its next start.
    if (first.at > 0)
      keys.push(
        `${share(first.at - 0.02, 3)} { ${pose(first, bird.size)} opacity: 0; }`,
      );
    kept.forEach((each, index) => {
      keys.push(
        `${share(each.at, index ? 2 : 3)} { ${pose(each, bird.size)} opacity: 1; }`,
      );
    });
    keys.push(
      `${share(last.at + 0.02, 3)} { ${pose(last, bird.size)} opacity: 0; animation-timing-function: step-end; }`,
    );
  }
  if (keys[0].startsWith("0% "))
    keys.push(
      keys[0].replace("0% ", "100% ").replace("opacity: 1", "opacity: 0"),
    );
  const still = passes.flat().find(({ at }) => at >= STILL);
  return [
    `.solstice-swallow[data-bird="${name}"] {`,
    `  ${pose(still, bird.size).split("; ").join(";\n  ")}`,
    "}",
    "/* biome-ignore format: one pose a line */",
    `@keyframes solstice-swallow-${name} {`,
    ...keys.map((key) => `  ${key}`),
    "}",
  ].join("\n");
}

export default () => Object.entries(birds).map(flight).join("\n");
