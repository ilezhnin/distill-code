// Times the meteors of the picture.
// In the sky they all come from one point beyond the upper left corner, the radiant, so
// their lines fan out from there. Each margin has one line, which flies eight times in one
// loop, every time at another place, and a new one starts every 6 to 9 seconds. A chat
// without room for the sky has one small line instead, over the goose on its edge.

/** A drawing of a line, in units of the piece. Percentages count from it. */
const SKY = { long: 220, high: 12, loop: 116, grow: 0.95, fade: 2.5 };
const RIM = { long: 84, high: 9, loop: 83, grow: 0.8, fade: 2.1 };
const RADIANT = [-190, -150];
/** The right margin lies this much further from the radiant. */
const ACROSS = 1500;

const degrees = (radians) => (radians * 180) / Math.PI;
const fan = (x, y) => degrees(Math.atan2(y - RADIANT[1], x - RADIANT[0]));
/** Seconds, place of the first light and the size of the line. */
const sky = (list, across = 0) =>
  list.map(([at, x, y, size]) => ({
    at,
    x,
    y,
    size,
    turn: fan(x + across, y),
  }));
const lines = {
  // The first one stays in the still picture.
  left: {
    ...SKY,
    flights: sky([
      [19.15, 338, 74, 1],
      [33.1, 372, 158, 0.62],
      [47.6, 196, 402, 0.8],
      [62.3, 150, 330, 1],
      [76.2, 300, 206, 0.72],
      [90.6, 356, 30, 0.8],
      [104.9, 40, 330, 0.9],
      [4.4, 60, 322, 0.86],
    ]),
  },
  right: {
    ...SKY,
    flights: sky(
      [
        [11.8, 150, 250, 0.8],
        [26.3, 40, 300, 0.95],
        [40.3, 306, 452, 0.72],
        [54.9, 60, 440, 0.7],
        [69.7, 250, 380, 0.62],
        [83.2, 214, 300, 0.95],
        [97.6, 176, 334, 0.86],
        [111, 96, 214, 0.75],
      ],
      ACROSS,
    ),
  },
  // There are 18 px of sky above the edge, so these fly flat.
  rim: {
    ...RIM,
    flights: [
      { at: 19.3, x: 116, y: -16.4, size: 1, turn: 5.2 },
      { at: 35.6, x: 246, y: -16.6, size: 0.9, turn: 5.6 },
      { at: 50.2, x: 152, y: -16, size: 0.72, turn: 4.4 },
      { at: 67.9, x: 288, y: -15.6, size: 0.8, turn: 6 },
      { at: 4.1, x: 238, y: -16.8, size: 0.95, turn: 4.8 },
    ],
  },
};

const short = (value, digits = 2) => `${+value.toFixed(digits)}`;
/** Where a line is when it has gone this share of its length, and how it lies there. */
const pose = ({ long, high }, { x, y, size, turn }, way = 0) => {
  const [across, down] = [
    Math.cos((turn * Math.PI) / 180),
    Math.sin((turn * Math.PI) / 180),
  ].map((share) => share * way * long * size);
  return `translate: ${short(((x + across) / long) * 100, 1)}% ${short(((y + down) / high) * 100, 1)}%; rotate: ${short(turn, 1)}deg`;
};

const frames = Object.entries(lines).map(([name, line]) => {
  const { loop, grow, fade, flights } = line;
  const share = (seconds) =>
    `${short(((((seconds % loop) + loop) % loop) / loop) * 100, 3)}%`;
  const unlit = (flight) =>
    `${pose(line, flight)}; scale: 0 ${short(flight.size * 0.5)}; opacity: 0`;
  const keys = [
    `  0% { ${unlit(flights[0])}; animation-timing-function: step-end; }`,
  ];
  for (const flight of flights) {
    const { at, size } = flight;
    keys.push(
      `  ${share(at)} { ${unlit(flight)}; animation-timing-function: cubic-bezier(0.32, 0.1, 0.4, 1); }`,
    );
    keys.push(
      `  ${share(at + grow)} { ${pose(line, flight)}; scale: ${size} ${size}; opacity: 1; animation-timing-function: cubic-bezier(0.35, 0, 0.5, 1); }`,
    );
    keys.push(
      `  ${share(at + grow + fade)} { ${pose(line, flight, 0.62)}; scale: ${short(size * 0.38, 3)} ${short(size * 0.45)}; opacity: 0; animation-timing-function: step-end; }`,
    );
  }
  keys.push(`  100% { ${unlit(flights[0])}; }`);
  return `/* biome-ignore format: one moment a line */\n@keyframes perseids-meteor-${name} {\n${keys.join("\n")}\n}`;
});

const still = (name) => {
  const flight = lines[name].flights[0];
  return `.perseids-meteor[data-line="${name}"] {\n  ${pose(lines[name], flight).split("; ").join(";\n  ")};\n  scale: ${flight.size};\n  opacity: 1;\n}`;
};
export default () => `.perseids-meteor {
  position: absolute;
  top: calc(${-SKY.high / 2} * var(--kit-unit, 1px));
  left: 0;
  display: block;
  width: calc(${SKY.long} * var(--kit-unit, 1px));
  height: calc(${SKY.high} * var(--kit-unit, 1px));
  transform-origin: 0 50%;
  opacity: 0;
}
/* The edge is 8px below the top of a rim's art. Where the sky has no room its meteors
   are gone, and this one flies: a margin of 201px holds them, beside 860px of text. */
.perseids-meteor[data-line="rim"] {
  top: ${8 - RIM.high / 2}px;
  display: none;
  width: ${RIM.long}px;
  height: ${RIM.high}px;
}
@container kit-rim (width < 1238px) {
  .perseids-meteor[data-line="rim"] {
    display: block;
  }
}
/* These stay in the still picture. */
${still("left")}
${still("rim")}
@media (prefers-reduced-motion: no-preference) {
${Object.entries(lines)
  .map(
    ([name, { loop }]) =>
      `  .perseids-meteor[data-line="${name}"] {\n    animation: perseids-meteor-${name} ${loop}s infinite;\n  }`,
  )
  .join("\n")}
}
${frames.join("\n")}`;
