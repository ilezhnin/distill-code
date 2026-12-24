import { z } from "zod";
import type { ProviderRateLimits, UsageSection } from "./rateLimitTypes";
import { getUsageSections } from "./rateLimitWindows";

const hour = 3600000;
const weekMinutes = 7 * 24 * 60;
const comparisons = 3;
const antigravityClockTolerance = 30000;
const period = z.object({
  end: z.number().positive(),
  minutes: z.number().positive(),
  samples: z.array(z.tuple([z.number(), z.number().min(0).max(100)])),
  restored: z.boolean().optional(),
  awaitingUsage: z.boolean().optional(),
});
export type Period = z.infer<typeof period>;
export type History = Record<string, Period[]>;
type Axis = Pick<Period, "end" | "minutes" | "awaitingUsage">;
type MonitorSection = UsageSection & {
  awaitingUsage?: boolean;
  clockTolerance?: number;
};

// Antigravity reports "now + duration" until the first use. The native
// timestamp is taken before /usage, so the server can be slightly ahead.
// Keep this interpretation local to the monitor, outside account routing.
export function monitorSections(
  provider: ProviderRateLimits,
  at: number,
): MonitorSection[] {
  const sections = getUsageSections(provider);
  if (provider.provider !== "antigravity-acp") return sections;
  return sections.map((section) => {
    const { resetsAt, windowMinutes, usedPercent } = section.window;
    const limit = at + windowMinutes * 60000;
    const nearStart =
      resetsAt !== null &&
      Math.abs(resetsAt - limit) <= antigravityClockTolerance;
    return {
      ...section,
      clockTolerance: antigravityClockTolerance,
      awaitingUsage: nearStart && usedPercent === 0,
      window:
        nearStart && resetsAt > limit
          ? { ...section.window, resetsAt: limit }
          : section.window,
    };
  });
}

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
  section: MonitorSection,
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
  const point: [number, number] = [at, used];
  // Reuse zeros saved by earlier versions before the rolling window was marked.
  const legacyIdle =
    section.awaitingUsage &&
    !current?.awaitingUsage &&
    last &&
    current.minutes === minutes &&
    Math.abs(last[0] + span - current.end) <= antigravityClockTolerance &&
    current.samples.every(([, value]) => value === 0);
  if (last && at <= last[0]) {
    if (at === last[0] && legacyIdle)
      return [{ ...current, end, awaitingUsage: true }, ...periods.slice(1)];
    return periods;
  }
  // An idle window moves on every poll. Start a fresh series once its
  // clock is fixed so that idle time never dilutes the first estimate.
  const sameWindow = section.awaitingUsage
    ? current?.awaitingUsage || legacyIdle
    : current && !current.awaitingUsage && Math.abs(end - current.end) <= 60000;
  if (!current || !sameWindow || minutes !== current.minutes) {
    return [
      {
        end,
        minutes,
        samples: [point],
        ...(section.awaitingUsage && { awaitingUsage: true }),
        ...(current?.restored && { restored: true }),
      },
      ...periods
        .filter(
          (p) =>
            !p.awaitingUsage &&
            (p.end <= at || (p === current && last && used < last[1])),
        )
        .slice(0, historySize(minutes) - 1),
    ];
  }
  const samples = section.awaitingUsage
    ? current.samples.filter(([time]) => time >= at - span)
    : current.samples.slice();
  // The next poll can confirm a start just after the first request. Keep
  // that first response on the boundary shared by the chart and forecast.
  const first = samples[0];
  const start = end - span;
  if (
    !section.awaitingUsage &&
    first &&
    first[0] < start &&
    start - first[0] <= (section.clockTolerance ?? 0) &&
    (samples[1]?.[0] ?? at) > start
  )
    samples[0] = [start, first[1]];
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
  return [
    {
      ...current,
      end,
      minutes,
      samples,
      ...(legacyIdle && { awaitingUsage: true }),
    },
    ...periods.slice(1),
  ];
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

