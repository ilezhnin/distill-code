// The snow that the sleigh drives on, and tracks that are put together from others.
import { between, fitKeys, mix, valueAt } from "../../../keys.mjs";

const RAD = Math.PI / 180;

/** How high the ground is at any x, on the smooth line that hill() of the kit draws. */
export function ground(points) {
  const near = (index) =>
    points[Math.min(points.length - 1, Math.max(0, index))];
  const line = points.slice(1).flatMap((_, index) => {
    const [a, b, c, d] = [-1, 0, 1, 2].map((offset) => near(index + offset));
    return Array.from({ length: 48 }, (_, step) => {
      const t = step / 48;
      return [0, 1].map(
        (axis) =>
          0.5 *
          (2 * b[axis] +
            (c[axis] - a[axis]) * t +
            (2 * a[axis] - 5 * b[axis] + 4 * c[axis] - d[axis]) * t ** 2 +
            (3 * b[axis] - a[axis] - 3 * c[axis] + d[axis]) * t ** 3),
      );
    });
  });
  line.push(points.at(-1));
  return (x) => {
    const found = line.findIndex(([at]) => at > x);
    const next = Math.max(1, found < 0 ? line.length - 1 : found);
    const [[x0, y0], [x1, y1]] = [line[next - 1], line[next]];
    return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  };
}

/** What stands on two points of the ground: their middle, and how it is tilted. */
export const over = (height, x, back, front) => {
  const [a, b] = [height(x + back), height(x + front)];
  return {
    y: a + ((b - a) * -back) / (front - back),
    r: Math.atan2(b - a, front - back) / RAD,
  };
};

/** A point of a thing that lies at { x, y, r }, on the stage. */
export const on = ({ x, y, r }, [px, py]) => {
  const [sin, cos] = [Math.sin(r * RAD), Math.cos(r * RAD)];
  return [x + px * cos - py * sin, y + px * sin + py * cos];
};

const sum = (a, b) =>
  Array.isArray(a) ? a.map((each, axis) => each + b[axis]) : a + b;
/** All tracks on top of each other. */
export const add =
  (...tracks) =>
  (at) =>
    tracks.map((track) => valueAt(track, at)).reduce(sum);

/**
 * A function as the fewest keys that stay within `slack` of it. The legs are solved on
 * what is drawn in the end, so no foot slides because a body was drawn a little off.
 */
export const keyed = (track, seconds, slack) =>
  fitKeys(
    Array.from({ length: Math.round(seconds * 60) + 1 }, (_, frame) => [
      frame / 60,
      valueAt(track, frame / 60),
    ]),
    slack,
  );

/** Where a foot without a leg of its own is. Keys as those of `legs`: on the stage, or with
 * `held` as points of the `thing` that takes it along. */
export const footing = (keys, thing) => (at) => {
  const [from, to, share] = between(keys, at);
  const [a, b] = [from, to].map(([, point, , { held } = {}]) =>
    held ? on(thing(at), point) : point,
  );
  const [x, y] = mix(a, b, share);
  return [x, y - (to[3]?.lift ?? 0) * 4 * share * (1 - share)];
};
