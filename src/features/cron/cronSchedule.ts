/**
 * Pure schedule parser and next-run calculator for Flock's built-in cron.
 *
 * Accepts three forms:
 * 1. Standard 5-field cron expressions (`min hour dom month dow`) plus common
 *    aliases (`@hourly`, `@daily`, `@midnight`, `@weekly`, `@monthly`, `@yearly`).
 * 2. Fixed intervals (`30m`, `2h`, `1d`, `every 30m`, `every 2 hours`), >= 1m.
 * 3. One-shot schedules (`in 30m`, `in 2 hours`, `at <ISO>`, or bare ISO timestamp).
 */

export type CronScheduleKind = "cron" | "interval" | "once";

export const CRON_MIN_INTERVAL_MS = 60_000;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const CRON_ALIASES: Record<string, string> = {
  "@hourly": "0 * * * *",
  "@daily": "0 0 * * *",
  "@midnight": "0 0 * * *",
  "@weekly": "0 0 * * 0",
  "@monthly": "0 0 1 * *",
  "@yearly": "0 0 1 1 *",
  "@annually": "0 0 1 1 *",
};

const MONTH_NAMES: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

const DOW_NAMES: Record<string, number> = {
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
};

const DURATION_UNITS: Record<string, number> = {
  s: 1_000,
  sec: 1_000,
  secs: 1_000,
  second: 1_000,
  seconds: 1_000,
  m: MINUTE_MS,
  min: MINUTE_MS,
  mins: MINUTE_MS,
  minute: MINUTE_MS,
  minutes: MINUTE_MS,
  h: HOUR_MS,
  hr: HOUR_MS,
  hrs: HOUR_MS,
  hour: HOUR_MS,
  hours: HOUR_MS,
  d: DAY_MS,
  day: DAY_MS,
  days: DAY_MS,
};

export interface ParsedCronExpression {
  minutes: ReadonlySet<number>;
  hours: ReadonlySet<number>;
  daysOfMonth: ReadonlySet<number>;
  months: ReadonlySet<number>;
  daysOfWeek: ReadonlySet<number>;
  domWildcard: boolean;
  dowWildcard: boolean;
}

export interface ParsedCronSchedule {
  kind: CronScheduleKind;
  normalized: string;
  intervalMs?: number;
  onceAt?: number;
  expression?: ParsedCronExpression;
  firstRunAt: number;
}

export function validateTimezone(
  timezone: string | undefined,
): string | undefined {
  const trimmed = timezone?.trim();
  if (!trimmed) return undefined;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: trimmed });
    return trimmed;
  } catch {
    throw new Error(`Invalid IANA timezone "${trimmed}".`);
  }
}

export function parseDurationMs(raw: string): number | null {
  const match =
    /^(\d+)\s*(s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?|d|days?)$/i.exec(
      raw.trim(),
    );
  if (!match) return null;
  const count = Number(match[1]);
  const unit = DURATION_UNITS[match[2].toLowerCase()];
  if (!Number.isSafeInteger(count) || count <= 0 || !unit) return null;
  const ms = count * unit;
  return Number.isSafeInteger(ms) && ms > 0 ? ms : null;
}

function parseFieldValue(
  raw: string,
  min: number,
  max: number,
  names?: Record<string, number>,
  wrapSevenToZero = false,
): number {
  const lower = raw.toLowerCase();
  if (names && Object.hasOwn(names, lower)) {
    return names[lower];
  }
  if (!/^\d+$/.test(lower)) {
    throw new Error(`Invalid cron token "${raw}".`);
  }
  let value = Number(lower);
  if (wrapSevenToZero && value === 7) value = 0;
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`Cron value "${raw}" is out of range (${min}-${max}).`);
  }
  return value;
}

function parseCronField(
  rawField: string,
  min: number,
  max: number,
  names?: Record<string, number>,
  wrapSevenToZero = false,
): { values: Set<number>; wildcard: boolean } {
  const field = rawField.trim();
  if (!field) throw new Error("Empty cron field.");
  const values = new Set<number>();
  const parts = field.split(",");
  const wildcard = field === "*" || field === "?";

  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) throw new Error(`Invalid empty list entry in "${rawField}".`);
    const stepParts = trimmed.split("/");
    if (stepParts.length > 2) {
      throw new Error(`Invalid step syntax "${trimmed}".`);
    }
    const base = stepParts[0];
    const step =
      stepParts.length === 2
        ? parseFieldValue(stepParts[1], 1, max - min + 1)
        : 1;

    let start: number;
    let end: number;
    if (base === "*" || base === "?") {
      start = min;
      end = max;
    } else if (base.includes("-")) {
      const rangeParts = base.split("-");
      if (rangeParts.length !== 2) {
        throw new Error(`Invalid range syntax "${base}".`);
      }
      start = parseFieldValue(rangeParts[0], min, max, names, wrapSevenToZero);
      // Preserve 7 as Sunday end-of-week for ranges like FRI-7 or 5-7.
      const rawEnd = rangeParts[1].trim().toLowerCase();
      if (wrapSevenToZero && rawEnd === "7") {
        end = 7;
      } else {
        end = parseFieldValue(rangeParts[1], min, max, names, wrapSevenToZero);
      }
      if (end < start) {
        throw new Error(`Cron range "${base}" has end before start.`);
      }
    } else {
      const single = parseFieldValue(base, min, max, names, wrapSevenToZero);
      if (stepParts.length === 2) {
        start = single;
        end = max;
      } else {
        values.add(single);
        continue;
      }
    }

    for (let current = start; current <= end; current += step) {
      values.add(wrapSevenToZero && current === 7 ? 0 : current);
    }
  }

  if (values.size === 0) {
    throw new Error(`Cron field "${rawField}" matched no values.`);
  }
  return { values, wildcard };
}

