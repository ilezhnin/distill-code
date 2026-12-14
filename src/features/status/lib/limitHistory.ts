import { z } from "zod";
import type { UsageSection } from "./rateLimitTypes";

const hour = 3600000;
const period = z.object({
  end: z.number().positive(),
  minutes: z.number().positive(),
  samples: z.array(z.tuple([z.number(), z.number().min(0).max(100)])),
});
export type Period = z.infer<typeof period>;
export type History = Record<string, Period[]>;

export function parseHistory(raw: unknown): History {
  const history: History = {};
  for (const [key, value] of Object.entries(
    z.record(z.string(), z.unknown()).parse(raw),
  )) {
    if (!key.startsWith("[")) continue;
    const parsed = z.array(period).safeParse(value);
    if (parsed.success) history[key] = parsed.data.slice(0, 4);
    else console.error("Invalid quota history series", parsed.error);
  }
  return history;
}

export function seriesKey(
  provider: string,
  account: string,
  section: UsageSection,
) {
  return JSON.stringify([provider, account, section.key]);
}

// Use provider reset boundaries, not calendar days. Bound storage to roughly
// one observation per chart pixel, preserving the first and latest readings.
export function appendReading(
  periods: Period[],
  section: UsageSection,
  at: number,
): Period[] {
  const {
    resetsAt: end,
    windowMinutes: minutes,
    usedPercent: used,
  } = section.window;
  const span = minutes * 60000;
  if (
    !end ||
    !Number.isFinite(end) ||
    !Number.isFinite(at) ||
    at < end - span ||
    at >= end
  )
    return periods;
  const current = periods[0];
  const last = current?.samples.at(-1);
  if (last && at <= last[0]) return periods;
  const point: [number, number] = [at, used];
  // Some providers round the reset timestamp on each read.
  if (
    !current ||
    Math.abs(end - current.end) > 60000 ||
    minutes !== current.minutes
  ) {
    return [
      { end, minutes, samples: [point] },
      ...periods.filter((p) => p.end <= at).slice(0, 3),
    ];
  }
  const samples = current.samples.slice();
  const anchor = samples.at(-2);
  if (anchor && last && last[0] - anchor[0] < span / 600) samples.pop();
  samples.push(point);
  return [{ end, minutes, samples }, ...periods.slice(1)];
}

export function progress(p: Period, at: number) {
  return Math.max(0, Math.min(1, 1 - (p.end - at) / (p.minutes * 60000)));
}

// A trailing 5% of the window (15 minutes for a five-hour quota)
// smooths providers reporting only whole percentages. Never average
// across a refund, a missing stretch or a different reset period.
export function burnRates(period: Period) {
  const span = period.minutes * 60000;
  const width = Math.min(span / 20, 6 * hour);
  const segments: { x: number; rate: number }[][] = [];
  let first = 0;
  for (let i = 1; i < period.samples.length; i++) {
    const [at, used] = period.samples[i];
    const [prev, prior] = period.samples[i - 1];
    if (at <= prev || at - prev > width || used < prior) {
      first = i;
      continue;
    }
    if (first === i - 1) segments.push([]);
    while (at - period.samples[first][0] > width) first++;
    const [start, base] = period.samples[first];
    if (at - start < 60000) continue;
    segments[segments.length - 1].push({
      x: progress(period, at),
      rate: ((used - base) * hour) / (at - start),
    });
  }
  return segments.filter((segment) => segment.length);
}

// Intersect the same line segments as the chart with the even-pace line.
// Intervals stop at gaps so a missing sample cannot flag an entire session.
export function aboveBudget(
  curves: ReturnType<typeof burnRates>,
  target: number,
) {
  const intervals: { start: number; end: number }[] = [];
  for (const points of curves) {
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i];
      if (a.rate <= target && b.rate <= target) continue;
      const cross = () =>
        a.x + ((b.x - a.x) * (target - a.rate)) / (b.rate - a.rate);
      const start = a.rate > target ? a.x : cross();
      const end = b.rate > target ? b.x : cross();
      const prev = intervals.at(-1);
      if (prev && prev.end === start) prev.end = end;
      else intervals.push({ start, end });
    }
  }
  return intervals;
}

// Extrapolate the recent observed change. Never assume a zero at startup,
// extrapolate past a reset, or carry a trend over a refund or a long gap.
export function forecast(p: Period, now: number) {
  const last = p.samples.at(-1);
  if (!last || now >= p.end || now - last[0] > 15 * 60000 || last[1] >= 100)
    return null;
  const lookback = Math.min(24 * hour, (p.minutes * 60000) / 5);
  let first = last;
  for (let i = p.samples.length - 2; i >= 0; i--) {
    const sample = p.samples[i];
    if (
      last[0] - sample[0] > lookback ||
      sample[1] > first[1] ||
      first[0] - sample[0] > Math.min(lookback / 2, 2 * hour)
    )
      break;
    first = sample;
  }
  const elapsed = last[0] - first[0];
  if (elapsed < 600000) return null;
  const rate = ((last[1] - first[1]) * hour) / elapsed;
  const hit = rate > 0 ? last[0] + ((100 - last[1]) * hour) / rate : Infinity;
  if (hit <= now) return null;
  return {
    rate,
    elapsed,
    hit: hit < p.end ? hit : null,
    atReset: Math.min(100, last[1] + (rate * (p.end - last[0])) / hour),
  };
}
