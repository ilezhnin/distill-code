// Turns a score into tracks: pins, solved legs, loose parts, and what is wrong with them.
import { between, easeCss, fitKeys, mix, valueAt } from "./keys.mjs";

const RATE = 60;
const DEGREES = 180 / Math.PI;
/** What a drawing may be off, in px. The two bones of a leg add up. */
const SLACK = 0.18;
const LEG_SLACK = 0.1;
/** What a foot that stands may move, in px. */
const SLIDE = 0.4;
const CHANNELS = ["x", "y", "xy", "r", "s", "o"];

const times = (seconds) =>
  Array.from(
    { length: Math.round(seconds * RATE) + 1 },
    (_, index) => index / RATE,
  );
const turn = ([x, y], degrees) => {
  const [sin, cos] = [Math.sin(degrees / DEGREES), Math.cos(degrees / DEGREES)];
  return [x * cos - y * sin, x * sin + y * cos];
};
/** Values sampled at RATE as a track. */
const sampled = (samples) => {
  const track = (seconds) => {
    const step = Math.min(samples.length - 1, Math.max(0, seconds * RATE));
    const low = Math.floor(step);
    return mix(
      samples[low],
      samples[Math.min(low + 1, samples.length - 1)],
      step - low,
    );
  };
  track.samples = samples;
  return track;
};

/** A size may be one number or [across, up]. */
const pairs = (track) =>
  typeof track === "function"
    ? track
    : track.map(([at, size, ease]) => [
        at,
        Array.isArray(size) ? size : [size, size],
        ease,
      ]);

