import { formatLocalDay } from "./usageFormatters";
import type { UsageLedger, UsageOverviewDailyPoint } from "./usageTypes";

export type HistoryMode = "daily" | "weekly" | "cumulative";

interface Period {
  start: Date;
  end: Date;
  tokens: number;
}

// Page by calendar month so leap days and DST don't leave holes between years.
export function buildUsageHistory(
  daily: UsageOverviewDailyPoint[],
  mode: HistoryMode,
  yearsBack: number,
  today: string,
) {
  const now = new Date(`${today}T12:00:00`);
  const year = now.getFullYear() - yearsBack;
  const month = now.getMonth();
  const start = new Date(year, month - 11, 1, 12);
  const end = yearsBack === 0 ? now : new Date(year, month + 1, 0, 12);
  const first = formatLocalDay(start);
  const byDay = new Map(daily.map((d) => [d.day, d.totalTokens]));
  const periods: Period[] = [];
  const months: { date: Date; index: number }[] = [];
  let total = 0;
  let activeDays = 0;
  let peak = 0;
  const offset = (start.getDay() + 6) % 7;
  for (
    const cursor = new Date(start);
    cursor <= end;
    cursor.setDate(cursor.getDate() + 1)
  ) {
    const date = new Date(cursor);
    const tokens = byDay.get(formatLocalDay(date)) ?? 0;
    if (tokens > 0) activeDays++;
    total += tokens;
    const last = periods.at(-1);
    if (mode === "weekly" && last && date.getDay() !== 1) {
      last.end = date;
      last.tokens += tokens;
    } else {
      periods.push(
        mode === "cumulative"
          ? { start, end: date, tokens: total }
          : { start: date, end: date, tokens },
      );
    }
    const index = periods.length - 1;
    if (periods[index].tokens > periods[peak].tokens) peak = index;
    if (date.getDate() === 1) months.push({ date, index });
  }
  // Rank active days only. A single unusually large import must not wash out a year.
  const levels = periods
    .map((p) => p.tokens)
    .filter((n) => n > 0)
    .sort((a, b) => a - b);
  const cutoffs = [1, 2, 3, 4].map(
    (i) => levels[Math.floor((levels.length * i) / 5)],
  );
  return {
    start,
    end,
    periods,
    total,
    activeDays,
    peak,
    months,
    offset,
    intensity: periods.map(({ tokens }) =>
      tokens === 0 ? 0 : 1 + cutoffs.filter((c) => tokens >= c).length,
    ),
    hasEarlier: daily.some((d) => d.day < first && d.totalTokens > 0),
  };
}

export function periodDetails(daily: UsageLedger["daily"], period: Period) {
  const totals = new Map<string, number>();
  let total = 0;
  let input = 0;
  let output = 0;
  let cache = 0;
  let missing = 0;
  let providerOverlap = false;
  let mixMismatch = false;
  for (
    const date = new Date(period.start);
    date <= period.end;
    date.setDate(date.getDate() + 1)
  ) {
    const row = daily[formatLocalDay(date)];
    if (!row) continue;
    total += row.totalTokens;
    input += row.inputTokens;
    output += row.outputTokens;
    cache += row.cacheTokens;
    // Merged ledger rows may retain independent maxima. Never cancel an
    // excess on one day against unattributed tokens on another.
    if (
      row.inputTokens + row.outputTokens + row.cacheTokens !==
      row.totalTokens
    )
      mixMismatch = true;
    let attributed = 0;
    for (const [id, tokens] of Object.entries(row.byProvider)) {
      attributed += tokens;
      if (tokens > 0) totals.set(id, (totals.get(id) ?? 0) + tokens);
    }
    if (attributed > row.totalTokens) providerOverlap = true;
    else missing += row.totalTokens - attributed;
  }
  const providers = [...totals].sort((a, b) => b[1] - a[1]);
  return {
    total,
    providers,
    missing,
    input,
    output,
    cache,
    providerOverlap,
    mixMismatch,
  };
}