export function parseCronExpression(raw: string): ParsedCronExpression {
  const trimmed = raw.trim();
  const expanded = CRON_ALIASES[trimmed.toLowerCase()] ?? trimmed;
  const fields = expanded.split(/\s+/);
  if (fields.length !== 5) {
    throw new Error(
      `Cron expression must have 5 fields (minute hour day-of-month month day-of-week), got ${fields.length}.`,
    );
  }
  const minute = parseCronField(fields[0], 0, 59);
  const hour = parseCronField(fields[1], 0, 23);
  const dom = parseCronField(fields[2], 1, 31);
  const month = parseCronField(fields[3], 1, 12, MONTH_NAMES);
  const dow = parseCronField(fields[4], 0, 7, DOW_NAMES, true);

  return {
    minutes: minute.values,
    hours: hour.values,
    daysOfMonth: dom.values,
    months: month.values,
    daysOfWeek: dow.values,
    domWildcard: dom.wildcard,
    dowWildcard: dow.wildcard,
  };
}

interface WallParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  dayOfWeek: number;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timezone: string | undefined): Intl.DateTimeFormat {
  const key = timezone ?? "__local__";
  let formatter = formatterCache.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      ...(timezone ? { timeZone: timezone } : {}),
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      weekday: "short",
      hourCycle: "h23",
    });
    formatterCache.set(key, formatter);
  }
  return formatter;
}

function wallPartsAt(timestampMs: number, timezone?: string): WallParts {
  if (!timezone) {
    const d = new Date(timestampMs);
    return {
      year: d.getFullYear(),
      month: d.getMonth() + 1,
      day: d.getDate(),
      hour: d.getHours(),
      minute: d.getMinutes(),
      dayOfWeek: d.getDay(),
    };
  }
  const parts = getFormatter(timezone).formatToParts(new Date(timestampMs));
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let dayOfWeek = 0;
  for (const part of parts) {
    switch (part.type) {
      case "year":
        year = Number(part.value);
        break;
      case "month":
        month = Number(part.value);
        break;
      case "day":
        day = Number(part.value);
        break;
      case "hour":
        hour = Number(part.value) % 24;
        break;
      case "minute":
        minute = Number(part.value);
        break;
      case "weekday":
        dayOfWeek = DOW_NAMES[part.value.slice(0, 3).toLowerCase()] ?? 0;
        break;
    }
  }
  return { year, month, day, hour, minute, dayOfWeek };
}

function matchesCron(expr: ParsedCronExpression, parts: WallParts): boolean {
  if (!expr.months.has(parts.month)) return false;
  if (!expr.hours.has(parts.hour)) return false;
  if (!expr.minutes.has(parts.minute)) return false;
  const domMatch = expr.daysOfMonth.has(parts.day);
  const dowMatch = expr.daysOfWeek.has(parts.dayOfWeek);
  if (expr.domWildcard && expr.dowWildcard) return true;
  if (expr.domWildcard) return dowMatch;
  if (expr.dowWildcard) return domMatch;
  // Standard Vixie cron: when both DOM and DOW are restricted, either matches.
  return domMatch || dowMatch;
}

/**
 * Computes the earliest timestamp strictly greater than `afterMs` matching `expr`.
 * Steps efficiently by jumping whole days/hours when month/day/hour do not match.
 */
export function nextCronExpressionTime(
  expr: ParsedCronExpression,
  afterMs: number,
  timezone?: string,
): number | null {
  // Round up to the start of the next whole minute strictly after `afterMs`.
  let candidate = Math.floor(afterMs / MINUTE_MS) * MINUTE_MS + MINUTE_MS;
  const limit = candidate + 4 * 366 * DAY_MS;

  while (candidate <= limit) {
    const parts = wallPartsAt(candidate, timezone);
    if (!expr.months.has(parts.month)) {
      // Jump to near the next day (DST-safe 1h or 23h step).
      const remainingMinutesInDay =
        (23 - parts.hour) * 60 + (60 - parts.minute);
      candidate += Math.max(1, remainingMinutesInDay) * MINUTE_MS;
      continue;
    }
    const domMatch = expr.daysOfMonth.has(parts.day);
    const dowMatch = expr.daysOfWeek.has(parts.dayOfWeek);
    const dayMatches =
      expr.domWildcard && expr.dowWildcard
        ? true
        : expr.domWildcard
          ? dowMatch
          : expr.dowWildcard
            ? domMatch
            : domMatch || dowMatch;
    if (!dayMatches) {
      const remainingMinutesInDay =
        (23 - parts.hour) * 60 + (60 - parts.minute);
      candidate += Math.max(1, remainingMinutesInDay) * MINUTE_MS;
      continue;
    }
    if (!expr.hours.has(parts.hour)) {
      const remainingMinutesInHour = 60 - parts.minute;
      candidate += Math.max(1, remainingMinutesInHour) * MINUTE_MS;
      continue;
    }
    if (matchesCron(expr, parts)) {
      return candidate;
    }
    candidate += MINUTE_MS;
  }
  return null;
}

