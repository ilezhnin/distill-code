// Four birds fill a wire, and the fifth is late. All make room, the coral one at the other
// end falls off, and comes back as the one who leads them away.
import { over, shake, sequence, valueAt } from "../../moves.mjs";

const END = 14.6;

// The wire, from post to post. Every bird on it rides on one damped spring.
const [LEFT, RIGHT, TOP] = [70, 190, 18.4];

/** When each one lands and where, when it makes room, and when it leaves. */
const FLOCK = {
  lead: { land: 1.05, at: 167, hop: 5.72, to: 178, leave: 7.86 },
  b: { land: 1.42, at: 144, hop: 5.38, to: 155, leave: 10.02 },
  c: { land: 1.72, at: 121, hop: 5.04, to: 132, leave: 10.18 },
  d: { land: 2.08, at: 98, hop: 4.7, to: 109, leave: 10.34 },
  late: { land: 3.75, at: 81, hop: 4.95, to: 86, leave: 10.62 },
};
const NAMES = Object.keys(FLOCK);
const HOP = 0.22;

const LOOK = 3.8;
const PUFF = 6.72;
const TIP = 6.86;
const FALL = 7.86;
/** How high its wings go while it fights for its balance. The stage ends right above. */
const TEETER = 54;
const BACK = 9.02;
const BECKON = 9.5;
const SINK = 10.95;

// The end is the mark of Flock: five darts, the coral one in front.
const COME = 11.05;
const POSE = 11.85;
const GO = 13.02;
const SLOT = {
  lead: [0, 0],
  b: [-11.1, -1],
  c: [-22.1, -1.9],
  d: [-4.7, 10],
  late: [-9.4, 20.1],
};
const SMALL = 0.82;

// They come from far away and go there again. The stage is cut off above, so nobody
// flies over its edge.
const FAR = 0.26;
const FAR_AWAY = [298, 9.5];
const ARRIVE = 0.8;
const FLARE = 0.64;
const START = 0.74;
const OFF = 0.8;

const chain = (...tracks) =>
  sequence(...tracks.filter((track) => track.length));
const clamp = (value) => Math.min(1, Math.max(0, value));
const lerp = (from, to, share) => from + (to - from) * share;
/** The share of the way from one moment to another. */
const share = (at, from, to) => clamp((at - from) / (to - from));
const soft = (value) => value * value * (3 - 2 * value);

const shape = (x) => {
  const u = clamp((x - LEFT) / (RIGHT - LEFT));
  return 4 * u * (1 - u);
};
/** Where a bird stands on the wire while it makes room. */
const stand = (name, at) => {
  const { at: from, hop, to } = FLOCK[name];
  const x = lerp(from, to, share(at, hop, hop + HOP));
  if (name !== "lead") return x;
  // The puff of its neighbour moves it on to the last knob.
  return x + 8 * soft(share(at, PUFF + 0.06, PUFF + 0.3));
};

/** How far the middle of the wire hangs down, 480 steps a second. */
const sag = (() => {
  const rate = 480;
  const kicks = NAMES.flatMap((name) => {
    const { land, at, hop, to, leave } = FLOCK[name];
    return [
      [land, 30 * shape(at)],
      [hop, 9 * shape(at)],
      [hop + HOP, 16 * shape(to)],
      [leave, name === "lead" ? 0 : 20 * shape(to)],
    ];
  });
  const omega = 2.15 * 2 * Math.PI;
  let [low, speed] = [2.6, 0];
  const samples = [];
  for (let step = 0; step <= END * rate; step++) {
    const at = step / rate;
    if (step % 8 === 0) samples.push(low);
    const load = NAMES.reduce((sum, name) => {
      const { land, leave } = FLOCK[name];
      return at >= land && at < leave
        ? sum + 0.35 + 0.65 * shape(stand(name, at))
        : sum;
    }, 0);
    for (const [when, kick] of kicks)
      if (Math.round(when * rate) === step) speed += kick;
    speed +=
      (omega ** 2 * (2.6 + load * 0.62 - low) - 2 * 0.19 * omega * speed) /
      rate;
    low += speed / rate;
  }
  return (at) => {
    const place = Math.min(samples.length - 1.001, Math.max(0, at * 60));
    return lerp(
      samples[Math.floor(place)],
      samples[Math.floor(place) + 1],
      place % 1,
    );
  };
})();
const wire = (x, at) => TOP + sag(at) * shape(x);