/** The puppets of a score at any moment. */
export function assemble(score) {
  for (const field of ["seconds", "parts"])
    if (!score[field]) throw new Error(`The score has no "${field}"`);
  const { seconds, floor = 34 } = score;
  const problems = [];
  const parts = {};
  for (const [name, { in: parent, pin = [0, 0] }] of Object.entries(
    score.parts,
  ))
    parts[name] = { parent, pin, tracks: {} };
  for (const [name, tracks] of Object.entries(score.poses ?? {})) {
    if (!parts[name])
      throw new Error(`poses.${name}: there is no part "${name}"`);
    for (const [channel, track] of Object.entries(tracks)) {
      if (!CHANNELS.includes(channel))
        throw new Error(`poses.${name}.${channel}: use ${CHANNELS.join(", ")}`);
      if (typeof track === "function") continue;
      track.forEach(([at, , ease], index) => {
        if (index && at <= track[index - 1][0])
          throw new Error(
            `poses.${name}.${channel}: ${at} s comes after ${track[index - 1][0]} s`,
          );
        if (ease && !easeCss(ease))
          throw new Error(`poses.${name}.${channel}: no ease "${ease}"`);
      });
    }
    Object.assign(
      parts[name].tracks,
      tracks,
      tracks.s && { s: pairs(tracks.s) },
    );
  }
  for (const { parent } of Object.values(parts)) {
    if (parent && !parts[parent] && !score.legs?.[parent])
      throw new Error(`There is no part "${parent}" to pin something to`);
  }

  const own = (name, channel, at, rest) => {
    const track = parts[name].tracks[channel];
    return track ? valueAt(track, at) : rest;
  };
  /** How far a part is turned on the stage, and -1 if it is mirrored there. */
  const stance = (name, at) => {
    if (!name) return [0, 1];
    const [turned, side] = stance(parts[name].parent, at);
    const [sx, sy] = own(name, "s", at, [1, 1]);
    return [
      turned + side * own(name, "r", at, 0),
      side * (sx * sy < 0 ? -1 : 1),
    ];
  };
  /** A point of a part on the stage. */
  const place = (name, [x, y], at) => {
    if (!name) return [x, y];
    const { parent, pin } = parts[name];
    const [sx, sy] = own(name, "s", at, [1, 1]);
    const [dx, dy] = turn([x * sx, y * sy], own(name, "r", at, 0));
    const [mx, my] = own(name, "xy", at, [
      own(name, "x", at, 0),
      own(name, "y", at, 0),
    ]);
    return place(parent, [pin[0] + mx + dx, pin[1] + my + dy], at);
  };
  /** A point of the stage as the part sees it. */
  const inside = (name, point, at) => {
    if (!name) return point;
    const { parent, pin } = parts[name];
    const [x, y] = inside(parent, point, at);
    const [mx, my] = own(name, "xy", at, [
      own(name, "x", at, 0),
      own(name, "y", at, 0),
    ]);
    const [dx, dy] = turn(
      [x - pin[0] - mx, y - pin[1] - my],
      -own(name, "r", at, 0),
    );
    const [sx, sy] = own(name, "s", at, [1, 1]);
    return [dx / sx, dy / sy];
  };

  for (const [name, leg] of Object.entries(score.legs ?? {}))
    solveLeg(name, leg);
  for (const [name, spring] of Object.entries(score.loose ?? {}))
    swing(name, spring);

  /** Two bones between a hip and a foot. At 0 degrees both point down. */
  function solveLeg(
    name,
    { in: parent, hip, bones: [thigh, shin], bend = 1, foot },
  ) {
    const angles = [[], []];
    let short = 0;
    let shortAt = 0;
    const target = (at) => footAt(foot, at);
    for (const at of times(seconds)) {
      const [fx, fy] = inside(parent, target(at), at);
      const [hx, hy] = hip;
      const far = Math.hypot(fx - hx, fy - hy);
      const reach = Math.min(
        thigh + shin - 0.01,
        Math.max(Math.abs(thigh - shin) + 0.01, far),
      );
      // In the air a leg that is too short only points at the ground.
      if (standsAt(target, at) && far - reach > short)
        [short, shortAt] = [far - reach, at];
      const open = Math.acos(
        (thigh ** 2 + reach ** 2 - shin ** 2) / (2 * thigh * reach),
      );
      const knee = Math.acos(
        (thigh ** 2 + shin ** 2 - reach ** 2) / (2 * thigh * shin),
      );
      const solved = [
        (Math.atan2(fy - hy, fx - hx) - bend * open) * DEGREES - 90,
        bend * (Math.PI - knee) * DEGREES,
      ];
      solved.forEach((degrees, joint) => {
        const before = angles[joint].at(-1) ?? 0;
        angles[joint].push(
          degrees + Math.round((before - degrees) / 360) * 360,
        );
      });
    }
    if (short > SLIDE)
      problems.push(
        `${name} is ${short.toFixed(1)} px too short at ${shortAt.toFixed(2)} s`,
      );
    parts[name] = {
      parent,
      pin: hip,
      tracks: { r: sampled(angles[0]) },
      reach: thigh + shin,
      slack: LEG_SLACK,
    };
    parts[`${name}-shin`] = {
      parent: name,
      pin: [0, thigh],
      tracks: { r: sampled(angles[1]) },
      reach: shin,
      slack: LEG_SLACK,
    };
    parts[name].foot = { part: `${name}-shin`, point: [0, shin], target };
  }

  /** Whether a foot rests on the floor from this frame to the next. */
  function standsAt(target, at) {
    const [a, b] = [target(at), target(Math.min(seconds, at + 1 / RATE))];
    return Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.02 && a[1] > floor - 0.5;
  }

  /** A foot between two keys. A key with `on` moves with a part, the others stand on the stage. */
  function footAt(keys, at) {
    const [from, to, share] = between(keys, at);
    const [a, b] = [from, to].map(([, point, , { on } = {}]) =>
      place(on, point, at),
    );
    const [x, y] = mix(a, b, share);
    return [x, y - (to[3]?.lift ?? 0) * 4 * share * (1 - share)];
  }

  /**
   * A part that follows late: it wants to keep its angle to its parent and to trail
   * behind the way its pin goes, and a damped spring takes it there.
   */
  function swing(
    name,
    {
      hz = 2.2,
      damping = 0.35,
      drag = 0.1,
      limit = 40,
      along = 180,
      hangs = false,
    },
  ) {
    if (!parts[name])
      throw new Error(`loose.${name}: there is no part "${name}"`);
    const { parent, pin, tracks } = parts[name];
    const rest = tracks.r;
    const restAt = (at) => (rest ? valueAt(rest, at) : 0);
    const omega = hz * 2 * Math.PI;
    const substeps = 6;
    const dt = 1 / RATE / substeps;
    // On the stage. A part in a mirrored puppet turns the other way.
    let [turned, side] = stance(parent, 0);
    let [now, speed] = [(hangs ? 0 : turned) + side * restAt(0), 0];
    const samples = times(seconds).map((at) => {
      if (at > 0) {
        const before = side * (now - turned);
        const sideBefore = side;
        [turned, side] = stance(parent, at);
        if (side !== sideBefore)
          [now, speed] = [turned + side * before, -speed];
        const wanted = (hangs ? 0 : turned) + side * restAt(at);
        const [x0, y0] = place(parent, pin, at - 1 / RATE);
        const [x1, y1] = place(parent, pin, at);
        const [vx, vy] = [(x1 - x0) * RATE, (y1 - y0) * RATE];
        for (let step = 0; step < substeps; step++) {
          const [dx, dy] = turn([side, 0], now + side * along);
          const push = limit * Math.tanh((drag * (dy * vx - dx * vy)) / limit);
          speed +=
            (omega ** 2 * (wanted + push - now) - 2 * damping * omega * speed) *
            dt;
          now += speed * dt;
        }
      }
      return side * (now - turned);
    });
    tracks.r = sampled(samples);
  }

  return { ...score, floor, parts, place, standsAt, problems };
}

