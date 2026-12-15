import { z } from "zod";
import type { UsageSection } from "./rateLimitTypes";

const hour = 3600000;
const weekMinutes = 7 * 24 * 60;
const comparisons = 3;
const period = z.object({
  end: z.number().positive(),
  minutes: z.number().positive(),
  samples: z.array(z.tuple([z.number(), z.number().min(0).max(100)])),
  restored: z.boolean().optional(),
});
export type Period = z.infer<typeof period>;
export type History = Record<string, Period[]>;
type Axis = Pick<Period, "end" | "minutes">;

// A chart week can start partway through a five-hour limit. Keep the
// overlapping cycle as well as the three comparison weeks.
function historySize(minutes: number) {
  return minutes < weekMinutes - 1
    ? Math.ceil(((comparisons + 1) * weekMinutes) / Math.max(299, minutes)) + 1
    : comparisons + 1;
}

export function parseHistory(raw: unknown): History {
  const history: History = {};
  for (const [key, value] of Object.entries(
    z.record(z.string(), z.unknown()).parse(raw),
  )) {
    if (!key.startsWith("[")) continue;
    const parsed = z.array(period).safeParse(value);
    if (parsed.success)
      history[key] = parsed.data.slice(
        0,
        historySize(parsed.data[0]?.minutes ?? weekMinutes),
      );
    else console.error("Invalid quota history series", parsed.error);
  }
  return history;
}

export function seriesKey(
  provider: string,
  account: string,
  section: Pick<UsageSection, "key">,
) {
  return JSON.stringify([provider, account, section.key]);
}

// Coalesce only flat stretches. A real change can arrive well before the
// next weekly sampling interval, including immediately after restoration.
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
      {
        end,
        minutes,
        samples: [point],
        ...(current?.restored && { restored: true }),
      },
      ...periods
        .filter((p) => p.end <= at || (p === current && last && used < last[1]))
        .slice(0, historySize(minutes) - 1),
    ];
  }
  const samples = current.samples.slice();
  const anchor = samples.at(-2);
  if (
    anchor &&
    last &&
    anchor[1] === used &&
    last[1] === used &&
    at - anchor[0] <= Math.max(5 * 60000, span / 600)
  )
    samples.pop();
  samples.push(point);
  return [{ ...current, end, minutes, samples }, ...periods.slice(1)];
}

type Reading = Axis & { at: number; used: number };

// Native snapshots predate the monitor. Keep live observations authoritative,
// even when they arrive while the local files are being read.
export function mergeReadings(live: Period[], readings: Reading[]): Period[] {
  const before = live[0]?.samples[0]?.[0] ?? Infinity;
  const earlier: Period[] = [];
  for (const { at, end, minutes, used } of [...readings].sort(
    (a, b) => a.at - b.at,
  )) {
    if (at >= before || at >= end || at < end - minutes * 60000) continue;
    let cycle = earlier.at(-1);
    if (
      !cycle ||
      Math.abs(cycle.end - end) > 60000 ||
      cycle.minutes !== minutes
    ) {
      cycle = { end, minutes, samples: [] };
      earlier.push(cycle);
    }
    const last = cycle.samples.at(-1);
    if (!last || at > last[0]) cycle.samples.push([at, used]);
  }
  // Each stored cycle may start partway through its own window. Restoring
  // one must not block the next, or replace any of its live observations.
  const periods = live.slice();
  for (const cycle of earlier) {
    const index = live.findIndex(
      (p) =>
        p.minutes === cycle.minutes && Math.abs(p.end - cycle.end) <= 60000,
    );
    if (index < 0) {
      periods.push(cycle);
      continue;
    }
    const stored = periods[index];
    const cutoff = stored.samples[0]?.[0] ?? Infinity;
    const samples = cycle.samples.filter(([at]) => at < cutoff);
    if (samples.length)
      periods[index] = { ...stored, samples: [...samples, ...stored.samples] };
  }
  periods.sort(
    (a, b) => (b.samples.at(-1)?.[0] ?? 0) - (a.samples.at(-1)?.[0] ?? 0),
  );
  return periods.slice(0, historySize(periods[0]?.minutes ?? weekMinutes));
}

export function progress(p: Axis, at: number) {
  return Math.max(0, Math.min(1, 1 - (p.end - at) / (p.minutes * 60000)));
}

// A trailing 5% of the window (15 minutes for a five-hour quota)
// smooths providers reporting only whole percentages. Never average
// across a refund, a missing stretch or a different reset period.
export function burnRates(
  period: Period,
  axis: Axis = period,
  showIntervals = false,
) {
  const span = period.minutes * 60000;
  const width = Math.min(span / 20, 6 * hour);
  const from = axis.end - axis.minutes * 60000;
  const segments: { x: number; rate: number }[][] = [];
  let segment: (typeof segments)[number] = [];
  let intervalStart = 0;
  const finishSegment = () => {
    if (!segment.length) return;
    // A single point is invisible in an SVG polyline. Show only the
    // measured interval, clipped to the visible day or week.
    if (showIntervals && segment.length === 1 && segment[0].x > 0)
      segment.unshift({
        x: progress(axis, intervalStart),
        rate: segment[0].rate,
      });
    segments.push(segment);
    segment = [];
  };
  let first = 0;
  for (let i = 1; i < period.samples.length; i++) {
    const [at, used] = period.samples[i];
    const [prev, prior] = period.samples[i - 1];
    if (at <= prev || at - prev > width || used < prior) {
      finishSegment();
      first = i;
      continue;
    }
    while (at - period.samples[first][0] > width) first++;
    const [start, base] = period.samples[first];
    if (at < from || at >= axis.end || at - start < 60000) continue;
    if (!segment.length) intervalStart = start;
    segment.push({
      x: progress(axis, at),
      rate: ((used - base) * hour) / (at - start),
    });
  }
  finishSegment();
  return segments;
}

