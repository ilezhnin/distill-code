import { expect, it } from "vitest";
import {
  aboveBudget,
  appendReading,
  burnRates,
  forecast,
  parseHistory,
  progress,
  seriesKey,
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

it("keeps three past cycles aligned by elapsed fraction, including across restarts", () => {
  let periods: Period[] = [];
  for (let i = 0; i < 6; i++) {
    const reset = end + i * 300 * minute;
    periods = appendReading(
      periods,
      { ...section, window: { ...section.window, resetsAt: reset } },
      reset - 150 * minute,
    );
  }
  const key = seriesKey("provider", "A", section);
  expect(key).not.toBe(seriesKey("provider", "B", section));
  expect(key).not.toBe(
    seriesKey("provider", "A", { ...section, key: "fableWeekly" }),
  );
  const restored = parseHistory(JSON.parse(JSON.stringify({ [key]: periods })))[
    key
  ];
  expect(restored.map((r) => r.end)).toEqual(
    [5, 4, 3, 2].map((n) => end + n * 300 * minute),
  );
  for (const r of restored) expect(progress(r, r.samples[0][0])).toBe(0.5);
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
