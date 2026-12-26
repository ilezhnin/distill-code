// One test's progress as every run view shows it: queued, running with its
// clock, judged, then its repetitions passed of those scored, with a check
// only when every one passed, and the time it took.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { IconHourglass } from "@tabler/icons-react";
import { useLocaleFormatting } from "@/shared/i18n";
import { cn } from "@/shared/lib/cn";
import { Spinner } from "@/shared/ui/spinner";
import { benchmarkApi } from "../api/benchmarks";
import {
  formatElapsed,
  stateLabel,
  waitingLabel,
} from "../lib/benchmarkLabels";
import { executionIssue } from "../lib/benchmarkRunIssues";
import {
  activityElapsed,
  compactElapsed,
  activeReview,
  type TaskActivity,
} from "../lib/benchmarkTaskTiming";
import type { Attempt, AttemptSummary } from "../types";

/** The attempt fields a status reads; a summary lacks the queue fields. */
export type StatusAttempt = Pick<
  Attempt,
  "id" | "phase" | "outcome" | "finishedAt" | "durationMs"
> & {
  startedAt?: number | null;
  reason?: string | null;
  waitUntil?: number | null;
  evaluations?: Attempt["evaluations"];
  activity?: Attempt["activity"];
  phaseTimes?: Attempt["phaseTimes"];
};

/** Attempt phases between dispatch and a settled answer. */
export const WORKING = new Set([
  "preparing",
  "dispatching",
  "running",
  "collecting",
]);
/** Run states in which attempts still start or finish. */
export const ACTIVE_RUN = new Set(["planned", "running", "pausing"]);
/**
 * The points from which a finished test reads as passed: an objective check
 * scores all or nothing, a judged design anywhere between.
 */
const PASS_POINTS = 500;

/** Whether a score reads as passed, its check rather than its cross. */
export function passed(score: number): boolean {
  return Math.round(score * 1000) >= PASS_POINTS;
}
/** Run states after which no attempt starts. */
export const FINISHED_RUN = new Set(["completed", "cancelled"]);

export type TestStatus =
  | { kind: "queued" }
  | {
      kind: "waiting";
      reason: string;
      stopped: boolean;
      /** When the runner tries the test again, where it knows. */
      until: number | null;
      /** The ongoing judge wait, separate from earlier queues and pauses. */
      judgeWaitSince?: number | null;
    }
  | { kind: "running"; startedAt: number | null }
  | { kind: "judging"; startedAt: number | null; preparing?: boolean }
  /**
   * A test that was working or awaiting its judges when its run paused:
   * nothing moves until the run resumes, so no clock runs.
   */
  | { kind: "paused"; runState: string }
  | {
      kind: "scored";
      /** Mean score of the repetitions, 0 to 1. */
      score: number;
      /** Repetitions that passed, of those scored: the case counts at all. */
      passes: number;
      of: number;
      durationMs: number | null;
    }
  | { kind: "unscored"; outcome: string | null; durationMs: number | null };

/**
 * The outcomes that fail a repetition before its score arrives, as the
 * service scores them; every other settled outcome leaves a gap.
 */
export const FAILING_OUTCOMES = new Set([
  "fail",
  "budget_reached",
  "budget_timeout",
]);

/** One repetition's state, as a dot: grey never started, blue works, green passed, red failed. */
export type DotState = "queued" | "running" | "passed" | "failed" | "stopped";

const DOT_TONE: Record<DotState, string> = {
  queued: "bg-muted-foreground/40",
  stopped: "border border-muted-foreground/60",
  running: "bg-info",
  passed: "bg-success",
  failed: "bg-destructive",
};

/**
 * A test's repetitions as a row of dots, the way a run reads at a glance;
 * the row names the count it stands for.
 */
export function RepetitionDots({
  states,
  className,
  animate = true,
}: {
  states: DotState[];
  className?: string;
  /** A retained unfinished result stays blue while its work is stopped. */
  animate?: boolean;
}) {
  const { t } = useTranslation("benchmarks");
  const passes = states.filter((state) => state === "passed").length;
  const scored = states.filter(
    (state) => state === "passed" || state === "failed",
  ).length;
  return (
    <span
      role="img"
      aria-label={t("grid.repetitions", { passes, scored, of: states.length })}
      className={cn("inline-flex shrink-0 items-center gap-1", className)}
    >
      {states.map((state, index) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: dots are positional, the repetition number is their identity
          key={`${state}-${index}`}
          data-dot={state}
          className={cn(
            "size-2 rounded-full",
            DOT_TONE[state],
            state === "running" && animate && "animate-pulse",
          )}
        />
      ))}
    </span>
  );
}

/** The dots of a scored test: its passes green, the rest red. */
export function scoredDots(passes: number, of: number): DotState[] {
  return Array.from({ length: of }, (_, index) =>
    index < passes ? "passed" : "failed",
  );
}