/** The keys that go into the css. A track that was sampled gets the fewest that do. */
function keysOf(track, seconds, slack) {
  if (typeof track !== "function") return track;
  const samples =
    track.samples?.map((value, index) => [index / RATE, value]) ??
    times(seconds).map((at) => [at, track(at)]);
  return fitKeys(samples, slack);
}

/** One track for x and y. Where they keep different time it is sampled. */
function joinXY(x = [[0, 0]], y = [[0, 0]], seconds) {
  if (typeof x === "function" || typeof y === "function") {
    return keysOf((at) => [valueAt(x, at), valueAt(y, at)], seconds, SLACK);
  }
  const ends = [...new Set([...x, ...y].map(([at]) => at))].sort(
    (a, b) => a - b,
  );
  let sampledSome = false;
  const both = (at) => [valueAt(x, at), valueAt(y, at)];
  const keys = [[ends[0], both(ends[0])]];
  for (let index = 1; index < ends.length; index++) {
    const [start, end] = [ends[index - 1], ends[index]];
    const middle = (start + end) / 2;
    const moving = [x, y]
      .map((track) => {
        const [from, to] = between(track, middle);
        if (from === to || from[1] === to[1]) return undefined;
        return {
          ease: to[2] ?? "sway",
          whole: from[0] === start && to[0] === end,
        };
      })
      .filter(Boolean);
    const eases = new Set(moving.map(({ ease }) => ease));
    if (moving.every(({ whole }) => whole) && eases.size < 2) {
      keys.push([end, both(end), [...eases][0] ?? "linear"]);
      continue;
    }
    sampledSome = true;
    const steps = Math.max(2, Math.ceil((end - start) * RATE));
    const samples = Array.from({ length: steps + 1 }, (_, step) => {
      const at = start + ((end - start) * step) / steps;
      return [at, both(at)];
    });
    keys.push(...fitKeys(samples, SLACK).slice(1));
  }
  return Object.assign(keys, { sampled: sampledSome });
}

/** From the first moment to the last. Without a key there css takes the part's rest. */
const whole = (name, keys, seconds) => {
  const wrong = keys.find(
    ([, value]) => ![value].flat().every(Number.isFinite),
  );
  if (wrong) throw new Error(`${name} has no number at ${wrong[0]} s`);
  const [first, last] = [keys[0], keys.at(-1)];
  return [
    ...(first[0] > 0 ? [[0, first[1]]] : []),
    ...keys,
    ...(last[0] < seconds ? [[seconds, last[1], "linear"]] : []),
  ];
};

/** What the css of a part has to say, each a list of keys. */
export function compile({ parts, seconds }) {
  return Object.fromEntries(
    Object.entries(parts).map(
      ([name, { tracks, reach = 8, slack = SLACK }]) => {
        const { x, y, xy, r, s, o } = tracks;
        if (xy && (x || y)) throw new Error(`${name} has xy and also x or y`);
        const joined = (x || y) && joinXY(x, y, seconds);
        // Two properties can keep two times. "transform" comes after the turn and the
        // size, so this is only for parts that have neither.
        const apart =
          joined?.sampled && !r && !s && Array.isArray(x) && Array.isArray(y);
        const channels = {
          move: xy
            ? keysOf(xy, seconds, SLACK)
            : apart
              ? x.map(([at, value, ease]) => [at, [value, 0], ease])
              : joined,
          rise: apart && y,
          turn: r && keysOf(r, seconds, (slack / reach) * DEGREES),
          size: s && keysOf(s, seconds, 0.012),
          show: o && keysOf(o, seconds, 0.02),
        };
        return [
          name,
          Object.fromEntries(
            Object.entries(channels)
              .filter(([, keys]) => keys)
              .map(([channel, keys]) => [
                channel,
                whole(`${name}, ${channel},`, keys, seconds),
              ]),
          ),
        ];
      },
    ),
  );
}

