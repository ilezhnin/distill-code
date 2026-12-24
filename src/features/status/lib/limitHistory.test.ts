import { expect, it } from "vitest";
import {
  appendReading,
  chartHistory,
  dayUsage,
  estimatePace,
  mergeReadings,
  monitorSections,
  forecast,
  parseHistory,
  progress,
  seriesKey,
  weeklyAxis,
  type Period,
} from "./limitHistory";
import type { UsageSection } from "./rateLimitTypes";

const minute = 60000;
const hour = 60 * minute;
const end = 1800000000000;

it("connects delayed readings but splits refunds and excludes future usage", () => {
  const start = new Date(2026, 5, 10, 6).getTime();
  const at = (n: number) => start + n * minute;
  const cycle: Period = {
    minutes: 300,
    end: at(300),
    samples: [
      [at(5), 12],
      [at(15), 13],
      [at(20), 13],
      [at(50), 35],
      [at(65), 0],
      [at(70), 1],
      [at(71), 5],
    ],
  };
  const [today] = chartHistory([cycle], at(70), null);
  expect(today.curves.map((line) => line.map((s) => s.used))).toEqual([
    [12, 13, 13, 35],
    [0, 1],
  ]);
  expect(today.curves[0][0].x).toBe(progress(today, at(5)));
});