/**
 * Attempt summaries by id; one listing returns at most 100. With `asOf`, the
 * verdicts that stood at that date.
 */
export async function listByIds(
  ids: readonly string[],
  asOf: number | null = null,
): Promise<AttemptSummary[]> {
  const pages: AttemptSummary[][] = [];
  for (let start = 0; start < ids.length; start += 100) {
    pages.push(
      await benchmarkApi.listAttempts({
        attemptIds: ids.slice(start, start + 100),
        ...(asOf == null ? {} : { asOf }),
        limit: 100,
      }),
    );
  }
  return pages.flat();
}

/** One test's state across its attempts in the run. */
export function testStatus(
  attempts: StatusAttempt[],
  scores: Map<string, number | null>,
  runState: string | null,
): TestStatus | null {
  if (attempts.length === 0) return null;
  const runFinished = runState != null && FINISHED_RUN.has(runState);
  const working =
    attempts.find(
      (a) =>
        WORKING.has(a.phase) &&
        !a.reason?.startsWith("Waiting for local resources"),
    ) ?? attempts.find((a) => WORKING.has(a.phase));
  // A rendering still owed its panel waits for judges only while its run
  // can resume; in a finished run it stays open to Evaluate, awaiting review.
  const judging = runFinished
    ? undefined
    : attempts.find(
        (a) =>
          a.phase === "awaiting_judges" ||
          (a.outcome === "pending_review" && a.phase !== "terminal"),
      );
  // A paused run neither works nor judges: its cells wait for it to
  // resume. A stopping or cancelling run may still land a flight, so its
  // cells keep their clock.
  if ((working || judging) && runState === "paused")
    return { kind: "paused", runState };
  if (
    judging &&
    (!working || working.reason?.startsWith("Waiting for local resources"))
  ) {
    // An earlier queued repetition must not hide an active panel or vote.
    let preparing: TestStatus | null = null;
    for (const attempt of attempts) {
      const review = activeReview(attempt);
      if (!review) continue;
      if (!review.preparing) return { kind: "judging", ...review };
      preparing ??= { kind: "judging", ...review };
    }
    if (preparing) return preparing;
  }
  if (working?.reason?.startsWith("Waiting for local resources"))
    return {
      kind: "waiting",
      reason: working.reason,
      stopped: runState == null || !ACTIVE_RUN.has(runState),
      until: working.waitUntil ?? null,
    };
  if (working) return { kind: "running", startedAt: working.startedAt ?? null };
  if (judging) {
    if (runState === "needs_attention") return { kind: "paused", runState };
    const interval = judging.activity?.spans.at(-1);
    return {
      kind: "waiting",
      reason: judging.reason?.startsWith("Waiting for local resources")
        ? judging.reason
        : "Waiting for judges",
      stopped: runState == null || !ACTIVE_RUN.has(runState),
      until: judging.waitUntil ?? null,
      judgeWaitSince:
        interval?.kind === "waiting" && interval.finishedAt == null
          ? interval.startedAt
          : null,
    };
  }
  // A test the runner put back in the queue with a reason waits on its
  // provider: a usage limit, a sign-in renewal or the operator.
  const returned = attempts.find((a) => a.phase === "pending" && a.reason);
  if (returned?.reason && !runFinished)
    return {
      kind: "waiting",
      reason: returned.reason,
      // A run that stopped for the operator no longer waits on its own.
      stopped: runState == null || !ACTIVE_RUN.has(runState),
      until: returned.waitUntil ?? null,
    };
  if (attempts.some((a) => a.phase === "pending"))
    return runFinished
      ? { kind: "unscored", outcome: "cancelled", durationMs: null }
      : { kind: "queued" };
  // The same clock the running row showed: from its start to its finish.
  const durations = attempts.flatMap((a) =>
    a.startedAt != null && a.finishedAt != null
      ? [a.finishedAt - a.startedAt]
      : a.durationMs == null
        ? []
        : [a.durationMs],
  );
  const durationMs =
    durations.length > 0
      ? durations.reduce((sum, value) => sum + value, 0) / durations.length
      : null;
  // A saved score for another repetition cannot settle an unrendered answer.
  if (
    attempts.some(
      (a) =>
        a.phase === "terminal" &&
        a.outcome === "pending_review" &&
        scores.get(a.id) == null &&
        a.reason?.startsWith("Rendering failed:"),
    )
  )
    return { kind: "unscored", outcome: "render_failed", durationMs };
  // Before a score arrives a settled attempt reads by its outcome, as the
  // service scores it: a pass is 1, a fail or a reached budget 0.
  const values = attempts.flatMap((a) => {
    const score = scores.get(a.id);
    if (score != null) return [score];
    if (a.outcome === "pass") return [1];
    return a.outcome != null && FAILING_OUTCOMES.has(a.outcome) ? [0] : [];
  });
  if (values.length > 0)
    return {
      kind: "scored",
      score: values.reduce((sum, value) => sum + value, 0) / values.length,
      passes: values.filter(passed).length,
      of: values.length,
      durationMs,
    };
  return {
    kind: "unscored",
    outcome: executionIssue(attempts[0]) ?? attempts[0].outcome,
    durationMs,
  };
}