/** Feet that slide and values that jump, measured on the keys that go into the css. */
export function inspect(puppets, compiled) {
  const { parts, seconds, floor, stands = {}, standsAt, problems } = puppets;
  const found = [...problems];
  const final = assemble({
    seconds,
    parts: Object.fromEntries(
      Object.entries(parts).map(([name, { parent, pin }]) => [
        name,
        { in: parent, pin },
      ]),
    ),
  });
  for (const [name, { move, rise, turn, size, show }] of Object.entries(
    compiled,
  )) {
    const way = rise
      ? { x: move.map(([at, [across], ease]) => [at, across, ease]), y: rise }
      : move && { xy: move };
    final.parts[name].tracks = {
      ...way,
      ...(turn && { r: turn }),
      ...(size && { s: size }),
      ...(show && { o: show }),
    };
  }

  const shown = (name, at) => {
    for (let part = name; part; part = final.parts[part].parent) {
      const { o } = final.parts[part].tracks;
      if (o && valueAt(o, at) < 0.02) return false;
    }
    // Under the floor nobody sees it.
    return final.place(name, [0, 0], at)[1] < 40;
  };
  const slides = (name, part, point, standing) => {
    let since;
    let worst = 0;
    let from;
    const report = (at) => {
      // Shorter than that it only passes the floor.
      if (worst > SLIDE && at - since > 0.08)
        found.push(
          `${name} slides ${worst.toFixed(1)} px while it stands, ${since.toFixed(2)} to ${at.toFixed(2)} s`,
        );
      since = undefined;
      worst = 0;
    };
    for (const at of times(seconds)) {
      const here = final.place(part, point, at);
      if (!shown(part, at) || !standing(at, here)) {
        if (since !== undefined) report(at);
        continue;
      }
      if (since === undefined) [since, from] = [at, here];
      worst = Math.max(worst, Math.abs(here[0] - from[0]));
    }
    if (since !== undefined) report(seconds);
  };
  for (const [name, { foot }] of Object.entries(parts)) {
    if (foot)
      slides(name, foot.part, foot.point, (at) => standsAt(foot.target, at));
  }
  for (const [name, points] of Object.entries(stands)) {
    for (const point of points) {
      const low = (at) => final.place(name, point, at)[1];
      slides(
        name,
        name,
        point,
        (at, [, y]) =>
          y > floor - 0.3 &&
          Math.abs(low(Math.min(seconds, at + 1 / RATE)) - y) < 0.1,
      );
    }
  }

  // A flick is quick, but it has a way to go. A jump is there in the next frame.
  const limits = { move: 14, rise: 14, turn: 60, size: 0.3, show: 0.5 };
  const units = {
    move: " px",
    rise: " px",
    turn: " degrees",
    size: "",
    show: "",
  };
  /** The frames a value goes on in one direction, over all the keys on that way. */
  const run = (keys, index) => {
    const change = (step) =>
      [keys[step][1]]
        .flat()
        .map((each, axis) => each - [keys[step - 1][1]].flat()[axis]);
    const same = (step) =>
      keys[step] &&
      step > 0 &&
      change(step).reduce(
        (sum, each, axis) => sum + each * change(index)[axis],
        0,
      ) > 0;
    let [first, last] = [index, index];
    while (same(first - 1)) first--;
    while (same(last + 1)) last++;
    return (keys[last][0] - keys[first - 1][0]) * RATE;
  };
  for (const [name, channels] of Object.entries(compiled)) {
    for (const [channel, keys] of Object.entries(channels)) {
      const [last] = keys.at(-1);
      if (last > seconds + 1e-6) {
        found.push(
          `${name}: the last key of its ${channel} is at ${last.toFixed(2)} s, after the end of the scene. CSS drops it`,
        );
      }
      const jumps = keys.slice(1).flatMap(([at, value, ease], index) => {
        const [start, from] = keys[index];
        const far = Array.isArray(value)
          ? Math.hypot(...value.map((each, axis) => each - from[axis]))
          : Math.abs(value - from);
        const frames = Math.max(1, (at - start) * RATE);
        const quick =
          channel === "size" || channel === "show"
            ? frames < 1.5 && run(keys, index + 1) < 2.5
              ? far
              : 0
            : far / frames;
        return quick > limits[channel] &&
          ease !== "cut" &&
          shown(name, start) &&
          shown(name, at)
          ? [[at, quick]]
          : [];
      });
      if (!jumps.length) continue;
      const [at, worst] = jumps.reduce((most, jump) =>
        jump[1] > most[1] ? jump : most,
      );
      const more =
        jumps.length > 1 ? ` and ${jumps.length - 1} more times` : "";
      found.push(
        `${name} jumps ${+worst.toFixed(1)}${units[channel]} in a frame at ${at.toFixed(2)} s${more}`,
      );
    }
  }
  return found;
}

