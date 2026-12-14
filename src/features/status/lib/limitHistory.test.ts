import { expect, it } from "vitest";
import {
  aboveBudget,
  appendReading,
  burnRates,
  chartHistory,
  forecast,
  parseHistory,
  progress,
  seriesKey,
  weeklyAxis,
  type Period,
} from "./limitHistory";
import type { UsageSection } from "./rateLimitTypes";

const minute = 60000;
const end = 1800000000000;

it("measures percentage points per hour without joining gaps or refunds", () => {
  const at = (n: number) => end - (300 - n) * minute;
  const curves = burnRates({
    minutes: 300,
    end,
    samples: [
      [at(0), 10],
      [at(5), 12],
      [at(15), 13],
      [at(20), 13],
      [at(50), 35],
      [at(60), 36],
      [at(65), 0],
      [at(70), 1],
    ],
  });
  expect(curves.map((segment) => segment.map((p) => p.rate))).toEqual([
    [24, 12, 4],
    [6],
    [12],
  ]);
  expect(curves[0][0].x).toBeCloseTo(5 / 300);
});

it("clips the shaded intervals at the same crossings as the plotted line", () => {
  expect(
    aboveBudget(
      [
        [
          { x: 0, rate: 0 },
          { x: 0.25, rate: 40 },
          { x: 0.5, rate: 40 },
          { x: 0.75, rate: 0 },
        ],
        [
          { x: 0.9, rate: 30 },
          { x: 1, rate: 30 },
        ],
      ],
      20,
    ),
  ).toEqual([
    { start: 0.125, end: 0.625 },
    { start: 0.9, end: 1 },
  ]);
});
const section: UsageSection = {
  key: "session",
  label: "fiveHour",
  shortLabel: "5h",
  window: {
    windowMinutes: 300,
    resetsAt: end,
    usedPercent: 25,
    resetDescription: null,
  },
};
const p: Period = {
  minutes: 300,
  end,
  samples: [
    [end - 150 * minute, 20],
    [end - 120 * minute, 40],
  ],
};
const weekly: UsageSection = {
  ...section,
  key: "weekly",
  window: { ...section.window, windowMinutes: 10080 },
};

it("keeps three past weeks aligned by elapsed fraction, including across restarts", () => {
  let periods: Period[] = [];
  for (let i = 0; i < 6; i++) {
    const reset = end + i * 10080 * minute;
    periods = appendReading(
      periods,
      { ...weekly, window: { ...weekly.window, resetsAt: reset } },
      reset - 5040 * minute,
    );
  }
  const key = seriesKey("provider", "A", weekly);
  expect(key).not.toBe(seriesKey("provider", "B", weekly));
  expect(key).not.toBe(
    seriesKey("provider", "A", { ...section, key: "fableWeekly" }),
  );
  const restored = parseHistory(JSON.parse(JSON.stringify({ [key]: periods })))[
    key
  ];
  expect(restored.map((r) => r.end)).toEqual(
    [5, 4, 3, 2].map((n) => end + n * 10080 * minute),
  );
  for (const r of restored) expect(progress(r, r.samples[0][0])).toBe(0.5);
});

it.each([
  [2, 7],
  [10, 1],
  [11, 31],
])("starts a new local day at 06:00 across calendar and clock changes (%i/%i)", (month, day) => {
  const start = new Date(2026, month, day, 6).getTime();
  const next = new Date(2026, month, day + 1, 6).getTime();
  expect(chartHistory([], start - 1, null)[0].end).toBe(start);
  for (const time of [start, next - 1]) {
    const [axis] = chartHistory([], time, null);
    expect(axis.end).toBe(next);
    expect(axis.minutes * minute).toBe(next - start);
    expect(progress(axis, start)).toBe(0);
    expect(progress(axis, next)).toBe(1);
  }
});

it("uses the matching weekly reset, never an expired, missing or unrelated one", () => {
  const now = end - 60 * minute;
  const model: UsageSection = {
    ...weekly,
    key: "model:Example:weekly",
    modelId: "Example",
    window: { ...weekly.window, resetsAt: end + 200 * minute },
  };
  const sections = [section, weekly, model];
  expect(weeklyAxis(sections, section, now)).toEqual({ end, minutes: 10080 });
  expect(weeklyAxis(sections, model, now)?.end).toBe(model.window.resetsAt);
  expect(
    weeklyAxis(sections, { ...section, modelId: "Example" }, now)?.end,
  ).toBe(model.window.resetsAt);
  expect(weeklyAxis([section, model], section, now)).toBeNull();
  expect(weeklyAxis(sections, weekly, end)).toBeNull();
  expect(weeklyAxis(sections, weekly, end - 10081 * minute)).toBeNull();
  expect(weeklyAxis([], null, now)).toBeNull();
  expect(
    weeklyAxis(
      [weekly],
      { ...weekly, window: { ...weekly.window, resetsAt: null } },
      now,
    ),
  ).toBeNull();
  const fable = {
    ...weekly,
    key: "fableWeekly" as const,
    window: model.window,
  };
  expect(
    weeklyAxis([weekly, fable], { ...section, modelId: "Fable" }, now)?.end,
  ).toBe(fable.window.resetsAt);
});