export function isWeeklyQuota(minutes: number) {
  return Math.abs(minutes - weekMinutes) <= 1;
}

// Use the selected model's weekly clock when available. An unrelated
// model's reset cannot anchor a session or account-wide series.
export function weeklyAxis(
  sections: UsageSection[],
  selected: UsageSection | null,
  now: number,
): Axis | null {
  if (!selected) return null;
  const weekly = (s: UsageSection) => isWeeklyQuota(s.window.windowMinutes);
  const model = selected.modelId?.toLowerCase();
  const match = weekly(selected)
    ? selected
    : (sections.find(
        (s) =>
          model &&
          weekly(s) &&
          (s.key === "fableWeekly"
            ? model === "fable"
            : s.modelId?.toLowerCase() === model),
      ) ?? sections.find((s) => s.key === "weekly" && weekly(s)));
  if (!match) return null;
  const { resetsAt: end, windowMinutes: minutes } = match.window;
  return end && now >= end - minutes * 60000 && now < end
    ? { end, minutes }
    : null;
}

function localDay(now: number): Axis {
  const d = new Date(now);
  d.setHours(6, 0, 0, 0);
  if (d.getTime() > now) d.setDate(d.getDate() - 1);
  const start = d.getTime();
  // Move by calendar date so both ends stay at 06:00 across DST.
  const end = d.setDate(d.getDate() + 1);
  return { end, minutes: (end - start) / 60000 };
}

// Only the horizontal scale changes. Compute the rate within each actual
// quota cycle, including its lookback before the left edge of the chart.
export function chartHistory(
  periods: Period[],
  now: number,
  week: Axis | null,
) {
  const charts = [];
  // An early reset or a new grant can make nominal weeks overlap. Align
  // weekly series to their own reset clocks, never to a guessed prior date.
  if (week && periods[0] && isWeeklyQuota(periods[0].minutes)) {
    const current = periods.find((p) => Math.abs(p.end - week.end) <= 60000);
    charts.push({
      ...week,
      curves: current ? burnRates(current, week, true) : [],
    });
    for (const p of periods) {
      if (p.end >= week.end - 60000 || !isWeeklyQuota(p.minutes)) continue;
      const curves = burnRates(p, p, true);
      if (curves.length)
        charts.push({ end: p.end, minutes: p.minutes, curves });
      if (charts.length > comparisons) break;
    }
    return charts;
  }
  let axis = week ?? localDay(now);
  for (let i = 0; i <= comparisons; i++) {
    const start = axis.end - axis.minutes * 60000;
    const curves = periods
      .filter((p) => p.end > start && p.end - p.minutes * 60000 < axis.end)
      .reverse()
      .flatMap((p) => burnRates(p, axis, true));
    if (i === 0 || curves.length) charts.push({ ...axis, curves });
    axis = week ? { ...week, end: start } : localDay(start - 1);
  }
  return charts;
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

function freshReading(p: Period, now: number) {
  const last = p.samples.at(-1);
  if (
    !last ||
    now >= p.end ||
    last[0] > now ||
    now - last[0] > 15 * 60000 ||
    last[1] >= 100
  )
    return null;
  return last;
}

// Extrapolate the recent observed change. Never assume a zero at startup,
// extrapolate past a reset, or carry a trend over a refund or a long gap.
export function forecast(p: Period, now: number) {
  const last = freshReading(p, now);
  if (!last) return null;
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
  return project(last, p.end, now, elapsed, rate);
}

// Until there is a recent trend, the provider's percentage already tells us
// the average over the elapsed part of this cycle. It is not a past reading.
export function estimatePace(p: Period, now: number) {
  const recent = forecast(p, now);
  if (recent) return { ...recent, basis: "recent" as const };
  const last = freshReading(p, now);
  if (!last || last[1] <= 0) return null;
  const elapsed = last[0] - (p.end - p.minutes * 60000);
  if (
    elapsed < 60000 ||
    p.samples.some(([, value], i) => i > 0 && value < p.samples[i - 1][1])
  )
    return null;
  const projected = project(
    last,
    p.end,
    now,
    elapsed,
    (last[1] * hour) / elapsed,
  );
  return projected && { ...projected, basis: "cycle" as const };
}

function project(
  last: Period["samples"][number],
  end: number,
  now: number,
  elapsed: number,
  rate: number,
) {
  const hit = rate > 0 ? last[0] + ((100 - last[1]) * hour) / rate : Infinity;
  if (hit <= now) return null;
  return {
    rate,
    elapsed,
    hit: hit < end ? hit : null,
    atReset: Math.min(100, last[1] + (rate * (end - last[0])) / hour),
  };
}