const PROPERTIES = {
  move: ["translate", ([x, y]) => `${px(x)} ${px(y)}`],
  rise: ["transform", (y) => `translateY(${px(y)})`],
  turn: ["rotate", (degrees) => `${+degrees.toFixed(1)}deg`],
  size: [
    "scale",
    (size) => [...new Set(size.map((each) => +each.toFixed(3)))].join(" "),
  ],
  show: ["opacity", (share) => `${+share.toFixed(2)}`],
};
const px = (value) =>
  Math.abs(value) < 0.005 ? "0" : `${+value.toFixed(2)}px`;

/** The css of one scene: where every part is pinned, and one @keyframes for each way it moves. */
export function writeCss({ parts, seconds, prefix, scene }, compiled) {
  if (!prefix || !scene)
    throw new Error(
      'The score needs a "prefix" and a "scene", they name the css classes',
    );
  const rules = [];
  const frames = [];
  for (const [name, { pin }] of Object.entries(parts)) {
    const part = `${prefix}-${scene}-${name}`;
    const animations = [];
    for (const [channel, keys] of Object.entries(compiled[name])) {
      const [property, print] = PROPERTIES[channel];
      const eases = keys.slice(1).map(([, , ease = "sway"]) => ease);
      const usual = eases.reduce(
        (best, ease) => (count(eases, ease) > count(eases, best) ? ease : best),
        eases[0] ?? "linear",
      );
      const id = `${part}-${channel}`;
      animations.push(`${id} ${seconds}s ${easeCss(usual)} both`);
      const lines = keys.map(([at, value], index) => {
        const ease = keys[index + 1]?.[2] ?? "sway";
        const timing =
          index < keys.length - 1 && ease !== usual
            ? ` animation-timing-function: ${easeCss(ease)};`
            : "";
        return `  ${+((at / seconds) * 100).toFixed(2)}% { ${property}: ${print(value)};${timing} }`;
      });
      frames.push(
        `/* biome-ignore format: one pose a line */\n@keyframes ${id} {\n${lines.join("\n")}\n}`,
      );
    }
    const pinned = [
      px(pin[0]) !== "0" && `  left: ${px(pin[0])};`,
      px(pin[1]) !== "0" && `  top: ${px(pin[1])};`,
    ];
    const runs =
      animations.length > 1
        ? `  animation:\n${animations.map((run, index) => wrap(`    ${run}${index < animations.length - 1 ? "," : ";"}`)).join("\n")}`
        : wrap(`  animation: ${animations[0]};`);
    const lines = [...pinned, animations.length > 0 && runs].filter(Boolean);
    if (lines.length) rules.push(`.${part} {\n${lines.join("\n")}\n}`);
  }
  return [...rules, ...frames].join("\n");
}
const count = (list, item) => list.filter((each) => each === item).length;

/** Breaks a line as Biome does, so that its check has nothing to say about the css. It does not count the mark at the end. */
function wrap(line) {
  const words = line.trim().split(/(?<!,) /);
  const lines = [
    line.slice(0, line.length - line.trimStart().length) + words.shift(),
  ];
  for (const word of words) {
    if (`${lines.at(-1)} ${word}`.replace(/[;,]$/, "").length > 80)
      lines.push(`    ${word}`);
    else lines.push(`${lines.pop()} ${word}`);
  }
  return lines.join("\n");
}
