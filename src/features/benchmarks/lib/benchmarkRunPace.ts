// How long a run has left at the pace it keeps now, for the activity strip.
import type { RunSummary } from "../types";
import { cellProgress } from "./benchmarkActivity";
import { runWindowCloses } from "./benchmarkPlan";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * How far back a pace is read. A run flies a few attempts at once when it
 * starts or is taken up again and many more an hour later, so what it did
 * over its whole life says little about what it does now (11-17: a run that
 * had crawled through an evening of stops read "26h left" while forty
 * attempts at once left it about six).
 */
const WINDOW_MS = 45 * MINUTE;
/** How far back it is read where so little settled that the window says too little. */
const LONG_WINDOW_MS = 3 * HOUR;
/** The least watching and the fewest tests settled a pace is read from. */
const MIN_WATCHED_MS = 10 * MINUTE;
const MIN_SETTLED = 3;
/** Tests a warning is read from: a short stretch is shown, not yet believed. */
const WARNING_MIN_SETTLED = 10;

/** The tests of one kind a run has left, and the work in them. */
interface Left {
  tests: number;
  /** How long the tests last together, each in thousandths of a typical one. */
  work: number;
}

interface Standing {
  tests: number;
  /** Whether the run said by then how long its tests last. */
  timed: boolean;
  /** Whether the work of its kinds is in the same unit. */
  comparable: boolean;
  /** By execution profile. */
  left: Map<string, Left>;
}

interface Sample extends Standing {
  at: number;
}

const REPOSITORY = "protected_repository";
const TYPICAL = 1000;

/**
 * What a run has left, by kind of test. Repository tests go out longest
 * first and text tests in the room beside them, so the number of tests left
 * says little about how long they take.
 */
function leftToRun(run: RunSummary): Standing {
  const { settled, total } = cellProgress(run);
  // A summary an older host wrote names no cells.
  const cells = run.openCells ?? [];
  if (cells.length === 0) {
    const tests = total - settled;
    const left = new Map([["", { tests, work: tests * TYPICAL }]]);
    return { tests, timed: false, comparable: true, left };
  }
  const profiles = new Map(
    run.request.configurations.map((entry) => [
      entry.id,
      entry.executionProfile,
    ]),
  );
  const left = new Map<string, Left>();
  let comparable = true;
  for (const cell of cells) {
    const kind = profiles.get(cell.configurationId) ?? "";
    const { tests, work } = left.get(kind) ?? { tests: 0, work: 0 };
    left.set(kind, {
      tests: tests + 1,
      work: work + (cell.length ?? TYPICAL),
    });
    // The unit is a typical repository test, which a text test is not.
    if (kind !== REPOSITORY && cell.length === undefined) comparable = false;
  }
  return {
    tests: cells.length,
    timed: cells.some((cell) => cell.length !== undefined),
    comparable: comparable || left.size === 1,
    left,
  };
}

/** What `kinds` have left together. */
function together(left: Map<string, Left>, kinds: string[]): Left {
  const sum = { tests: 0, work: 0 };
  for (const kind of kinds) {
    sum.tests += left.get(kind)?.tests ?? 0;
    sum.work += left.get(kind)?.work ?? 0;
  }
  return sum;
}

/**
 * Where each dispatching run stood when the number of tests it has left last
 * moved, back to the newest moment the window still reaches. Kept while the
 * app runs: a pace is something watched, not something a summary carries.
 */
const watched = new Map<string, Sample[]>();

/**
 * Note where a run stands now. Called wherever run summaries arrive, on
 * every page. A run that stands keeps no pace: it starts over, at whatever
 * number of attempts its accounts then allow, when it is taken up again.
 */
