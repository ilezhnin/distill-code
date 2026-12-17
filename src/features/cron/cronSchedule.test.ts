import { describe, expect, it } from "vitest";

import {
  computeNextCronRun,
  parseCronExpression,
  parseCronSchedule,
  parseDurationMs,
} from "./cronSchedule";

describe("cronSchedule", () => {
  it("parses fixed intervals and rejects intervals shorter than one minute", () => {
    const now = Date.UTC(2026, 11, 17, 12, 0, 0);
    const parsed = parseCronSchedule("every 30 minutes", now);
    expect(parsed.kind).toBe("interval");
    expect(parsed.intervalMs).toBe(30 * 60_000);
    expect(parsed.normalized).toBe("every 30m");
    expect(parsed.firstRunAt).toBe(now + 30 * 60_000);

    expect(parseCronSchedule("2h", now).intervalMs).toBe(2 * 60 * 60_000);
    expect(() => parseCronSchedule("30s", now)).toThrow(/1 minute/i);
  });

  it("parses one-shot relative and absolute ISO timestamps", () => {
    const now = Date.UTC(2026, 11, 17, 12, 0, 0);
    const rel = parseCronSchedule("in 45m", now);
    expect(rel.kind).toBe("once");
    expect(rel.firstRunAt).toBe(now + 45 * 60_000);

    const abs = parseCronSchedule("at 2026-12-18T09:00:00Z", now);
    expect(abs.kind).toBe("once");
    expect(abs.firstRunAt).toBe(Date.UTC(2026, 11, 18, 9, 0, 0));

    expect(() => parseCronSchedule("2026-12-16T09:00:00Z", now)).toThrow(
      /in the past/i,
    );
  });

  it("parses 5-field cron expressions and computes next matching UTC/TZ slot", () => {
    const now = Date.UTC(2026, 11, 17, 12, 10, 15);
    const halfHour = parseCronSchedule("*/30 * * * *", now, "UTC");
    expect(halfHour.kind).toBe("cron");
    expect(halfHour.firstRunAt).toBe(Date.UTC(2026, 11, 17, 12, 30, 0));

    const next = computeNextCronRun(
      {
        scheduleKind: "cron",
        schedule: "*/30 * * * *",
        timezone: "UTC",
        createdAt: now,
      },
      halfHour.firstRunAt,
    );
    expect(next).toBe(Date.UTC(2026, 11, 17, 13, 0, 0));

    const daily = parseCronSchedule("@daily", now, "UTC");
    expect(daily.firstRunAt).toBe(Date.UTC(2026, 11, 18, 0, 0, 0));

    const named = parseCronExpression("15 9 * JAN-MAR MON-FRI");
    expect(named.months.has(1)).toBe(true);
    expect(named.months.has(4)).toBe(false);
    expect(named.daysOfWeek.has(1)).toBe(true);
    expect(named.daysOfWeek.has(0)).toBe(false);

    // Sunday as 7 wraps to 0
    expect(parseCronExpression("0 0 * * 7").daysOfWeek.has(0)).toBe(true);
  });

  it("validates IANA timezones and duration helper", () => {
    const now = Date.UTC(2026, 11, 17, 12, 0, 0);
    expect(() => parseCronSchedule("0 7 * * *", now, "Not/A_Timezone")).toThrow(
      /timezone/i,
    );
    expect(parseDurationMs("7d")).toBe(7 * 24 * 60 * 60_000);
    expect(parseDurationMs("invalid")).toBeNull();
  });
});
