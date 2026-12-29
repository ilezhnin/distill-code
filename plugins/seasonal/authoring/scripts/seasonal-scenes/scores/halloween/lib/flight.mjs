/** A flight through points, [seconds, x, y], that stops at none of them. Returns x and y. */
export function flight(points) {
  const last = points.length - 1;
  const at = (axis) => (seconds) => {
    const next = points.findIndex(([time]) => time > seconds);
    if (next === 0) return points[0][axis];
    if (next < 0) return points[last][axis];
    const [from, to] = [points[next - 1], points[next]];
    const long = to[0] - from[0];
    const slope = (a, b) => ((b[axis] - a[axis]) / (b[0] - a[0])) * long;
    const leave = next === 1 ? 0 : slope(points[next - 2], to);
    const come = next === last ? 0 : slope(from, points[next + 1]);
    const [t, t2, t3] = [1, 2, 3].map(
      (power) => ((seconds - from[0]) / long) ** power,
    );
    return (
      (2 * t3 - 3 * t2 + 1) * from[axis] +
      (t3 - 2 * t2 + t) * leave +
      (3 * t2 - 2 * t3) * to[axis] +
      (t3 - t2) * come
    );
  };
  return { x: at(1), y: at(2) };
}

export const clamp = (value, most) => Math.max(-most, Math.min(most, value));

/** Degrees a flyer leans the way it flies, and none from `rest` on. */
export const lean =
  ({ x }, rest, most = 17) =>
  (at) =>
    at > rest
      ? 0
      : clamp((x(at + 0.06) - x(at - 0.06)) * 1.5, most) *
        Math.min(1, (rest - at) / 0.2);