export function parseCronSchedule(
  rawSchedule: string,
  now = Date.now(),
  timezone?: string,
): ParsedCronSchedule {
  const validTz = validateTimezone(timezone);
  const trimmed = rawSchedule.trim();
  if (!trimmed) {
    throw new Error("Schedule must not be empty.");
  }

  // 1. One-shot relative: "in 30m", "in 2 hours"
  const inMatch = /^in\s+(.+)$/i.exec(trimmed);
  if (inMatch) {
    const ms = parseDurationMs(inMatch[1]);
    if (ms === null) {
      throw new Error(
        `Invalid one-shot delay "${trimmed}". Use e.g. "in 30m" or "in 2h".`,
      );
    }
    const onceAt = now + ms;
    return {
      kind: "once",
      normalized: new Date(onceAt).toISOString(),
      onceAt,
      firstRunAt: onceAt,
    };
  }

  // 2. One-shot absolute: "at <ISO>" or bare ISO timestamp
  const atMatch = /^at\s+(.+)$/i.exec(trimmed);
  const isoCandidate = atMatch ? atMatch[1].trim() : trimmed;
  if (
    atMatch ||
    /^\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(
      isoCandidate,
    )
  ) {
    const parsed = Date.parse(isoCandidate);
    if (!Number.isFinite(parsed)) {
      throw new Error(`Invalid timestamp "${trimmed}".`);
    }
    if (parsed <= now) {
      throw new Error(
        `Scheduled timestamp "${trimmed}" is in the past; choose a future time.`,
      );
    }
    return {
      kind: "once",
      normalized: new Date(parsed).toISOString(),
      onceAt: parsed,
      firstRunAt: parsed,
    };
  }

  // 3. Fixed interval: "30m", "every 30m", "every 2 hours"
  const everyMatch = /^(?:every\s+)?(.+)$/i.exec(trimmed);
  const durationMs = everyMatch ? parseDurationMs(everyMatch[1]) : null;
  if (durationMs !== null) {
    if (durationMs < CRON_MIN_INTERVAL_MS) {
      throw new Error(
        "Minimum recurring interval is 1 minute (60s). Use e.g. '1m', '30m', '2h', or a 5-field cron expression.",
      );
    }
    return {
      kind: "interval",
      normalized: formatCompactInterval(durationMs),
      intervalMs: durationMs,
      firstRunAt: now + durationMs,
    };
  }

  // 4. 5-field cron expression or @alias
  const expr = parseCronExpression(trimmed);
  const firstRunAt = nextCronExpressionTime(expr, now, validTz);
  if (firstRunAt === null) {
    throw new Error(
      `Cron expression "${trimmed}" never matches any future date.`,
    );
  }
  const normalized =
    CRON_ALIASES[trimmed.toLowerCase()] ?? trimmed.replace(/\s+/g, " ");
  return {
    kind: "cron",
    normalized,
    expression: expr,
    firstRunAt,
  };
}

export function computeNextCronRun(
  job: {
    scheduleKind: CronScheduleKind;
    schedule: string;
    intervalMs?: number;
    timezone?: string;
    createdAt: number;
  },
  afterMs: number,
): number | null {
  if (job.scheduleKind === "once") {
    return null;
  }
  if (job.scheduleKind === "interval") {
    const interval = job.intervalMs ?? parseDurationMs(job.schedule);
    if (!interval || interval < CRON_MIN_INTERVAL_MS) return null;
    // Keep cadence aligned to creation time without piling up missed runs.
    const elapsed = Math.max(0, afterMs - job.createdAt);
    const nextSlot =
      job.createdAt + (Math.floor(elapsed / interval) + 1) * interval;
    return nextSlot <= afterMs ? afterMs + interval : nextSlot;
  }
  const expr = parseCronExpression(job.schedule);
  return nextCronExpressionTime(expr, afterMs, job.timezone);
}

export function formatCompactInterval(ms: number): string {
  if (ms % DAY_MS === 0) return `every ${ms / DAY_MS}d`;
  if (ms % HOUR_MS === 0) return `every ${ms / HOUR_MS}h`;
  return `every ${Math.round(ms / MINUTE_MS)}m`;
}