// Join readings within one cycle even after a pause. Keep the original
// observations so the line never adds samples to the forecast or day totals.
function usageCurves(
  period: Period,
  axis: Axis,
  now: number,
  netUsage: boolean,
) {
  const from = axis.end - axis.minutes * 60000;
  const segments: { x: number; used: number }[][] = [];
  for (const [i, [at, used]] of period.samples.entries()) {
    if (at < from || at >= axis.end || at > now) continue;
    const previous = period.samples[i - 1];
    let segment = segments.at(-1);
    if (!segment || at <= previous[0] || (!netUsage && used < previous[1])) {
      segment = [];
      segments.push(segment);
    }
    segment.push({ x: progress(axis, at), used });
  }
  return segments;
}

export function isWeeklyQuota(minutes: number) {
  return Math.abs(minutes - weekMinutes) <= 1;
}

// Use the selected model's weekly clock when available. An unrelated
// model's reset cannot anchor a session or account-wide series.
export function weeklyAxis(
  sections: MonitorSection[],
  selected: MonitorSection | null,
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
  // Half-open axis: include the latest observation without displaying a guessed reset.
  if (match.awaitingUsage)
    return { end: now + 1, minutes, awaitingUsage: true };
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

// Gemini revises the used fraction in both directions within one cycle.
// Attribute an increase to the hour it held, so a dip and rebound cannot
// spend the same quota twice. Never revise the stored or plotted readings.
function daySamples(
  p: Period,
  start: number,
  end: number,
  now: number,
  netUsage: boolean,
) {
  const samples = p.samples.filter(
    ([at]) => at >= start && at < end && at <= now && at < p.end,
  );
  if (netUsage && samples.length > 1) {
    const opening = samples[0][1];
    let confirmed = 100;
    for (let i = samples.length - 1; i > 0; i--) {
      const [at, used] = samples[i];
      confirmed = Math.max(opening, Math.min(confirmed, used));
      if (used !== confirmed) samples[i] = [at, confirmed];
    }
  }
  return samples;
}

// A long gap tells us how much changed but not which hour to charge.
// Null hours have no observations, distinct from a measured zero.
export function dayUsage(
  periods: Period[],
  axis: Axis,
  now: number,
  netUsage = false,
) {
  const start = axis.end - axis.minutes * 60000;
  const hours = Array<number | null>(Math.ceil(axis.minutes / 60)).fill(null);
  let first: number | null = null;
  let budget: number | null = null;
  let total: number | null = null;
  let unassigned = 0;
  for (const p of periods) {
    if (
      p.end <= start ||
      (!p.awaitingUsage && p.end - p.minutes * 60000 >= axis.end)
    )
      continue;
    let prev: Period["samples"][number] | undefined;
    for (const sample of daySamples(p, start, axis.end, now, netUsage)) {
      const [at, used] = sample;
      if (!prev) {
        // Prorate from the first observed balance, never across resets.
        budget =
          first === null && !p.awaitingUsage && p.minutes >= 1440
            ? ((100 - used) * (Math.min(axis.end, p.end) - at)) / (p.end - at)
            : null;
        first = Math.min(first ?? at, at);
      } else if (at > prev[0]) {
        const delta = used - prev[1];
        if (delta < 0) budget = null;
        else {
          total = (total ?? 0) + delta;
          if (at - prev[0] > hour) unassigned += delta;
          else {
            // A reading at exactly 10:00 closes the 09:00–10:00 interval.
            const index = Math.ceil((at - start) / hour) - 1;
            hours[index] = (hours[index] ?? 0) + delta;
          }
        }
      }
      prev = sample;
    }
  }
  return { start, hours, total, first, budget, unassigned };
}

// The chart range changes the time scale, never the quota or reset clock.
export function chartHistory(
  periods: Period[],
  now: number,
  week: Axis | null,
  netUsage = false,
) {
  const charts = [];
  // An early reset or a new grant can make nominal weeks overlap. Align
  // weekly series to their own reset clocks, never to a guessed prior date.
  // Until the first use, show the last seven days across cycle boundaries.
  if (
    week &&
    !week.awaitingUsage &&
    periods[0] &&
    isWeeklyQuota(periods[0].minutes)
  ) {
    const current = periods.find((p) => Math.abs(p.end - week.end) <= 60000);
    charts.push({
      ...week,
      curves: current ? usageCurves(current, week, now, netUsage) : [],
    });
    for (const p of periods) {
      if (
        p.awaitingUsage ||
        p.end >= week.end - 60000 ||
        !isWeeklyQuota(p.minutes)
      )
        continue;
      const curves = usageCurves(p, p, now, netUsage);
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
      .filter(
        (p) =>
          p.end > start &&
          (p.awaitingUsage || p.end - p.minutes * 60000 < axis.end),
      )
      .reverse()
      .flatMap((p) => usageCurves(p, axis, now, netUsage));
    if (i === 0 || curves.length) charts.push({ ...axis, curves });
    axis = week ? { ...week, end: start } : localDay(start - 1);
  }
  return charts;
}

// The longest pause between two readings a trend may cross: a tenth of the
// window, at most two hours. The last reading carries a forecast for as long.
export function longestGap(minutes: number) {
  return Math.min((minutes * 60000) / 10, 2 * hour);
}

function freshReading(p: Period, now: number) {
  const last = p.samples.at(-1);
  if (
    p.awaitingUsage ||
    !last ||
    now >= p.end ||
    last[0] > now ||
    now - last[0] > longestGap(p.minutes) ||
    last[1] >= 100
  )
    return null;
  return last;
}

// Extrapolate the recent observed change. Never assume a zero at startup,
// extrapolate past a reset, or carry a trend over a refund or a long gap.
export function forecast(p: Period, now: number, netUsage = false) {
  const last = freshReading(p, now);
  if (!last) return null;
  const lookback = Math.min(24 * hour, (p.minutes * 60000) / 5);
  let first = last;
  let revised = false;
  for (let i = p.samples.length - 2; i >= 0; i--) {
    const sample = p.samples[i];
    if (
      last[0] - sample[0] > lookback ||
      first[0] - sample[0] > longestGap(p.minutes)
    )
      break;
    if (sample[1] > first[1]) {
      if (!netUsage) break;
      revised = true;
    }
    first = sample;
  }
  // A downward correction is not a negative spending rate. Use the
  // cycle average when the recent window shows no net increase.
  if (revised && last[1] <= first[1]) return null;
  const elapsed = last[0] - first[0];
  if (elapsed < 600000) return null;
  const rate = ((last[1] - first[1]) * hour) / elapsed;
  return project(last, p.end, now, elapsed, rate);
}

// Until there is a recent trend, the provider's percentage already tells us
// the average over the elapsed part of this cycle. It is not a past reading.
export function estimatePace(p: Period, now: number, netUsage = false) {
  const recent = forecast(p, now, netUsage);
  if (recent) return { ...recent, basis: "recent" as const };
  const last = freshReading(p, now);
  if (!last || last[1] <= 0) return null;
  const elapsed = last[0] - (p.end - p.minutes * 60000);
  if (
    elapsed < 60000 ||
    (!netUsage &&
      p.samples.some(([, value], i) => i > 0 && value < p.samples[i - 1][1]))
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
  const result = projectUsage(last[1], last[0], end, rate);
  if (result.hit !== null && result.hit <= now) return null;
  return { rate, elapsed, ...result };
}

// Both the measured forecast and the what-if calculation use points per hour.
export function projectUsage(
  used: number,
  at: number,
  end: number,
  rate: number,
) {
  const hit = rate > 0 ? at + ((100 - used) * hour) / rate : Infinity;
  return {
    hit: hit < end ? hit : null,
    atReset: Math.min(100, used + (rate * (end - at)) / hour),
  };
}
