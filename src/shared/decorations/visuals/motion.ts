import type { Binding, Channel, Curve, Node, Pose, Track } from "../contract";

const limits: Record<Channel, number> = {
  tx: 8192,
  ty: 8192,
  dy: 8192,
  ux: 4,
  uy: 4,
  angle: 36000,
  tiltX: 36000,
  turnY: 36000,
  innerX: 36000,
  sx: 10,
  sy: 10,
  skewX: 75,
  opacity: 1,
};
export const radians = Math.PI / 180;

export function strength(node: Node, intensity: number) {
  if (!intensity) return 0;
  const [lo, hi] = node.appear ?? [0, 0];
  const gate =
    lo === hi
      ? Number(intensity >= lo)
      : Math.min(1, Math.max(0, (intensity - lo) / (hi - lo)));
  switch (node.response) {
    case "linear":
      return gate * intensity;
    case "saturate":
      return gate * Math.min(1, 2 * intensity);
    case "offset":
      return gate * Math.min(1, 0.3 + 1.4 * intensity);
    case "quadratic":
      return gate * (1 - 0.9 * (1 - intensity) ** 2);
    case "gentle":
      return gate * (0.2 + 0.6 * intensity);
    default:
      return gate;
  }
}

function bezier(t: number, a: number, b: number) {
  const s = 1 - t;
  return 3 * s * t * (a * s + b * t) + t ** 3;
}

// Last point with offset <= p. Both keys and polyline curves are sorted.
function interval(points: number[][], p: number) {
  let lo = 0;
  let hi = points.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1;
    if (points[mid][0] <= p) lo = mid;
    else hi = mid;
  }
  return lo;
}

export function ease(curve: Curve, p: number): number {
  if (p === 0 || p === 1 || curve === "linear") return p;
  if (curve === "hold") return 0;
  if (curve === "jump") return 1;
  if ("steps" in curve) return Math.floor(curve.steps * p) / curve.steps;
  if (typeof curve[0] === "number") {
    const [x1, y1, x2, y2] = curve as [number, number, number, number];
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 26; i++) {
      const t = (lo + hi) / 2;
      if (bezier(t, x1, x2) < p) lo = t;
      else hi = t;
    }
    return bezier((lo + hi) / 2, y1, y2);
  }
  const points = curve as [number, number][];
  const j = interval(points, p);
  const [x, y] = points[j];
  const [end, value] = points[j + 1];
  return y + (value - y) * ((p - x) / (end - x));
}

export function progress(track: Track, elapsed: number) {
  const u = Math.max(0, (elapsed - track.delayMs) / track.durationMs);
  const iteration = track.loop ? Math.floor(u) : 0;
  const fraction = track.loop ? u - iteration : Math.min(u, 1);
  const reverse =
    track.direction === "reverse" ||
    (track.direction === "alternate" && iteration % 2 === 1) ||
    (track.direction === "alternate-reverse" && iteration % 2 === 0);
  return reverse ? 1 - fraction : fraction;
}

export function sample(
  node: Node,
  curves: Curve[],
  elapsed: number | null,
  {
    txGain,
    tyGain,
    sx,
    sy,
  }: Pick<Binding, "txGain" | "tyGain" | "sx" | "sy"> = {},
): Pose {
  if (
    (elapsed === null || !node.tracks?.length) &&
    txGain === undefined &&
    tyGain === undefined &&
    sx === undefined &&
    sy === undefined
  )
    return node.base ?? {};
  const pose = { ...node.base };
  if (sx !== undefined) pose.sx = sx;
  if (sy !== undefined) pose.sy = sy;
  if (elapsed !== null) {
    for (const track of node.tracks ?? []) {
      const p = progress(track, elapsed);
      const k = interval(track.keys, p);
      const a = track.keys[k];
      const b = track.keys[k + 1];
      const fraction = ease(curves[a[1]], (p - a[0]) / (b[0] - a[0]));
      for (let i = 0; i < track.fields.length; i++) {
        const field = track.fields[i];
        const value =
          p === b[0] ? b[i + 2] : a[i + 2] + (b[i + 2] - a[i + 2]) * fraction;
        // Translation overshoot is clamped only after its measured gain.
        if (field === "tx" || field === "ty") {
          pose[field] = value;
          continue;
        }
        const max = limits[field];
        pose[field] = Math.max(
          field === "opacity" ? 0 : -max,
          Math.min(max, value),
        );
      }
    }
  }
  if (pose.tx !== undefined)
    pose.tx = Math.max(
      -limits.tx,
      Math.min(limits.tx, pose.tx * (txGain ?? 1)),
    );
  if (pose.ty !== undefined)
    pose.ty = Math.max(
      -limits.ty,
      Math.min(limits.ty, pose.ty * (tyGain ?? 1)),
    );
  return pose;
}

// Flatten Rx Ry Rx only after multiplication. Canvas takes columns first.
export function projection(
  { tiltX = 0, turnY = 0, innerX = 0 }: Pose,
  face: Node["face"],
) {
  const x = tiltX * radians;
  const y = turnY * radians;
  const z = innerX * radians;
  const a = Math.cos(y);
  const b = Math.sin(x) * Math.sin(y);
  const c = Math.sin(y) * Math.sin(z);
  const d = Math.cos(x) * Math.cos(z) - Math.sin(x) * a * Math.sin(z);
  const det = a * d - b * c;
  if (
    Math.abs(det) <= 1e-12 ||
    (face === "front" && det < 0) ||
    (face === "back" && det > 0)
  )
    return null;
  return [a, b, c, d] as const;
}

export function envelope(t: number) {
  const curve: Curve = [0.42, 0, 0.58, 1];
  if (t < 0.04) return ease(curve, Math.max(0, t) / 0.04);
  if (t <= 0.95) return 1;
  return t >= 0.99 ? 0 : 1 - ease(curve, (t - 0.95) / 0.04);
}
