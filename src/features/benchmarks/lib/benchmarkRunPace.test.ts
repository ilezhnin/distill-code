import { afterEach, describe, expect, it } from "vitest";
import { runSummary } from "../__tests__/fixtures";
import type { RunSummary } from "../types";
import { RUN_WINDOW_MS } from "./benchmarkPlan";
import { observeRunPace, roughSpan, runPace } from "./benchmarkRunPace";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NOW = Date.UTC(2026, 10, 14, 18, 0, 0);

const run = (rest: Partial<RunSummary>): RunSummary => ({
  ...runSummary,
  id: "paced",
  state: "running",
  createdAt: NOW - 16 * HOUR,
  cellCount: 346,
  settledCellCount: 75,
  ...rest,
});
/** The run as it stood `minutesAgo`, with so many tests settled. */
const watch = (minutesAgo: number, settled: number, rest = {}) =>
  observeRunPace(
    run({ settledCellCount: settled, ...rest }),
    NOW - minutesAgo * MINUTE,
  );

afterEach(() => {
  // A run that stands keeps no pace.
  observeRunPace(run({ state: "paused" }), NOW);
});

describe("runPace", () => {
  it("reads what is left from the stretch watched, not from the run's whole life", () => {
    // Sixteen hours old with 75 of 346 settled, most of them long ago; over
    // the half hour watched it settled fifteen more.
    watch(30, 60);
    watch(20, 66);
    watch(5, 75);
    expect(runPace(run({}), NOW)).toEqual({
      remainingMs: (30 * MINUTE * (346 - 75)) / 15,
      watchedMs: 30 * MINUTE,
      closesAt: NOW - 16 * HOUR + RUN_WINDOW_MS,
      pastWindow: true,
    });
  });

  it("reads no further back than its window, and counts the time since the last test settled", () => {
    // An hour and a half ago the run crawled; the window holds the last 45
    // minutes or a little more.
    watch(90, 10);
    watch(80, 11);
    watch(50, 12);
    watch(40, 30);
    watch(10, 60);
    const pace = runPace(run({ settledCellCount: 60 }), NOW);
    expect(pace?.watchedMs).toBe(50 * MINUTE);
    expect(pace?.remainingMs).toBe((50 * MINUTE * (346 - 60)) / 48);
  });

  it("estimates nothing until it has watched long enough and seen enough tests settle", () => {
    expect(runPace(run({}), NOW)).toBeNull();
    watch(9, 60);
    expect(runPace(run({}), NOW)).toBeNull();
    observeRunPace(run({ state: "paused" }), NOW);
    watch(30, 73);
    expect(runPace(run({}), NOW)).toBeNull();
    watch(1, 76);
    expect(runPace(run({ settledCellCount: 76 }), NOW)).not.toBeNull();
  });

  it("starts over once the run has stood, and for a count that went back", () => {
    watch(30, 60);
    watch(20, 75, { state: "paused" });
    watch(12, 75);
    expect(runPace(run({ settledCellCount: 90 }), NOW)?.watchedMs).toBe(
      12 * MINUTE,
    );
    // Another plan: fewer tests settled than before.
    watch(11, 5);
    expect(runPace(run({ settledCellCount: 20 }), NOW)?.watchedMs).toBe(
      11 * MINUTE,
    );
  });

  it("estimates nothing for a run that stands or has nothing left", () => {
    watch(30, 60);
    expect(runPace(run({ state: "pausing" }), NOW)).toBeNull();
    expect(runPace(run({ settledCellCount: 346 }), NOW)).toBeNull();
  });

  it("says a run would outlast its window only with enough tests behind the pace", () => {
    watch(30, 70);
    const early = runPace(run({}), NOW);
    // Five tests in half an hour: twenty-seven hours for the rest, shown
    // but not yet believed.
    expect(early?.remainingMs).toBe((30 * MINUTE * 271) / 5);
    expect(early?.pastWindow).toBe(false);
  });
});