/** When each one flies off, comes back with the others and stands in the mark. */
const flight = (name) => {
  const [late, lead] = [name === "late", name === "lead"];
  const [slotX] = SLOT[name];
  const off = lead ? BECKON + 0.12 : FLOCK[name].leave;
  return {
    off,
    comes: Math.max(
      late ? COME + 0.62 : COME + slotX * -0.004,
      off + START + 0.02,
    ),
    poses: late ? POSE + 0.42 : POSE + slotX * -0.002,
  };
};
/** The size of its dart. */
const size = (name) => {
  const { land } = FLOCK[name];
  const { off, comes, poses } = flight(name);
  return [
    [0, FAR],
    [land - ARRIVE, FAR],
    [land - ARRIVE * (1 - FLARE) - 0.05, 1, "drop"],
    [off, 1],
    [off + START, FAR, "sway"],
    [comes, FAR * SMALL, "cut"],
    [poses, SMALL, "sway"],
    [GO, SMALL],
    [GO + OFF, FAR * SMALL, "sway"],
  ];
};

/** The place of each root at any moment, and the way it points. */
function way(name) {
  const { land, at: first, leave, hop, to } = FLOCK[name];
  const lead = name === "lead";
  const [slotX, slotY] = SLOT[name];
  const { off, comes, poses } = flight(name);
  const large = size(name);
  /** How far away it is, from 0 to 1. What gets smaller on a straight way moves by the same share. */
  const gone = (at, full) => (1 - valueAt(large, at) / full) / (1 - FAR);
  return (at) => {
    if (at < land) {
      // Out of the upper left, flat at the end, with the wings open.
      const u = share(at, land - ARRIVE, land);
      const y = wire(first, land);
      const nose =
        u < FLARE
          ? lerp(16, 6, u / FLARE)
          : lerp(6, -20, soft(share(u, FLARE, 0.88)));
      return [
        first - 92 * (1 - u) ** 1.5,
        y - (y - 8.5) * (1 - u) ** 2.2,
        nose,
      ];
    }
    if (at < leave) {
      const x = stand(name, at);
      const jump = share(at, hop, hop + HOP);
      const slope =
        ((sag(at) * 4 * (1 - 2 * share(x, LEFT, RIGHT))) / (RIGHT - LEFT)) * 57;
      const settle = -20 * (1 - share(at, land, land + 0.12));
      return [
        x,
        wire(x, at) - 14 * jump * (1 - jump),
        settle + slope * share(at, land, land + 0.2),
      ];
    }
    if (lead && at < BACK) {
      const u = (at - leave) / 0.3;
      return [
        stand(name, leave) + 17 * Math.min(u, 2),
        wire(186, leave) + Math.min(80, 40 * u * u),
        24 + 90 * Math.min(u, 1.4),
      ];
    }
    if (lead && at < comes) {
      // Up from behind the edge, and it waits for them.
      const u = 1 - (1 - share(at, BACK, BACK + 0.42)) ** 2.4;
      const away = at < off ? 0 : gone(at, 1);
      return [
        lerp(lerp(203, 216, u), FAR_AWAY[0], away),
        lerp(
          lerp(54, 13, u) + 1.4 * Math.sin((at - BACK) * 7),
          FAR_AWAY[1],
          away,
        ),
        lerp(-86, -30, soft(share(at, BACK + 0.12, BACK + 0.42))) -
          24 * Math.sin(Math.PI * share(at, BECKON - 0.2, BECKON + 0.14)) +
          16 * away,
      ];
    }
    if (at < comes) {
      const away = gone(at, 1);
      return [
        lerp(to, FAR_AWAY[0], away),
        lerp(wire(to, leave), FAR_AWAY[1], away),
        lerp(-28, -14, away),
      ];
    }
    // In formation from the left. They pull up into the mark, hold it, and are gone.
    const away = gone(at, SMALL);
    const near = valueAt(large, at) / SMALL;
    const drift =
      5 * share(at, POSE, GO - 0.16) - 8 * soft(share(at, GO - 0.16, GO));
    // The last one comes over the others and drops into its place.
    const high =
      name === "late" ? 10 * (1 - soft(share(at, comes + 0.1, poses))) : 0;
    const [x, y] =
      at < GO
        ? [lerp(150 + drift, 14, away), lerp(11.2, 15, away)]
        : [lerp(147, FAR_AWAY[0], away), lerp(11.2, FAR_AWAY[1], away)];
    return [
      x + slotX * near,
      // The dart is pinned 5 px over the root.
      y + slotY * near - high + 0.7 * near * Math.sin(at * 4 + slotX),
      lerp(-8, -30, soft(share(at, poses - 0.34, poses - 0.02))),
    ];
  };
}

