// What a run plan owes, counted the way `preview_run` counts it before the
// service admits the plan.
import { useLayoutEffect, useRef } from "react";
import type {
  BenchmarkManifestSummary,
  BenchmarkVersionSummary,
} from "../types";

/** Seats reserved per ordinary panel (runner::MAX_JUDGES). */
export const JUDGE_CALLS = 3;

type JudgedCase = Pick<BenchmarkManifestSummary, "evaluator" | "environment">;

function declaredSeats(draft: JudgedCase): number | null {
  if (draft.evaluator.kind !== "rubric") return null;
  const environment = draft.environment;
  const panel =
    environment &&
    typeof environment === "object" &&
    "judgePanel" in environment
      ? environment.judgePanel
      : undefined;
  if (panel && typeof panel === "object" && "judges" in panel) {
    const judges = panel.judges;
    if (Array.isArray(judges) && judges.length >= 2 && judges.length <= 3)
      return judges.length;
  }
  return null;
}

export function hasOptionalPanel({
  manifest,
}: BenchmarkVersionSummary): boolean {
  return manifest.workflow == null && declaredSeats(manifest) != null;
}

/** The service reserves the declared seats under either policy. */
export function judgeCalls(draft: JudgedCase): number {
  const environment = draft.environment;
  const rubric = draft.evaluator.kind === "rubric";
  if (environment && typeof environment === "object") {
    if ("judgeSamples" in environment) {
      const samples = environment.judgeSamples;
      if (
        !rubric ||
        (samples !== 1 && samples !== 3) ||
        "judgePanel" in environment ||
        "criticalChecks" in environment ||
        "requiredMotion" in environment
      )
        return NaN;
      return JUDGE_CALLS * samples;
    }
    if ("judgePanel" in environment) return declaredSeats(draft) ?? NaN;
  }
  return rubric ? JUDGE_CALLS : 0;
}

/**
 * Repetitions a measurement needs before a case counts, and a case counts
 * only when every one of them passed (analysis::REQUIRED_REPETITIONS). A run
 * of fewer is a quick check that never enters a board.
 */
export const REQUIRED_REPETITIONS = 3;

/**
 * How long a run stays open after it started, time it spent paused left out
 * (analysis::RUN_WINDOW_MS): the window in which its unfinished cases may
 * still be measured. Once it closes the run is final, complete cells kept
 * and the rest dropped.
 */
export const RUN_WINDOW_MS = 24 * 60 * 60 * 1000;

type RunWindow = {
  createdAt: number;
  bakedAt?: number | null;
  pausedMs?: number;
  pausedSince?: number | null;
};

/** When a run's window closes as of `now`: a paused run's window waits for it. */
export function runWindowCloses(run: RunWindow, now = Date.now()): number {
  const resting =
    run.pausedSince == null ? 0 : Math.max(0, now - run.pausedSince);
  return run.createdAt + RUN_WINDOW_MS + (run.pausedMs ?? 0) + resting;
}

/** Whether a run may still be finished: its window is open and it is not baked. */
export function runWindowOpen(run: RunWindow, now: number): boolean {
  return run.bakedAt == null && now < runWindowCloses(run, now);
}

/**
 * Every turn one repetition of `versions` takes on one configuration: each
 * workflow step plus the judge reservation of a judged case. A candidate owes
 * the cases it wrote too; the service runs and labels them.
 */
export function plannedTurns(
  versions: readonly BenchmarkVersionSummary[],
  configurations = 1,
  repetitions = 1,
): number {
  const turns =
    versions.reduce(
      (total, version) =>
        total +
        (version.manifest.workflow?.steps.length ?? 1) +
        judgeCalls(version.manifest),
      0,
    ) *
    configurations *
    repetitions;
  return validExecutionCount(turns) ? turns : NaN;
}

export function validExecutionCount(count: number): boolean {
  return Number.isInteger(count) && count >= 0 && count <= 0xffff_ffff;
}

/** A preview expires on a changed plan or unmount, even if the same
 * settings return while the native check is pending. */
export function usePreviewGuard(signature: string) {
  const active = useRef<{ signature: string } | null>(null);
  useLayoutEffect(() => {
    active.current = { signature };
    return () => {
      active.current = null;
    };
  }, [signature]);
  return () => {
    const checked = active.current;
    return () => checked !== null && checked === active.current;
  };
}