it("joins weekly readings across long pauses without using the pauses for a recent forecast", () => {
  const now = end - 24 * hour;
  const cycle: Period = {
    minutes: 10080,
    end,
    samples: [
      [now - 46.5 * hour, 16],
      [now - 8 * hour, 16],
      [now, 24],
    ],
  };
  const [week] = chartHistory([cycle], now, cycle);
  expect(week.curves).toEqual([
    cycle.samples.map(([at, used]) => ({ x: progress(cycle, at), used })),
  ]);
  expect(forecast(cycle, now)).toBeNull();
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

function gemini(
  at: number,
  minutes: number,
  offset: number,
  usedPercent = 0,
  provider = "antigravity-acp",
) {
  return monitorSections(
    {
      provider,
      configured: true,
      status: "ok",
      updatedAt: at,
      error: null,
      weekly: null,
      session: null,
      modelWindows: [
        {
          modelId: "Gemini",
          period: minutes === 300 ? "session" : "weekly",
          window: {
            ...section.window,
            windowMinutes: minutes,
            usedPercent,
            resetsAt: at + minutes * minute + offset,
          },
        },
      ],
    },
    at,
  )[0];
}

it.each([
  300, 10080,
])("keeps Gemini's floating %i-minute readings separate from its first forecast", (minutes) => {
  const prior: Period = { end, minutes, samples: [[end - minute, 82]] };
  const first = gemini(end, minutes, -374);
  const initial = appendReading([prior], first, end);
  const now = end + 12 * minute;
  const idle = gemini(now, minutes, 800);
  const key = seriesKey("antigravity-acp", "team", idle);
  const saved = appendReading(
    initial,
    gemini(end + 4 * minute, minutes, 800),
    end + 4 * minute,
  );
  const periods = parseHistory({ [key]: appendReading(saved, idle, now) })[key];
  expect(periods).toHaveLength(2);
  expect(periods[1]).toEqual(prior);
  expect(periods[0].samples[0]).toEqual([end, 0]);
  expect(periods[0].samples.at(-1)).toEqual([now, 0]);
  expect(estimatePace(periods[0], now)).toBeNull();
  const week = gemini(now, 10080, 800);
  const axis = weeklyAxis([week], idle, now);
  expect(axis?.awaitingUsage).toBe(true);
  const [chart] = chartHistory(periods, now, axis);
  expect(chart.curves.map((line) => line[0].used)).toEqual([82, 0]);
  expect(chart.curves.at(-1)?.at(-1)?.x).toBeCloseTo(1);

  const at = now + 5 * minute;
  const live = appendReading(periods, gemini(at, minutes, -4 * minute, 1), at);
  expect(live[0].samples).toEqual([[at, 1]]);
  expect(estimatePace(live[0], at)).toMatchObject({ basis: "cycle", rate: 15 });
  const later = at + 12 * minute;
  const next = appendReading(
    live,
    gemini(later, minutes, -16 * minute, 2),
    later,
  );
  expect(estimatePace(next[0], later)).toMatchObject({
    basis: "recent",
    rate: 5,
  });
  expect(next[1]).toEqual(prior);
});

it("keeps the first Gemini point when the next poll confirms a slightly later reset", () => {
  const first = appendReading([], gemini(end, 10080, 800, 1), end);
  const now = end + 12 * minute;
  const next = gemini(now, 10080, 800 - 12 * minute, 2);
  const periods = appendReading(first, next, now);
  const [week] = chartHistory(periods, now, weeklyAxis([next], next, now));
  expect(week.curves[0].map((p) => p.used)).toEqual([1, 2]);
  expect(week.curves[0][0].x).toBe(0);
  expect(estimatePace(periods[0], now)?.elapsed).toBe(12 * minute - 800);
  expect(first[0].samples[0]).toEqual([end, 1]);
});

it("recognizes an existing idle Gemini sample without weakening other reset checks", () => {
  const legacy: Period = {
    end: end + 10080 * minute,
    minutes: 10080,
    samples: [[end, 0]],
  };
  const idle = gemini(end, 10080, 800);
  const marked = appendReading([legacy], idle, end);
  expect(marked[0].awaitingUsage).toBe(true);
  expect(appendReading(marked, idle, end)).toBe(marked);
  expect(appendReading([], gemini(end, 10080, 800, 1), end)[0].samples).toEqual(
    [[end, 1]],
  );
  expect(appendReading([], gemini(end, 10080, minute), end)).toEqual([]);
  expect(
    appendReading([], gemini(end, 10080, 800, 0, "codex-acp"), end),
  ).toEqual([]);
});

it("restores measured history, retaining an early reset and preferring live observations", () => {
  const at = end - 4 * 86400000;
  const older = end - 86400000;
  const live: Period[] = [
    {
      end,
      minutes: 10080,
      samples: [
        [at, 28],
        [at + 3 * minute, 29],
      ],
    },
  ];
  const recovered = mergeReadings(live, [
    { at: at - 60 * minute, end: end + 2000, minutes: 10080, used: 25 },
    { at: at - 4 * 86400000, end: older, minutes: 10080, used: 66 },
    { at: at - 120 * minute, end: end - 1000, minutes: 10080, used: 22 },
    { at, end, minutes: 10080, used: 31 },
    { at: at + minute, end, minutes: 10080, used: 90 },
  ]);
  expect(recovered).toHaveLength(2);
  expect(recovered[0].samples).toEqual([
    [at - 120 * minute, 22],
    [at - 60 * minute, 25],
    ...live[0].samples,
  ]);
  expect(recovered[1].samples).toEqual([[at - 4 * 86400000, 66]]);
  expect(live[0].samples).toHaveLength(2);
  expect(forecast(recovered[0], at + 3 * minute)?.rate).toBeCloseTo(
    (7 * 60) / 123,
  );
});

it("restores the start of each live cycle and missing cycles without crossing a reset", () => {
  const span = 300 * minute;
  const prior = {
    ...p,
    end: end - 2 * span,
    samples: [[end - 3 * span, 8]],
  } satisfies Period;
  const recovered = mergeReadings(
    [p, prior],
    [
      { at: end - 250 * minute, end, minutes: 300, used: 5 },
      { at: end - 130 * minute, end, minutes: 300, used: 99 },
      { at: end - 2 * span, end: end - span, minutes: 300, used: 3 },
      { at: end - 3 * span + minute, end: prior.end, minutes: 300, used: 99 },
    ],
  );
  expect(recovered.map((period) => period.end)).toEqual([
    end,
    end - span,
    prior.end,
  ]);
  expect(recovered[0].samples).toEqual([[end - 250 * minute, 5], ...p.samples]);
  expect(recovered[1].samples).toEqual([[end - 2 * span, 3]]);
  expect(recovered[2]).toEqual(prior);
});

it("marks an initial reset-cycle estimate separately and never invents historical samples", () => {
  const now = end - 150 * 60 * minute;
  const cycle: Period = {
    end,
    minutes: 10080,
    samples: [
      [now - 3 * minute, 28],
      [now, 29],
    ],
  };
  const early = estimatePace(cycle, now);
  expect(early?.basis).toBe("cycle");
  expect(early?.rate).toBeCloseTo(29 / 18);
  expect(early?.hit).toBeCloseTo(now + (71 * 18 * 3600000) / 29, 0);
  expect(cycle.samples).toHaveLength(2);
  expect(estimatePace({ ...cycle, samples: [[now, 29]] }, now)?.basis).toBe(
    "cycle",
  );
  expect(estimatePace(cycle, now + 120 * minute)?.hit).toBe(early?.hit);
  expect(estimatePace(cycle, now + 121 * minute)).toBeNull();
  expect(estimatePace({ ...cycle, samples: [[now, 100]] }, now)).toBeNull();
  expect(
    estimatePace(
      {
        ...cycle,
        samples: [
          [now - minute, 53],
          [now, 29],
        ],
      },
      now,
    ),
  ).toBeNull();
  expect(estimatePace(p, end - 120 * minute)?.basis).toBe("recent");
});

it("draws actual percentages at both ends of a measured interval", () => {
  const now = end - 150 * 60 * minute;
  const cycle: Period = {
    end,
    minutes: 10080,
    samples: [
      [now - 3 * minute, 28],
      [now, 29],
    ],
  };
  const [chart] = chartHistory([cycle], now, cycle);
  expect(chart.curves[0]).toEqual([
    { x: progress(cycle, now - 3 * minute), used: 28 },
    { x: progress(cycle, now), used: 29 },
  ]);
});

it("keeps sub-minute updates without inventing a reading at the day boundary", () => {
  const start = new Date(2026, 5, 10, 6).getTime();
  const at = start + 5 * minute;
  const cycle: Period = {
    end: start + 60 * minute,
    minutes: 300,
    samples: [
      [at - 15 * minute, 28],
      [at, 29],
      [at + 1000, 29],
    ],
  };
  const [today] = chartHistory([cycle], at + 1000, null);
  expect(today.curves).toEqual([
    [
      { x: progress(today, at), used: 29 },
      { x: progress(today, at + 1000), used: 29 },
    ],
  ]);
});

it("clips a monthly quota to the selected week without replacing its reset clock", () => {
  const now = end - 60 * minute;
  const monthly: Period = {
    minutes: 30 * 24 * 60,
    end: end + 10 * 24 * 60 * minute,
    samples: [
      [now - 60 * minute, 20],
      [now, 21],
    ],
  };
  const week = { end, minutes: 10080 };
  const [chart] = chartHistory([monthly], now, week);
  expect(chart.curves).toEqual([
    [
      { x: progress(week, now - 60 * minute), used: 20 },
      { x: progress(week, now), used: 21 },
    ],
  ]);
});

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

it("shows the same weekly percentages on the local days and the full week", () => {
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
  expect(today.curves.flat().map((v) => v.used)).toEqual([20, 26]);
  expect(today.curves[0][0].x).toBe(0);
  expect(today.curves[0][1].x).toBeCloseTo(1 / 24);
  expect(yesterday.curves.flat().map((v) => v.used)).toEqual([18, 19]);
  expect(yesterday.end).toBe(start);
  const [whole] = chartHistory([week], now, week);
  expect(whole.curves.flat().map((v) => v.used)).toEqual([18, 19, 20, 26]);
  expect(whole.end).toBe(week.end);
});

it("compares actual reset weeks even when the provider reset a week early", () => {
  const week = 10080 * minute;
  const oneDay = 1440 * minute;
  const cycle = (until: number, used: number): Period => ({
    end: until,
    minutes: 10080,
    samples: [
      [until - week + 5 * minute, 0],
      [until - week + 20 * minute, used],
    ],
  });
  const current = cycle(end, 1);
  const before = cycle(end - oneDay, 4);
  const older = cycle(end - 2 * oneDay, 2);
  const charts = chartHistory([current, before, older], end - oneDay, current);
  expect(charts.map((chart) => chart.end)).toEqual([
    end,
    before.end,
    older.end,
  ]);
  expect(charts.map((chart) => chart.curves.length)).toEqual([1, 1, 1]);
  expect(charts[1].curves[0][1].x).toBeCloseTo(20 / 10080);
  expect(charts[1].curves[0][1].used).toBe(4);
  const noCurrent = chartHistory([before], end - oneDay, current);
  expect(noCurrent[0].curves).toEqual([]);
  expect(noCurrent[1].end).toBe(before.end);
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
  expect(week.curves.every((curve) => curve.length === 3)).toBe(true);
  expect(week.curves.flat().every(({ x }) => x >= 0 && x <= 1)).toBe(true);
  expect(week.curves[0][0].x).toBeLessThan(week.curves[33][0].x);
});

it("keeps the live five-hour usage and refunds at the original resolution", () => {
  let periods: Period[] = [];
  for (const [i, used] of [20, 23, 10, 15, 18].entries()) {
    const limit = {
      ...section,
      window: { ...section.window, usedPercent: used },
    };
    periods = appendReading(periods, limit, end - (5 - i) * minute);
  }
  const [week] = chartHistory(periods, end - minute, { end, minutes: 10080 });
  expect(week.curves.map((line) => line.map((s) => s.used))).toEqual([
    [20, 23],
    [10, 15, 18],
  ]);
});

it("keeps weekly spikes and refunds between frequent updates, including after restoration", () => {
  const start = end - 120 * minute;
  let periods = mergeReadings(
    [],
    [
      { at: start, end, minutes: 10080, used: 28 },
      { at: start + 3 * minute, end, minutes: 10080, used: 29 },
    ],
  );
  for (const [i, usedPercent] of [35, 27, 30].entries()) {
    periods = appendReading(
      periods,
      { ...weekly, window: { ...weekly.window, usedPercent } },
      start + (i + 2) * 3 * minute,
    );
  }
  expect(periods[0].samples.map(([, used]) => used)).toEqual([
    28, 29, 35, 27, 30,
  ]);
  expect(estimatePace(periods[0], start + 12 * minute)).toBeNull();
});

it("rejects future samples even when the history is long enough for a recent trend", () => {
  expect(estimatePace(p, end - 121 * minute)).toBeNull();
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
  expect(forecast(p, now + 30 * minute)).toEqual(forecast(p, now));
  expect(forecast(p, now + 31 * minute)).toBeNull();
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

const dayStart = new Date(2026, 5, 10, 6).getTime();
const day = { end: dayStart + 24 * hour, minutes: 1440 };
const atHour = (n: number) => dayStart + n * hour;

it("budgets the observed part of the day and leaves unmeasured hours blank", () => {
  const week: Period = {
    minutes: 10080,
    end: atHour(102),
    samples: [
      [atHour(-1), 10],
      [atHour(2), 50],
      [atHour(2.5), 51],
      [atHour(3), 54],
      [atHour(4), 54],
      [atHour(7), 59],
      [atHour(8), 82],
    ],
  };
  const usage = dayUsage([week], day, atHour(7));
  expect(usage.first).toBe(atHour(2));
  expect(usage.total).toBe(9);
  expect(usage.budget).toBe(11);
  expect(usage.unassigned).toBe(5);
  expect(usage.hours.slice(0, 8)).toEqual([
    null,
    null,
    4,
    0,
    null,
    null,
    null,
    null,
  ]);
  expect(dayUsage([week], day, atHour(2)).total).toBeNull();
});

it("counts Gemini corrections once without changing the raw chart or using future samples", () => {
  const now = atHour(2);
  const cycle: Period = {
    end: atHour(24 * 6),
    minutes: 10080,
    samples: [
      [atHour(0), 47],
      [atHour(0.5), 48],
      [atHour(1), 47.25],
      [atHour(1.5), 48],
      [now, 49],
      [atHour(3), 46],
    ],
  };
  const usage = dayUsage([cycle], day, now, true);
  expect(usage.hours.slice(0, 2)).toEqual([0.25, 1.75]);
  expect(usage.total).toBe(2);
  expect(usage.budget).toBeGreaterThan(0);
  const [chart] = chartHistory([cycle], now, cycle, true);
  expect(chart.curves.map((line) => line.map((point) => point.used))).toEqual([
    [47, 48, 47.25, 48, 49],
  ]);
  expect(dayUsage([cycle], day, atHour(3), true).total).toBe(0);
  const atClose = estimatePace(cycle, atHour(3), true);
  expect(atClose?.basis).toBe("cycle");
  expect(atClose?.rate).toBeCloseTo(46 / 27);
  expect(estimatePace(cycle, atHour(3))).toBeNull();
  expect(estimatePace(cycle, atHour(5.5), true)).toBeNull();
});

it("caps the daily budget at reset, splits cycles and ignores negative deltas", () => {
  const before: Period = {
    minutes: 10080,
    end: atHour(3),
    samples: [
      [atHour(0), 91],
      [atHour(1), 93],
    ],
  };
  expect(dayUsage([before], day, atHour(2)).budget).toBe(9);
  const after: Period = {
    minutes: 10080,
    end: atHour(171),
    samples: [
      [atHour(3), 1],
      [atHour(4), 4],
      [atHour(4.5), 2],
      [atHour(5), 3],
    ],
  };
  const usage = dayUsage([after, before], day, atHour(5));
  expect(usage.total).toBe(6);
  expect(usage.hours.slice(0, 5)).toEqual([2, null, null, 3, 1]);
  expect(usage.budget).toBeNull();
  expect(dayUsage([after], day, atHour(5)).budget).toBeNull();
});

it.each([23, 25])("keeps all %i elapsed hours on clock changes", (length) => {
  const axis = { end: atHour(length), minutes: length * 60 };
  expect(dayUsage([], axis, axis.end).hours).toHaveLength(length);
});