it("zooms a weekly rate into the 6am day and compares like days without changing its slope", () => {
  const start = new Date(2026, 5, 10, 6).getTime();
  const week = {
    minutes: 10080,
    end: start + 4 * 86400000,
    samples: [
      [start - 20 * minute, 18],
      [start - 10 * minute, 19],
      [start, 20],
      [start + 60 * minute, 26],
    ] as Period["samples"],
  };
  const now = start + 60 * minute;
  const [today, yesterday] = chartHistory([week], now, null);
  expect(today.curves.flat().map((v) => v.rate)).toEqual([6, 6]);
  expect(today.curves[0][0].x).toBe(0);
  expect(today.curves[0][1].x).toBeCloseTo(1 / 24);
  expect(yesterday.curves.flat()).toHaveLength(1);
  expect(yesterday.end).toBe(start);
  const [whole] = chartHistory([week], now, week);
  expect(whole.curves).toEqual(burnRates(week));
  expect(whole.end).toBe(week.end);
});

it("keeps a bounded history of short cycles throughout a week without bridging resets", () => {
  let periods: Period[] = [];
  for (let i = -120; i < 35; i++) {
    const reset = end + i * 300 * minute;
    const limit = {
      ...section,
      window: { ...section.window, resetsAt: reset },
    };
    for (const offset of [20, 10, 5]) {
      periods = appendReading(periods, limit, reset - offset * minute);
    }
  }
  const key = seriesKey("provider", "A", section);
  const restored = parseHistory({ [key]: periods })[key];
  expect(restored.length).toBeLessThan(140);
  const now = end + 34 * 300 * minute - minute;
  const [week] = chartHistory(restored, now, {
    end: now + minute,
    minutes: 10080,
  });
  expect(week.curves).toHaveLength(34);
  expect(week.curves.every((curve) => curve.length === 2)).toBe(true);
  expect(week.curves.flat().every(({ x }) => x >= 0 && x <= 1)).toBe(true);
  expect(week.curves[0][0].x).toBeLessThan(week.curves[33][0].x);
});

it("keeps the live five-hour rate and refunds at the original resolution", () => {
  let periods: Period[] = [];
  for (const [i, used] of [20, 23, 10, 15, 18].entries()) {
    const limit = {
      ...section,
      window: { ...section.window, usedPercent: used },
    };
    periods = appendReading(periods, limit, end - (5 - i) * minute);
  }
  expect(burnRates(periods[0]).map((line) => line.map((s) => s.rate))).toEqual([
    [180],
    [300, 240],
  ]);
});

it("rejects expired, missing, duplicate and out of order observations", () => {
  const history = [p];
  for (const time of [
    end,
    end - 120 * minute,
    end - 121 * minute,
    end - 301 * minute,
  ]) {
    expect(appendReading(history, section, time)).toBe(history);
  }
  expect(
    appendReading(
      history,
      { ...section, window: { ...section.window, resetsAt: null } },
      end - minute,
    ),
  ).toBe(history);
});

it("bounds dense series and retains both endpoints", () => {
  let periods: Period[] = [];
  for (let i = 0; i < 18000; i++)
    periods = appendReading(periods, section, end - 300 * minute + i * 1000);
  expect(periods[0].samples.length).toBeLessThan(610);
  expect(periods[0].samples[0][0]).toBe(end - 300 * minute);
  expect(periods[0].samples.at(-1)?.[0]).toBe(end - 1000);
});

it("forecasts exhaustion or the percentage at reset from recent samples", () => {
  const now = end - 120 * minute;
  expect(forecast(p, now)).toMatchObject({
    rate: 40,
    hit: end - 30 * minute,
    atReset: 100,
  });
  expect(
    forecast(
      {
        ...p,
        samples: [
          [now - 30 * minute, 35],
          [now, 40],
        ],
      },
      now,
    ),
  ).toMatchObject({ rate: 10, hit: null, atReset: 60 });
  expect(
    forecast(
      {
        ...p,
        samples: [
          [now - 30 * minute, 40],
          [now, 40],
        ],
      },
      now,
    ),
  ).toMatchObject({ rate: 0, hit: null, atReset: 40 });
});
it("withholds forecasts across stale reads, drops, long gaps and fresh starts", () => {
  const now = end - 120 * minute;
  expect(forecast(p, now + 16 * minute)).toBeNull();
  for (const samples of [
    [[now, 20]],
    [
      [now - minute, 10],
      [now, 40],
    ],
    [
      [now - 20 * minute, 50],
      [now, 40],
    ],
    [
      [now - 55 * minute, 20],
      [now, 45],
    ],
  ]) {
    expect(
      forecast({ ...p, samples: samples as Period["samples"] }, now),
    ).toBeNull();
  }
});