/** A card is exchanged while it is thin. */
const swap = (at, to) => ({
  out: {
    s: [
      [at, 1],
      [at + 0.05, [0.9, 0.25], "in"],
    ],
    o: [[at + 0.05, 0, "cut"]],
  },
  in: {
    s: [
      [at + 0.05, [to, 0.25 * to], "cut"],
      [at + 0.13, to, "out"],
    ],
    o: [[at + 0.05, 1, "cut"]],
  },
});

const squash = (at, deep = 1) => [
  [at, 1],
  [at + 0.07, [1 + 0.1 * deep, 1 - 0.15 * deep], "out"],
  [at + 0.24, [1 - 0.04 * deep, 1 + 0.05 * deep], "sway"],
  [at + 0.42, 1, "sway"],
];

/** Turns of a head: the seconds, and 1 to the right or -1 to the left. */
const looks = (...turns) => {
  let now = 1;
  const keys = [[0, [1, 1]]];
  for (const [at, side] of turns) {
    if (side !== now) keys.push([at, [now, 1]], [at + 0.1, [side, 1], "out"]);
    now = side;
  }
  return over(keys, 0.3);
};

/** They lean over to see where it is. */
const peer = (degrees, later) => [
  [FALL + 0.2 + later, 0],
  [FALL + 0.38 + later, degrees, "out"],
  [BACK + 0.04, degrees],
  [BACK + 0.24, -7, "out"],
  [BECKON + 0.3, 0, "sway"],
];
/** What the four do with their heads after the fall. */
const stare = (later) => [
  [FALL + 0.1 + later, 0],
  [FALL + 0.2 + later, 24, "out"],
  [BACK - 0.02 + later * 0.4, 24],
  [BACK + 0.16 + later * 0.4, -26, "out"],
  [BECKON + 0.1 + later * 0.4, -20, "sway"],
  [BECKON + 0.4 + later * 0.4, 0, "sway"],
];