/** Now, ticking every second while `active`, for a running test's clock. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

/**
 * A test's mark: its clock while it runs, its result and time once done.
 * `compact` leaves the time to the block around it.
 */
export function TestStatusMark({
  status,
  now,
  compact = false,
  waitingMs,
  waitingPartial = false,
  activity,
}: {
  status: TestStatus | null;
  now: number;
  compact?: boolean;
  /** Recorded queue time, separate from the card's execution clock. */
  waitingMs?: number | null;
  waitingPartial?: boolean;
  /** Recorded work and queue intervals, as shown on the task card. */
  activity?: TaskActivity;
}) {
  const { t } = useTranslation("benchmarks");
  const { formatDate } = useLocaleFormatting();
  if (!status) return null;
  const elapsed = activity ? activityElapsed(activity, now) : null;
  const executionTime = (fallback: number | null) =>
    activity ? (
      compact ? null : (
        <span
          className="text-xs text-muted-foreground tabular-nums"
          title={t(
            activity.partial ? "grid.partialTimeHint" : "grid.totalHint",
          )}
        >
          {elapsed?.execution == null
            ? "–"
            : `${activity.partial ? "≥ " : ""}${compactElapsed(elapsed.execution)}`}
        </span>
      )
    ) : (
      time(fallback)
    );
  const time = (milliseconds: number | null) =>
    milliseconds == null || compact ? null : (
      <span className="text-xs text-muted-foreground tabular-nums">
        {formatElapsed(t, Math.max(0, milliseconds))}
      </span>
    );
  const since = (startedAt: number | null) =>
    startedAt == null ? null : now - startedAt;
  switch (status.kind) {
    case "queued":
      return (
        <span className="shrink-0 text-xs text-muted-foreground">
          {t("modelRun.queued")}
        </span>
      );
    case "waiting": {
      if (status.judgeWaitSince !== undefined) {
        waitingMs = since(status.judgeWaitSince);
        waitingPartial = false;
      } else if (elapsed) {
        waitingMs = elapsed.waiting;
        waitingPartial = activity?.partial ?? false;
      }
      // A time already behind is one the runner is about to act on.
      const until =
        !status.stopped && status.until != null && status.until > now
          ? status.until
          : null;
      const label = waitingLabel(status.reason, status.stopped, until != null);
      const accountRetry =
        label === "modelRun.waitingChatUntil" ||
        label === "modelRun.waitingTestsUntil" ||
        label === "modelRun.waitingUpdateUntil";
      return (
        <span className="flex shrink-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-chart-1">
          <span title={status.reason}>
            {t(label, {
              time:
                until == null
                  ? undefined
                  : formatDate(until, {
                      timeStyle: accountRetry ? "medium" : "short",
                    }),
            })}
          </span>
          <span
            className="inline-flex items-center gap-1 whitespace-nowrap tabular-nums"
            title={
              waitingMs === null
                ? t("grid.waitUnknownHint")
                : t(
                    status.judgeWaitSince != null
                      ? "grid.judgeWaitHint"
                      : "grid.waitTimeHint",
                  )
            }
          >
            <IconHourglass aria-hidden className="size-4" />
            {waitingMs === undefined
              ? null
              : waitingMs === null
                ? "–"
                : `${waitingPartial ? "≥ " : ""}${compactElapsed(waitingMs)}`}
          </span>
        </span>
      );
    }
    case "running":
      return (
        <span className="flex shrink-0 items-center gap-2">
          {executionTime(since(status.startedAt))}
          <Spinner
            aria-label={t("modelRun.running")}
            className="size-4 text-chart-1"
          />
        </span>
      );
    case "judging":
      return (
        <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
          {t(
            status.preparing ? "modelRun.preparingReview" : "modelRun.judging",
          )}
          {time(since(status.startedAt))}
          <Spinner decorative className="size-4" />
        </span>
      );
    case "paused":
      return (
        <span className="shrink-0 text-xs text-muted-foreground">
          {stateLabel(t, status.runState)}
        </span>
      );
    case "scored":
      // Every result reads the same: one dot per repetition, green where it
      // passed, red where it did not. A graded case passes a repetition
      // from half the points; the boards count its mean, the evidence
      // shows it.
      return (
        <span className="flex shrink-0 items-center gap-2">
          {executionTime(status.durationMs)}
          <RepetitionDots states={scoredDots(status.passes, status.of)} />
        </span>
      );
    case "unscored":
      return (
        <span
          className={cn(
            "flex shrink-0 items-center gap-2 text-xs text-muted-foreground",
            compact && "truncate",
          )}
        >
          {executionTime(status.durationMs)}
          {stateLabel(t, status.outcome)}
        </span>
      );
  }
}