export function observeRunPace(run: RunSummary, now: number): void {
  if (run.state !== "running") {
    watched.delete(run.id);
    return;
  }
  const standing = leftToRun(run);
  const samples = watched.get(run.id) ?? [];
  const last = samples.at(-1);
  // More tests left than before are another plan's, and work measured before
  // the lengths were known is no measure of work after.
  if (last && (standing.tests > last.tests || (standing.timed && !last.timed)))
    samples.length = 0;
  if (samples.length === 0 || standing.tests !== last?.tests)
    samples.push({ at: now, ...standing });
  while (samples.length > 1 && now - samples[1].at >= LONG_WINDOW_MS)
    samples.shift();
  watched.set(run.id, samples);
}

export interface RunPace {
  /** What is left at the pace of the stretch watched, in milliseconds. */
  remainingMs: number;
  /** How long the stretch the pace is read from is. */
  watchedMs: number;
  /** When the run's window closes and its unfinished tests are dropped. */
  closesAt: number;
  /** The run would still be measuring when its window closes. */
  pastWindow: boolean;
}

/**
 * The time a dispatching run has left at the pace it has kept lately: the
 * work settled over the stretch watched against the work left. Its tests
 * share the run's room, so all of them count together; repository tests also
 * by themselves, since the machine takes only so many at once and the last of
 * them may outlast the rest. Where a run does not say how long its text tests
 * last beside them, each kind counts by itself. The longest answer stands: an
 * estimate, and none at all for a run that stands, has nothing left, or has
 * not been watched settle enough yet.
 */
export function runPace(run: RunSummary, now: number): RunPace | null {
  if (run.state !== "running") return null;
  const { settled, total } = cellProgress(run);
  const samples = watched.get(run.id) ?? [];
  if (samples.length === 0 || settled >= total) return null;
  // The newest moment the window no longer holds, else when watching began.
  const recent =
    samples.findLast((sample) => now - sample.at >= WINDOW_MS) ?? samples[0];
  const { tests, comparable, left } = leftToRun(run);
  // One that settled nothing since then stands, for a usage limit say, and
  // its pace from before says nothing of when it ends.
  if (tests === recent.tests) return null;
  const kinds = [...left.keys()];
  const readings = comparable
    ? [kinds, kinds.filter((kind) => kind === REPOSITORY)]
    : kinds.map((kind) => [kind]);
  let slowest: Pick<RunPace, "remainingMs" | "watchedMs"> | null = null;
  let believed = false;
  for (const reading of readings) {
    const rest = together(left, reading);
    if (rest.tests === 0) continue;
    const settledSince = (sample: Sample) =>
      together(sample.left, reading).tests - rest.tests;
    const since = [recent, samples[0]].find(
      (sample) => settledSince(sample) >= MIN_SETTLED,
    );
    if (!since) {
      // Too few settled to tell. One or two tests left hide nothing, unless
      // they are repository ones no other test is measured against.
      const hidden = !comparable && reading[0] === REPOSITORY;
      if (rest.tests >= MIN_SETTLED || hidden) return null;
      continue;
    }
    const watchedMs = now - since.at;
    if (watchedMs < MIN_WATCHED_MS) return null;
    const done = together(since.left, reading).work - rest.work;
    const remainingMs = (watchedMs / done) * rest.work;
    if (slowest && remainingMs <= slowest.remainingMs) continue;
    slowest = { remainingMs, watchedMs };
    believed = settledSince(since) >= WARNING_MIN_SETTLED;
  }
  if (!slowest) return null;
  const closesAt = runWindowCloses(run, now);
  return {
    ...slowest,
    closesAt,
    pastWindow: believed && now + slowest.remainingMs > closesAt,
  };
}

/** `35m`, `5h 40m`, `27h`, `3d`: a span no finer than an estimate deserves. */
export function roughSpan(milliseconds: number): string {
  if (milliseconds < HOUR) {
    const minutes = Math.max(5, Math.round(milliseconds / (5 * MINUTE)) * 5);
    return minutes >= 60 ? "1h" : `${minutes}m`;
  }
  if (milliseconds < 10 * HOUR) {
    const tens = Math.round(milliseconds / (10 * MINUTE));
    const minutes = (tens % 6) * 10;
    const hours = Math.floor(tens / 6);
    return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
  }
  const hours = Math.round(milliseconds / HOUR);
  return hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}