function bird(name, { sides, nods, lean = [], puff = [] }) {
  const { land, hop, leave } = FLOCK[name];
  const lead = name === "lead";
  const place = way(name);
  const down = land - ARRIVE * (1 - FLARE);
  const [arrive, start] = [
    swap(down - 0.05, 1),
    swap(lead ? FALL + 0.3 : leave + 0.08, 1),
  ];
  const flap = (from, to, beats, high = 82) =>
    Array.from({ length: beats }, (_, index) => {
      const beat = (to - from) / beats;
      return [
        [from + index * beat, high, "sway"],
        [from + (index + 0.45) * beat, -30, "sway"],
      ];
    }).flat();
  const { off, comes } = flight(name);
  const appear = (at) => [
    [at, 0],
    [at + 0.16, 1, "out"],
  ];
  const vanish = (at) => [
    [at - 0.24, 1],
    [at, 0, "in"],
  ];
  const crouch = lead
    ? []
    : [
        [leave - 0.16, 1],
        [leave - 0.03, [1.12, 0.78], "sway"],
        [leave + 0.06, [0.94, 1.1], "out"],
      ];
  return {
    parts: {
      [name]: {},
      [`${name}-sit`]: { in: name },
      [`${name}-head`]: { in: `${name}-sit`, pin: [3, -9] },
      [`${name}-wing`]: { in: `${name}-sit`, pin: [2.6, -8] },
      [`${name}-dart`]: { in: name, pin: [0, -5] },
    },
    poses: {
      [name]: {
        xy: (at) => place(at).slice(0, 2),
        r: (at) => place(at)[2],
        o: [
          [0, 0],
          ...appear(land - ARRIVE),
          ...(lead
            ? [
                [FALL + 0.36, 0, "cut"],
                [BACK, 1, "cut"],
              ]
            : []),
          ...vanish(off + START),
          ...appear(comes),
          ...vanish(GO + OFF),
        ],
      },
      [`${name}-dart`]: {
        o: [[0, 1], ...arrive.out.o, ...start.in.o],
        // The card is exchanged between the first way and the second.
        s: sequence(
          size(name).slice(0, 2),
          [
            [land - ARRIVE, FAR],
            [down - 0.05, 1, "drop"],
          ],
          arrive.out.s.slice(1),
          start.in.s,
          size(name).slice(lead ? 3 : 4),
        ),
      },
      [`${name}-sit`]: {
        o: [[0, 0], ...arrive.in.o, ...start.out.o],
        s: chain(
          [[0, 1]],
          arrive.in.s,
          squash(land),
          squash(hop + HOP, 0.7),
          puff,
          crouch,
          start.out.s,
        ),
        r: chain(
          [[0, 0]],
          [
            [hop - 0.12, 0],
            [hop, 7, "in"],
            [hop + HOP, -5, "sway"],
            [hop + HOP + 0.2, 0, "sway"],
          ],
          lean,
        ),
      },
      [`${name}-head`]: {
        ...(sides.length && { s: looks(...sides) }),
        r: sequence(
          [[0, 0]],
          [
            [land, 6],
            [land + 0.12, 0, "out"],
          ],
          nods,
        ),
      },
      [`${name}-wing`]: {
        r: lead
          ? sequence(
              [[0, 82]],
              flap(down, land + 0.04, 2),
              [
                [land + 0.04, 76],
                [land + 0.2, 0, "out"],
              ],
              [[TIP, 0]],
              [[TIP + 0.08, TEETER, "out"]],
              flap(TIP + 0.08, FALL - 0.36, 4, TEETER),
              [
                [FALL - 0.36, TEETER, "out"],
                [FALL, TEETER],
                [FALL + 0.2, 124, "out"],
              ],
            )
          : sequence(
              [[0, 82]],
              flap(down, land + 0.04, 2),
              [
                [land + 0.04, 76],
                [land + 0.2, 0, "out"],
              ],
              [
                [leave - 0.1, 0],
                [leave, 88, "in"],
                [leave + 0.09, -30, "out"],
                [leave + 0.16, 60, "sway"],
              ],
            ),
      },
    },
  };
}

