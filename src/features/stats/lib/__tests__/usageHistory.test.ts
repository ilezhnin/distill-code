import { describe, expect, it } from "vitest";
import { formatLocalDay } from "../usageFormatters";
import { buildUsageHistory, periodDetails } from "../usageHistory";
import { buildUsageOverview } from "../usageOverviewModel";
import type { UsageLedger } from "../usageTypes";

const row = (totalTokens: number, byProvider: Record<string, number>) => ({
  totalTokens,
  byProvider,
  inputTokens: totalTokens,
  outputTokens: 0,
  cacheTokens: 0,
});
const ledger: UsageLedger = {
  version: 1,
  firstEventAt: null,
  lastUpdatedAt: null,
  sessions: {},
  daily: {
    "2023-12-31": row(50000, { a: 50000 }),
    "2024-01-01": row(1, { a: 1 }),
    "2024-02-29": row(2, { a: 2 }),
    "2024-03-10": row(3, { b: 3 }),
    "2024-03-11": row(4, { a: 1, b: 3 }),
    "2024-12-30": row(5000, { a: 5000 }),
    "2024-12-31": row(20000, { a: 20000 }),
  },
};
const today = "2024-12-30";
const { daily } = buildUsageOverview({ ledger });

describe("token history", () => {
  it("aligns full months to Mondays, retaining leap days and skipping future dates", () => {
    const h = buildUsageHistory(daily, "daily", 0, today);
    expect(h.offset).toBe(0);
    expect(h.periods).toHaveLength(365);
    expect(h.months[2].index).toBe(60);
    expect(h.activeDays).toBe(5);
    expect(h.total).toBe(5010);
    expect(h.hasEarlier).toBe(true);
    expect(formatLocalDay(h.periods[h.peak].start)).toBe(today);
    expect(h.intensity.filter(Boolean)).toEqual([1, 2, 3, 4, 5]);
    const before = buildUsageHistory(daily, "daily", 1, today);
    expect(before.offset).toBe(6);
    expect(before.hasEarlier).toBe(false);
    expect(formatLocalDay(before.end)).toBe("2023-12-31");
    expect(before.total).toBe(50000);
  });

  it("keeps partial weeks, local dates and provider details inside the period", () => {
    const h = buildUsageHistory(daily, "weekly", 0, today);
    expect(h.periods).toHaveLength(53);
    const week = h.periods[9];
    expect(formatLocalDay(week.end)).toBe("2024-03-10");
    expect(week.tokens).toBe(3);
    expect(periodDetails(ledger.daily, h.periods[10]).providers).toEqual([
      ["b", 3],
      ["a", 1],
    ]);
    expect(h.periods.at(-1)?.tokens).toBe(5000);
    expect(h.periods.reduce((n, p) => n + p.tokens, 0)).toBe(h.total);
    const prior = buildUsageHistory(daily, "weekly", 1, today);
    expect(formatLocalDay(prior.periods[0].end)).toBe("2023-01-01");
  });

  it("exposes unattributed tokens without assigning them to a provider", () => {
    const h = buildUsageHistory(daily, "daily", 0, today);
    const details = periodDetails(
      { [today]: row(5000, { a: 4000 }) },
      h.periods[h.peak],
    );
    expect(details.missing).toBe(1000);
    expect(details.providers).toEqual([["a", 4000]]);
  });

  it("keeps overlapping breakdowns separate from unassigned tokens on other days", () => {
    const h = buildUsageHistory(daily, "weekly", 0, today);
    const details = periodDetails(
      {
        "2024-01-01": {
          ...row(10, { a: 10, b: 3 }),
          inputTokens: 7,
          outputTokens: 4,
        },
        "2024-01-02": row(10, { a: 7 }),
      },
      h.periods[0],
    );
    expect(details).toMatchObject({
      total: 20,
      missing: 3,
      providerOverlap: true,
      mixMismatch: true,
    });
  });

  it("accumulates only visible dates, including filtered history without sessions", () => {
    const filtered = buildUsageOverview({ ledger, providerFilter: "b" });
    expect(filtered.hasAnyData).toBe(true);
    const h = buildUsageHistory(filtered.daily, "cumulative", 0, today);
    expect(h.periods[69].tokens).toBe(3);
    expect(h.periods[70].tokens).toBe(6);
    expect(h.periods.at(-1)?.tokens).toBe(6);
    expect(h.hasEarlier).toBe(false);
    const all = buildUsageHistory(daily, "cumulative", 0, today);
    expect(periodDetails(ledger.daily, all.periods[70]).providers).toEqual([
      ["b", 6],
      ["a", 4],
    ]);
  });
});