describe("runPace by kind of test", () => {
  const base = runSummary.request.configurations[0];
  const request = {
    ...runSummary.request,
    configurations: [
      { ...base, id: "text", executionProfile: "native_text" },
      { ...base, id: "repository", executionProfile: "protected_repository" },
    ],
  };
  const texts = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      configurationId: "text",
      versionId: `text-${index}`,
    }));
  const repositories = (lengths: (number | undefined)[]) =>
    lengths.map((length, index) => ({
      configurationId: "repository",
      versionId: `repository-${index}`,
      length,
    }));
  const standing = (openCells: RunSummary["openCells"]) =>
    run({
      request,
      openCells,
      cellCount: 100,
      settledCellCount: 100 - (openCells?.length ?? 0),
    });
  const watchCells = (minutesAgo: number, cells: RunSummary["openCells"]) =>
    observeRunPace(standing(cells), NOW - minutesAgo * MINUTE);

  it("lets the kind that takes longest decide", () => {
    // In half an hour twenty of the forty text tests settled and five of the
    // twenty repository ones: half an hour against an hour and a half.
    watchCells(30, [...texts(40), ...repositories(Array(20).fill(1000))]);
    const now = standing([...texts(20), ...repositories(Array(15).fill(1000))]);
    expect(runPace(now, NOW)?.remainingMs).toBe(90 * MINUTE);
  });

  it("weighs repository tests by how long they last, not by their number", () => {
    // The longest went out first: four tests of three units took half an
    // hour, so the eight short ones left take ten minutes, not an hour.
    const short = Array(8).fill(500);
    watchCells(30, repositories([...short, 3000, 3000, 3000, 3000]));
    expect(runPace(standing(repositories(short)), NOW)?.remainingMs).toBe(
      10 * MINUTE,
    );
  });

  it("estimates nothing from text tests while repository ones have yet to settle", () => {
    watchCells(30, [...texts(40), ...repositories([3000, 1000])]);
    const now = standing([...texts(10), ...repositories([3000, 1000])]);
    expect(runPace(now, NOW)).toBeNull();
    // Without repository tests the text ones decide.
    observeRunPace(run({ state: "paused" }), NOW);
    watchCells(30, texts(40));
    expect(runPace(standing(texts(10)), NOW)?.remainingMs).toBe(10 * MINUTE);
  });

  it("lets a few text tests that wait hide nothing", () => {
    watchCells(30, [...texts(2), ...repositories(Array(10).fill(1000))]);
    const now = standing([...texts(2), ...repositories(Array(5).fill(1000))]);
    expect(runPace(now, NOW)?.remainingMs).toBe(30 * MINUTE);
  });

  // Repository tests of 36 minutes and text tests of five on four seats.
  const lasting = (count: number) =>
    texts(count).map((cell) => ({ ...cell, length: 140 }));

  it("counts text tests that wait for the seats of repository ones", () => {
    // In 45 minutes four seats finish five repository tests and no text one.
    watchCells(45, [...lasting(300), ...repositories(Array(19).fill(1000))]);
    const cells = repositories(Array(14).fill(1000));
    const pace = runPace(standing([...lasting(300), ...cells]), NOW);
    expect(pace?.remainingMs).toBe((45 * MINUTE * (14_000 + 42_000)) / 5000);
    // A run that does not say how long they last says nothing, not "2h".
    observeRunPace(run({ state: "paused" }), NOW);
    watchCells(45, [...texts(300), ...repositories(Array(19).fill(1000))]);
    expect(runPace(standing([...texts(300), ...cells]), NOW)).toBeNull();
    // Three of them settled meanwhile: their own pace alone would say "3d".
    observeRunPace(run({ state: "paused" }), NOW);
    watchCells(45, [...lasting(303), ...repositories(Array(19).fill(1000))]);
    expect(
      runPace(standing([...lasting(300), ...cells]), NOW)?.remainingMs,
    ).toBe((45 * MINUTE * 56_000) / 5420);
  });

  it("lets repository tests outlast the rest where the machine holds them back", () => {
    // Text tests fly through the seats two repository tests at a time leave.
    watchCells(30, [...lasting(300), ...repositories(Array(10).fill(1000))]);
    const cells = repositories(Array(6).fill(1000));
    const pace = runPace(standing([...lasting(20), ...cells]), NOW);
    expect(pace?.remainingMs).toBe((30 * MINUTE * 6000) / 4000);
  });

  it("goes on saying what is left while the last repository tests run", () => {
    watchCells(45, [...lasting(300), ...repositories([1000, 1000])]);
    const now = standing([...lasting(100), ...repositories([1000])]);
    expect(runPace(now, NOW)?.remainingMs).toBeCloseTo(
      (45 * MINUTE * (14_000 + 1000)) / (28_000 + 1000),
      3,
    );
  });

  it("reads tests that settle slower than the window from a longer stretch", () => {
    // One every forty minutes: a single one within the window, three in two
    // hours.
    for (const [minutesAgo, tests] of [
      [120, 9],
      [80, 8],
      [40, 7],
    ])
      watchCells(minutesAgo, repositories(Array(tests).fill(1000)));
    const pace = runPace(standing(repositories(Array(6).fill(1000))), NOW);
    expect(pace?.watchedMs).toBe(120 * MINUTE);
    expect(pace?.remainingMs).toBe(240 * MINUTE);
  });

  it("says nothing while the run stands for a usage limit", () => {
    watchCells(80, repositories(Array(30).fill(1000)));
    watchCells(50, repositories(Array(20).fill(1000)));
    const stands = standing(repositories(Array(20).fill(1000)));
    expect(runPace(stands, NOW - 20 * MINUTE)?.remainingMs).toBe(
      (60 * MINUTE * 20) / 10,
    );
    expect(runPace(stands, NOW)).toBeNull();
  });

  it("starts over once the run says how long its tests last", () => {
    watchCells(30, repositories(Array(10).fill(undefined)));
    watchCells(20, repositories(Array(10).fill(200)));
    const pace = runPace(standing(repositories(Array(5).fill(200))), NOW);
    expect(pace?.watchedMs).toBe(20 * MINUTE);
    expect(pace?.remainingMs).toBe(20 * MINUTE);
  });
});

describe("roughSpan", () => {
  it("rounds a span the way an estimate is said", () => {
    expect(roughSpan(40_000)).toBe("5m");
    expect(roughSpan(33 * MINUTE)).toBe("35m");
    expect(roughSpan(58 * MINUTE)).toBe("1h");
    expect(roughSpan(HOUR)).toBe("1h");
    expect(roughSpan(5 * HOUR + 38 * MINUTE)).toBe("5h 40m");
    expect(roughSpan(9 * HOUR + 58 * MINUTE)).toBe("10h");
    expect(roughSpan(27.4 * HOUR)).toBe("27h");
    expect(roughSpan(80 * HOUR)).toBe("3d");
  });
});