const acts = {
  lead: bird("lead", {
    // Looks over at the late one, then down where the wire ends.
    sides: [
      [2.5, -1],
      [3.1, 1],
      [LOOK + 0.2, -1],
      [5.98, 1],
    ],
    nods: [
      [6.12, 0],
      [6.22, 26, "out"],
      [6.6, 26],
      [6.7, 0, "out"],
      [TIP, 0],
      [FALL - 0.36, -8, "sway"],
      [FALL - 0.3, 22, "out"],
      [FALL, 22],
    ],
    lean: [
      [PUFF + 0.06, 0],
      [PUFF + 0.3, 15, "out"],
      ...shake(PUFF + 0.32, FALL - 0.36, {
        hz: 2.4,
        amount: -13,
        around: 13,
        fade: 0.5,
      }).slice(1),
      [FALL - 0.3, 24, "out"],
      [FALL, 24],
    ],
  }),
  b: bird("b", {
    sides: [
      [2.2, -1],
      [2.85, 1],
      [LOOK + 0.13, -1],
      [5.3, 1],
      [8.42, -1],
      [8.86, 1],
    ],
    nods: [
      [PUFF - 0.3, 0],
      [PUFF, -16, "sway"],
      [PUFF + 0.5, -16],
      [PUFF + 0.62, 0, "out"],
      ...stare(0),
    ],
    // It only makes itself comfortable.
    lean: peer(15, 0),
    puff: [
      [PUFF - 0.24, 1],
      [PUFF + 0.2, [1.26, 1.12], "spring"],
      [PUFF + 0.86, [1.26, 1.12]],
      [FALL + 0.12, 1, "out"],
    ],
  }),
  c: bird("c", {
    sides: [
      [2.32, 1],
      [2.75, -1],
      [3.2, 1],
      [LOOK + 0.07, -1],
      [4.96, 1],
      [8.52, 1],
    ],
    nods: [
      [6.2, 0],
      [6.3, 12, "out"],
      [6.62, 12],
      [6.72, 0, "out"],
      ...stare(0.06),
    ],
    lean: peer(12, 0.07),
  }),
  d: bird("d", {
    sides: [
      [2.62, 1],
      [LOOK, -1],
      [4.62, 1],
    ],
    nods: [
      [4.02, 0],
      [4.12, -14, "out"],
      [4.5, -14],
      [4.6, 0, "out"],
      ...stare(0.12),
    ],
    lean: peer(10, 0.15),
  }),
  late: bird("late", {
    sides: [],
    // Greets everybody, and pushes.
    nods: [
      [4.08, 0],
      [4.18, 20, "out"],
      [4.32, -6, "sway"],
      [4.46, 0, "sway"],
      ...stare(0.18),
    ],
    lean: [
      [4.48, 0],
      [4.68, 13, "in"],
      [4.95, 13],
      [5.2, 0, "sway"],
      ...peer(9, 0.24),
    ],
  }),
};

export default {
  scene: "room-on-the-wire",
  seconds: END,
  prefix: "anniversary",
  parts: {
    posts: {},
    wire: { in: "posts", pin: [LEFT, TOP] },
    ...Object.assign({}, ...NAMES.map((name) => acts[name].parts)),
    feather: {},
  },
  poses: {
    posts: {
      y: [
        [0, 26],
        [0.2, 26],
        [0.62, 0, "spring"],
        [SINK, 0],
        [SINK + 0.36, 26, "in"],
      ],
    },
    // The wire is drawn with a sag of 5 px.
    wire: { s: (at) => [1, sag(at) / 5] },
    ...Object.assign({}, ...NAMES.map((name) => acts[name].poses)),
    feather: {
      o: [
        [0, 0],
        [FALL + 0.08, 1, "cut"],
      ],
      x: [
        [0, 193],
        [FALL + 0.08, 193],
        [FALL + 0.5, 200, "out"],
        [FALL + 0.95, 193, "sway"],
        [FALL + 1.4, 201, "sway"],
        [FALL + 1.8, 195, "sway"],
      ],
      y: [
        [0, 10],
        [FALL + 0.08, 10],
        [FALL + 0.3, 6, "out"],
        [FALL + 0.5, 11, "sway"],
        [FALL + 0.72, 14, "sway"],
        [FALL + 0.95, 19, "sway"],
        [FALL + 1.18, 21, "sway"],
        [FALL + 1.4, 27, "sway"],
        [FALL + 1.8, 40, "sway"],
      ],
      r: [
        [0, 0],
        [FALL + 0.08, 0],
        [FALL + 0.5, 36, "out"],
        [FALL + 0.95, -34, "sway"],
        [FALL + 1.4, 34, "sway"],
        [FALL + 1.8, -24, "sway"],
      ],
    },
  },
};
