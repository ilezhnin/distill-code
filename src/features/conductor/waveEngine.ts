/**
 * The wave engine's decision logic, as pure functions.
 *
 * Everything that decides *what should happen* to a wave lives here: whether a
 * parsed plan may run at all (`admitWavePlan`), and — given the wave's persisted
 * state plus the current graph nodes and reports — which steps must be spawned
 * right now and what the wave's next state is (`advanceWave`).
 *
 * Nothing in this module touches a store, spawns a session, or renders a
 * notice. `waveRunner.ts` is the thin effectful shell around it.
 */

import type { ModelPreferenceClassId } from "@/features/agents/lib/modelRanking";

import { DEFAULT_WAVE_PARALLEL } from "./flockWave";
import type {
  FlockWaveParse,
  WaveInvalid,
  WaveInvalidReason,
  WavePlan,
  WaveStep,
  WaveStepAccess,
  WaveStepBudget,
} from "./flockWave";
import { roleStage, workerRoleIdsForStage } from "./roleLayers";
import { isSynthesizedStepReport } from "./orchestratorReport";
import type { RunStatus, SessionNode, StructuredReport } from "./types";
import type { CompletedWaveStepReport } from "./wavePrompts";
import type { WaveClosure } from "./waveVerdict";

/**
 * Every lifecycle a single step inside a persisted wave can be in.
 *
 * This array is the single source of truth: the type is derived from it, and
 * `waveStore.ts`'s persistence guard reads it rather than hand-writing a second
 * copy of the same list. A hand-written second copy is exactly how a `"failed"`
 * step came to be unreadable on reload, which deleted the whole wave.
 */
export const WAVE_STEP_PHASES = [
  /** Not started. Waiting on its `access` precondition, or just created. */
  "pending",
  /** A spawn was started for this step; the child node is not visible yet. */
  "spawning",
  /** A graph node exists for this step; the graph owns its status from here. */
  "spawned",
  /**
   * The spawn itself threw and no child exists. Terminal: there is no
   * auto-retry (Q2), and later steps must not wait on it forever.
   */
  "failed",
] as const;

/** Lifecycle of a single step inside a persisted wave. */
export type WaveStepPhase = (typeof WAVE_STEP_PHASES)[number];

export interface WaveStepState {
  stepIndex: number;
  role: string;
  subtask: string;
  access: WaveStepAccess;
  /** The plan's human-readable step name, when it gave one. */
  label?: string;
  /** The plan's explicit model for this step (4a), when it named one. */
  model?: string;
  /**
   * The plan's spending ceiling for this step (P49), when it set one. Read at
   * spawn, not at admission — a spawn is rebuilt from this record, so a field
   * missing here is a ceiling that never applies.
   */
  budget?: WaveStepBudget;
  /** The plan's complexity class for this step (P36), when it named one. */
  modelClass?: ModelPreferenceClassId;
  /** The plan's reasoning effort for this step, when it named one. */
  effort?: string;
  /** The plan's fast-mode choice for this step, when it made one. */
  fast?: boolean;
  phase: WaveStepPhase;
  /** Child session id, once the spawn produced one. */
  sessionId?: string;
  /** Child run id, once the spawn produced one. */
  runId?: string;
  /**
   * Why the spawn of a `failed` step was refused, as the app stated it then.
   * Persisted so the digest and a restarted app still say why, after the
   * transient notice is gone.
   */
  failureReason?: string;
  /**
   * True once this completed-but-reportless step was allowed to go terminal
   * on the synthesized "result unknown" stub after the runner's grace expired
   * (risk №4's escape hatch, made visible — 5b). Persisted so the operator is
   * told exactly once, restarts included.
   */
  reportDegraded?: boolean;
  /**
   * True once the shell was handed this step's `blocked` report to announce
   * — to the operator, and to the conductor while other steps still run.
   * Persisted like `reportDegraded`, so a restart never says it twice.
   */
  blockedAnnounced?: boolean;
  /**
   * True once the verification gate (P62) has judged this step's report —
   * pass or fail. Exactly-once discipline like `reportDegraded`: persisted,
   * so a restart neither re-judges nor re-announces.
   */
  reportVerified?: boolean;
  /**
   * True when the gate refused the report: its claims are quarantined — a
   * substitute stub reaches dependents and the digest in its place, and the
   * operator is told once.
   */
  verificationFailed?: boolean;
  /** The gate's stated reason, carried into the substitute stub. */
  verificationDetail?: string;
  /**
   * The executor-selection request key this step's dispatch was recorded
   * under, when it is not the default `wave:<id>:step:<n>`. A dispatch that
   * was closed before any session started leaves a terminal record under the
   * default key, and the host never re-decides a key it has answered — so the
   * next honest attempt runs under a numbered key, and this is how the
   * outcome sync finds the right record afterwards.
   */
  executorKey?: string;
  /**
   * A fact about how this step was dispatched that the conductor must read
   * beside the step's report: it ran on a model the ranking fell back to
   * because the recorded choice vanished from the inventory, say. The digest
   * prints it as the app's line, not the worker's.
   */
  dispatchNote?: string;
  /**
   * How many times this step was resumed in a fresh session after the app
   * restarted under it. Bounded by {@link MAX_WAVE_STEP_RESUMES}: a worker
   * that takes the app down every time it runs is not resumed forever.
   */
  resumeCount?: number;
  /** The session whose interrupted run the current executor continues. */
  resumedFromSessionId?: string;
}

/**
 * How many times one step may be resumed after an app restart before the
 * wave is parked as interrupted instead. Each resume is a new session with
 * the previous one's last words attached; three in a row means the step
 * itself is what keeps bringing the app down.
 */
export const MAX_WAVE_STEP_RESUMES = 3;

/**
 * Where a wave sits in the closed loop (D4).
 *
 * `running` is the only phase that spawns anything. Everything after it is the
 * digest/verdict cycle: the wave's reports are collected, delivered to the
 * conductor as a real user message, and the conductor's next settled answer is
 * read as a verdict.
 *
 * `accepted` and `needsOperator` are terminal. `revising` is not a phase of the
 * *old* wave — a revision is a new wave — so it never appears here; the old
 * wave lands on `accepted` semantics only through its own verdict, and a
 * revised wave closes as `revised`.
 *
 * Like {@link WAVE_STEP_PHASES}, the array is the source of truth the
 * persistence guard reads, so a phase added here cannot go missing there.
 */
export const WAVE_PHASES = [
  /**
   * Admitted, but waiting for a slot: its conductor already runs as many
   * live waves as the app allows at once. Not live — it owes nobody a digest
   * yet — and promoted to `running`, oldest first, when a live wave closes.
   */
  "queued",
  /** Steps are still being scheduled, spawned or executed. */
  "running",
  /** Every step is terminal; the digest has not been built yet. */
  "digestPending",
  /** The digest is being delivered to the conductor. */
  "dispatchingDigest",
  /** The digest landed; the conductor's next settled answer is the verdict. */
  "awaitingVerdict",
  /** The conductor accepted the result. Terminal. */
  "accepted",
  /** The conductor asked for another wave, which now exists. Terminal here. */
  "revised",
  /** The loop stopped and the operator has to look at it. Terminal. */
  "needsOperator",
] as const;

export type WavePhase = (typeof WAVE_PHASES)[number];

/**
 * Why the conductor's last answer to this wave's digest was not a verdict.
 *
 * Persisted on the wave so the operator's manual retry (Q5) can re-ask in
 * terms the model can act on — "you sent no fence" and "your fence did not
 * parse" are different mistakes and need different corrections.
 */
export interface WaveVerdictIssue {
  /**
   * `missing` — no verdict fence at all. `invalid` — a fence that failed.
   * `accept-refused` — a readable `accept` the app could not honour (no
   * verification evidence, or named files missing); the detail says which.
   */
  reason: "missing" | "invalid" | "accept-refused";
  /** The parser's explanation, when there was one. */
  detail?: string;
}

export interface WaveState {
  waveId: string;
  /** Conductor session that authored the plan; the children's parent. */
  conductorSessionId: string;
  /** Assistant message that carried the `distill-wave` fence. */
  planMessageId: string;
  createdAt: number;
  steps: WaveStepState[];
  /**
   * How many of the wave's executors run at once; the default when absent.
   * A wave of sixty shards started all at once is sixty turns on one
   * provider in the same minute (11-14: a third of a weekly limit in an
   * hour), so the rest wait their turn.
   */
  maxParallel?: number;
  /** Position in the closed loop. Waves persisted before 3a resume `running`. */
  phase: WavePhase;
  /**
   * Identity of the *root operator request* this wave serves. The first wave
   * of a request uses its own `planMessageId`; every revision wave inherits it
   * unchanged. This is what makes the revision cap "per root request" (D4)
   * rather than "per wave".
   */
  rootRequestId: string;
  /**
   * How many revision waves the root request has already spent. `0` on the
   * first wave; a revision spawned from this wave carries `revisionCount + 1`.
   */
  revisionCount: number;
  /**
   * Which digest delivery attempt this wave is on. Bumped only by the operator
   * pressing the manual retry (Q5); it is part of the digest's marker, so the
   * verdict scan always anchors on the newest digest.
   */
  digestAttempt: number;
  /**
   * Reports of the previous wave of this root request, handed to this wave's
   * `access: "all"` steps ahead of its own earlier steps (handoff §6/Q4).
   * Empty on a first wave.
   */
  carriedReports?: CompletedWaveStepReport[];
  /** All earlier revisions had durable evidence, including reports no longer carried. */
  scratchHistoryClear?: true;
  /**
   * Native task bindings of the earlier waves of this root request whose
   * owned steps completed, in step order. An owned revision continues this
   * lineage, its sealed artifacts and its root budget instead of opening a
   * new root. Empty or absent for a first wave and for unowned waves.
   */
  carriedBindingIds?: string[];
  /**
   * Why a wave parked on `needsOperator` was closed. The closure notice in
   * the conductor chat is not persisted; this lets a restarted app say it
   * again instead of showing a parked wave with no reason.
   */
  closure?: WaveClosure;
  /**
   * What went wrong with the last answer to this wave's digest. Set only while
   * the wave is parked on `needsOperator` for an unreadable verdict; the next
   * digest quotes it so the retry is not the same question twice.
   */
  verdictIssue?: WaveVerdictIssue;
  /**
   * App-measured count of files with uncommitted changes in the conductor's
   * working folder when this wave was admitted (E3a, `waveGitProbe.ts`).
   * Absent while the probe is in flight, when it failed, or when the folder
   * is not a git repository.
   */
  gitDirtyAtAdmission?: number;
  /** The same count, taken when the wave finished and before its digest. */
  gitDirtyAtDigest?: number;
  /** Revision 1 accounts for the full report list, including incomplete checks. */
  artifactProbeRevision?: 1;
  checkedArtifacts?: number;
  artifactCounts?: { missing: number; unknown: number; excluded: number };
  presentArtifacts?: readonly string[];
  missingArtifacts?: readonly string[];
  unknownArtifacts?: readonly string[];
  excludedArtifacts?: readonly string[];
  /**
   * Set when the paths were checked against the sealed native repository
   * artifact of an owned wave instead of the conductor's working folder.
   */
  artifactSource?: "native";
  /**
   * Files the owned wave's sealed cumulative artifact changes relative to its
   * published snapshot. App-measured; it replaces the working-folder git count,
   * which owned repository copies never touch.
   */
  nativeChangedFiles?: number;
  /**
   * True once the artifact check has settled, with or without a number. The
   * digest pass waits on this the way it waits on the git probe.
   */
  artifactsProbed?: boolean;
  /**
   * True once the digest-time probe has settled — with or without a number.
   * The digest pass waits on this so the one non-model-authored fact makes it
   * into the digest; a failed probe still sets it, so evidence can be missing
   * but can never block the loop.
   */
  gitDigestProbed?: boolean;
  /**
   * Wall clock of the last advance that saw real movement on this wave —
   * a state change, a spawn scheduled, a completion, a block (P61). Absent
   * until the detector first samples; `createdAt` stands in for it then.
   */
  lastProgressAt?: number;
  /**
   * Consecutive stall samples since movement (P61). A sample is taken at
   * most once per {@link WAVE_STALL_SAMPLE_MS}-sized window of no progress;
   * any movement resets it to 0. At the threshold the shell cuts the wave
   * short into the existing digest/verdict cycle rather than letting it sit
   * forever — step repetition and silent wedging are the most common
   * measured multi-agent failure, and nothing else watches a running wave.
   */
  stallCount?: number;
  /**
   * True when the stall detector ended this wave: its digest was collected
   * early, still-running steps were stopped and stubbed, and the digest says
   * so — the conductor judges a stalled wave knowingly, not blind.
   */
  stalled?: boolean;
}

/**
 * Why a plan was refused. Every `WaveInvalidReason` from the parser, plus the
 * reasons the engine itself adds on top of a syntactically valid plan.
 */
export type WaveRejectionReason =
  | WaveInvalidReason
  /**
   * A step's explicit `model` (4a) does not resolve to something this build
   * can run right now — nothing installed matches it, or its usage window is
   * already spent. D5: the whole plan is refused before any spawn, because
   * quietly running the step on another model is the one substitution this
   * system never makes.
   */
  | "step-model-unavailable"
  /**
   * A step asks for a reasoning effort its model does not offer, or for fast
   * mode on a model without one. The same discipline as an unserved model:
   * the plan is refused whole, naming what the model does offer, rather than
   * the step quietly running at another setting.
   */
  | "step-run-settings-unavailable"
  /**
   * The plan builds something inspectable but never inspects it (E1). The
   * protocol prompt has asked for a closing verification step since `81b29ef`;
   * this is the floor under that instruction, so "the conductor forgot" is a
   * refused plan the operator can see rather than an accept nobody checked.
   */
  | "verification-step-missing"
  /**
   * The plan has a verification step, but something that is not a release
   * step runs after it, so the wave's last word is not the check.
   *
   * Split from `verification-step-missing` because the two are different
   * edits. A live plan — build, build, acceptor, pr-submitter — was refused
   * with "its last step does not check it" while its acceptor sat right
   * there, and the replan request repeated that to the conductor: told to add
   * the step it had already written, the model can only guess. One code per
   * defect is what makes the sentence true.
   */
  | "verification-step-misplaced"
  /**
   * The operator holds the conductor's new work: the plan is sound and is
   * not run. Refused rather than queued, because a hold has no end the
   * app knows, and a plan started hours later on stale premises is the
   * work the operator was holding back.
   */
  | "new-work-on-hold"
  /**
   * The plan closes with a verification step whose `access` is `[]`: it never
   * receives the earlier steps' reports, so it cannot know what it is
   * verifying. A verifier in name only.
   */
  | "verification-step-blind";

export type WaveAdmission =
  | {
      kind: "accepted";
      steps: readonly WaveStep[];
      /** How many executors run at once, when the plan says. */
      parallel?: number;
    }
  | {
      kind: "rejected";
      reason: WaveRejectionReason;
      /** Operator-readable explanation from the parser or the engine. */
      detail: string;
      /** Zero-based offending step, when the reason is per-step. */
      stepIndex?: number;
    };

/** What a plan or a revision is told when its conductor's new work is held. */
export const NEW_WORK_ON_HOLD_DETAIL =
  "The operator is holding new work in this chat: what is already running finishes, and nothing new is started. Do not plan again or start sessions until the operator lifts the hold.";

/** Statuses a run can no longer leave on its own. */
export function isTerminalRunStatus(status: RunStatus): boolean {
  return (
    status === "completed" ||
    status === "failed" ||
    status === "cancelled" ||
    status === "stopped"
  );
}

/** Report status for a terminal run. `stopped` reports as `failed`. */
export function reportStatusForTerminalRun(
  status: RunStatus,
): StructuredReport["status"] {
  if (status === "completed") return "completed";
  if (status === "cancelled") return "cancelled";
  return "failed";
}

/**
 * Summary used when a terminal step never produced a report.
 *
 * This is prompt text handed to a later worker, not operator chrome, so it is
 * a plain constant like everything else in `wavePrompts.ts`.
 */
export const MISSING_STEP_REPORT_SUMMARY =
  "This step finished without a report. Treat its result as unknown.";

/** Summary used for a step whose worker could never be started at all. */
export const UNSTARTED_STEP_REPORT_SUMMARY =
  "This step could not be started, so it produced no result.";

/**
 * Summary for a step the wave never got to: an earlier step reported it
 * blocked, or the wave stalled, before this one was started. Not "finished
 * without a report" — nothing ran, and the digest must not suggest it did.
 */
export const NOT_STARTED_STEP_REPORT_SUMMARY =
  "This step was never started, so it did none of its work: the wave ended before its turn came.";

/**
 * The never-started summary, naming the steps that reported being blocked:
 * a wave starts nothing after one, and the conductor has to read why its
 * later steps did no work in the digest itself (11-14: it read only that
 * "the wave ended before its turn came").
 */
function notStartedStepSummary(
  blocked: readonly { stepIndex: number; reason?: string }[],
): string {
  if (blocked.length === 0) return NOT_STARTED_STEP_REPORT_SUMMARY;
  const named = blocked
    .map(
      (step) =>
        `step ${step.stepIndex + 1}${step.reason ? ` (${step.reason})` : ""}`,
    )
    .join(", ");
  return `This step was never started, so it did none of its work: ${named} reported being blocked, and the wave started nothing after that.`;
}

/**
 * A report the verification gate refused, as the digest carries it: the
 * gate's finding, then what the executor wrote. The gate refuses the claim
 * of success; a digest still delivers every report's text as its executor
 * wrote it (LAWS/WAVES.md), and a step that did its work and named no
 * files used to reach its conductor as a bare failure.
 */
export function quarantinedReportAsWritten(
  runId: string,
  detail: string | undefined,
  written: StructuredReport,
): StructuredReport {
  return {
    ...written,
    runId,
    status: "failed",
    summary: `The step reported success, but its report failed verification${
      detail ? `: ${detail}` : ""
    }. What it wrote follows, unverified.\n\n${written.summary}`,
    needsOperator: true,
  };
}

/** The unstarted summary, with the refusal the app recorded when it has one. */
function unstartedStepSummary(step: Pick<WaveStepState, "failureReason">) {
  return step.failureReason
    ? `${UNSTARTED_STEP_REPORT_SUMMARY} The app refused it: ${step.failureReason}`
    : UNSTARTED_STEP_REPORT_SUMMARY;
}

/**
 * Summary for a step whose executor ended without completing.
 *
 * Different in kind from {@link MISSING_STEP_REPORT_SUMMARY}, and the
 * difference is the point. "Finished without a report" says the work ran to
 * the end and only the report went missing. A step whose child failed, was
 * stopped, or died with the app may have done nothing at all, and calling
 * that `completed` hands the conductor a success it can accept.
 *
 * Two ways this hides. The mixed restart (C3): some steps reported, some were
 * still in flight, and the reports that did arrive make the wave look whole.
 * And the one caught live on 2026-08-28: four executors died on their very
 * first send with `Failed to set ACP model option`, produced no report, and
 * every one of them read "completed" in the digest.
 */
export const INTERRUPTED_STEP_REPORT_SUMMARY =
  "This step's executor ended without completing — it was stopped, it failed, or the app went down under it — so it never reported and may not have done any of its work. Treat it as not done.";

/**
 * Stand-in report for a terminal step the graph has no report for.
 *
 * A wave must never wait forever on a report that is not coming: a step that is
 * terminal is handed on with a synthesized report that says exactly that, and
 * `needsOperator` set so the gap is visible downstream.
 */
/**
 * The quarantine stub (P62): what dependents and the digest receive in place
 * of a report the verification gate refused. Status `failed` on purpose —
 * the child finished, but a claim of success that failed verification must
 * not read as success anywhere downstream — and the gate's reason is the
 * summary, so the conductor knows what was refused and why without ever
 * seeing the refused claims.
 */
export function synthesizeFailedVerificationReport(
  runId: string,
  detail?: string,
): StructuredReport {
  return {
    runId,
    status: "failed",
    summary: `The step's report failed verification and was quarantined${
      detail ? `: ${detail}` : ""
    }. Its claims were not passed on.`,
    decisions: [],
    artifacts: [],
    risks: [],
    needsOperator: true,
    nextSuggestedTask: null,
  };
}

export function synthesizeMissingStepReport(
  runId: string,
  status: RunStatus,
  summary: string = MISSING_STEP_REPORT_SUMMARY,
): StructuredReport {
  return {
    runId,
    status: reportStatusForTerminalRun(status),
    summary,
    decisions: [],
    artifacts: [],
    risks: [],
    needsOperator: true,
    nextSuggestedTask: null,
  };
}

/**
 * Role stages that make a wave *checkable*.
 *
 * `prod` is the stage of the roles that build the thing — integrator, brigade,
 * unity-worker, unity-asset-integrator, artist, audio, writer. When one of them
 * is in the plan there is an artifact to look at afterwards, and looking at it
 * is the only external signal this loop ever gets.
 *
 * Deliberately narrow. `pre` work (research, design, scouting) and `post` work
 * (marketing, playtesting) have nothing to inspect, and `release` roles
 * (pr-submitter, localizer, devops) act on an artifact someone else already
 * built and verified — widening the trigger to them would refuse plans that are
 * genuinely uncheckable, and a false refusal costs the operator a replan on
 * work that never needed a verifier.
 */
export const VERIFICATION_TRIGGER_STAGES: readonly string[] = ["prod"];

/** Stage a wave's closing verification step must carry. */
export const VERIFICATION_STAGE = "verify";

/**
 * Stages allowed to run *after* the verification step.
 *
 * Build, check, then commit is the ordinary shape of real work, and the
 * catalog offers `pr-submitter`, `localizer` and `devops` for the last part.
 * They act on an artifact that has already been verified — that is exactly
 * why they are exempt from triggering the lint themselves — so they trail the
 * verifier instead of displacing it.
 *
 * Without this, the rule "the verifier is the literal last step" made every
 * plan that also commits unrunnable: the operator's own «fix it, then commit»
 * could not be expressed as one wave, and the refusal blamed a missing
 * verification step that was in fact present. The rule the engine means is
 * that the last step which *inspects the work* is the verifier, not that
 * nothing at all may follow it.
 */
export const POST_VERIFICATION_STAGES: readonly string[] = ["release"];

interface WaveStepShape {
  role: string;
  access: WaveStepAccess;
}

/**
 * True when a plan produces something that can be checked by looking at it,
 * and is therefore required to end by looking at it.
 *
 * A one-step wave is exempt: the single worker is the work, there is no
 * handoff to lose, and demanding a second session to check one step doubles
 * the cost of the cheapest useful wave.
 */
export function waveRequiresVerification(
  steps: readonly WaveStepShape[],
): boolean {
  if (steps.length < 2) return false;
  return steps.some((step) =>
    VERIFICATION_TRIGGER_STAGES.includes(roleStage(step.role) ?? ""),
  );
}

/** True when this step may run after the verification step. */
function isPostVerificationStep(step: WaveStepShape): boolean {
  return POST_VERIFICATION_STAGES.includes(roleStage(step.role) ?? "");
}

/**
 * Index of the step that closes the wave's *work* — the last one that is not
 * a trailing release step, and therefore the position the verifier has to
 * occupy. `-1` when the plan is nothing but release steps.
 */
function closingWorkStepIndex(steps: readonly WaveStepShape[]): number {
  for (let index = steps.length - 1; index >= 0; index -= 1) {
    const step = steps[index];
    if (step && isPostVerificationStep(step)) continue;
    return index;
  }
  return -1;
}

/**
 * The plan's closing verification step, or `null` when it does not have one.
 *
 * Both halves are load-bearing: a `verify`-stage role because that is what the
 * catalog says inspects work, and `access: "all"` because a verifier that
 * cannot see the earlier steps' reports cannot know what it is verifying.
 *
 * "Closing" means the last step that inspects, not the last step in the
 * array: a release tail (see {@link POST_VERIFICATION_STAGES}) is allowed to
 * follow it.
 */
export function waveVerificationStep<Step extends WaveStepShape>(
  steps: readonly Step[],
): Step | null {
  const closing = steps[closingWorkStepIndex(steps)];
  if (!closing) return null;
  if (roleStage(closing.role) !== VERIFICATION_STAGE) return null;
  if (closing.access !== "all") return null;
  return closing;
}

/**
 * Which verification defect a plan has, or `null` when it has none.
 *
 * Three codes rather than one because they are three different edits — add a
 * verifier, move the one you have, let it see the reports — and the refusal
 * is read twice: once by the operator in the card, once by the conductor if
 * the operator presses "ask for a new plan". A message that names the wrong
 * defect sends the model to fix something that was never broken.
 */
function verificationDefect(steps: readonly WaveStepShape[]): {
  reason: WaveRejectionReason;
  detail: string;
  stepIndex: number;
} | null {
  if (!waveRequiresVerification(steps)) return null;
  if (waveVerificationStep(steps)) return null;

  const closingIndex = closingWorkStepIndex(steps);
  const closing = steps[closingIndex];
  const releaseRoles = workerRoleIdsForStage("release").join(", ");

  if (closing && roleStage(closing.role) === VERIFICATION_STAGE) {
    return {
      reason: "verification-step-blind",
      detail: `Step ${closingIndex + 1} is the verification step, but its "access" is [] — it never receives the earlier steps' reports, so it cannot know what it is verifying. Re-send the plan with "access":"all" on that step.`,
      stepIndex: closingIndex,
    };
  }

  const verifierIndex = steps.findIndex(
    (step) => roleStage(step.role) === VERIFICATION_STAGE,
  );
  if (verifierIndex >= 0 && closing) {
    return {
      reason: "verification-step-misplaced",
      detail: `Step ${verifierIndex + 1} verifies the work, but step ${closingIndex + 1} ("${closing.role}") runs after it, so the wave does not end on the check. Move the verification step to the end. Only a commit or release step (${releaseRoles}) may follow it — everything it verifies has to come before it.`,
      stepIndex: closingIndex,
    };
  }

  return {
    reason: "verification-step-missing",
    detail: `This wave builds something that can be inspected, so it must close its work by inspecting it: role "acceptor" (or "adversary") with "access":"all", and a subtask that checks the artifact itself rather than re-reading the other steps' reports. Only a commit or release step (${releaseRoles}) may follow that step. Re-send the plan with it, or — if there is genuinely nothing to inspect — without the step that builds one.`,
    stepIndex: Math.max(closingIndex, 0),
  };
}

function rejected(
  reason: WaveRejectionReason,
  detail: string,
  stepIndex?: number,
): WaveAdmission {
  return stepIndex === undefined
    ? { kind: "rejected", reason, detail }
    : { kind: "rejected", reason, detail, stepIndex };
}

/** Verdict of the live check behind a step's explicit `model` (4a). */
export type WaveStepModelCheck =
  | { ok: true }
  /** `detail` is operator-readable and rendered into the refusal card. */
  | { ok: false; detail: string };

export interface WaveAdmissionOptions {
  /**
   * Live check of a step's explicit `model` against the installed inventory
   * and its usage window (`checkExplicitWaveStepModel` in production). Kept as
   * an injected seam so this module stays pure. When absent, admission does
   * not judge models at all and the spawn-time resolution is the enforcement:
   * a model that cannot be resolved then fails its step honestly (Q2), so no
   * caller path — with or without the checker — ever inherits silently.
   */
  checkStepModel?: (model: string) => WaveStepModelCheck;
  /**
   * Live check of a step's `effort` and `fast` against the model the step
   * will run on (`checkWaveStepRunSettings` in production). Called for every
   * step, after its model passed: the model may be the plan's, the ranking's
   * or the conductor's, and only the caller can tell which.
   */
  checkStepRunSettings?: (step: WaveStep) => WaveStepModelCheck;
}

/**
 * Decides whether a parsed conductor message may become a running wave.
 *
 * A `{ kind: "none" }` parse is not a plan at all and must never reach here —
 * callers filter it out; passing it is treated as "nothing to admit" by
 * returning a rejection the caller can ignore, never by throwing.
 *
 * D5 for explicit step models is enforced here, before the caller has spawned
 * anything: a plan naming a model the checker cannot honour is refused whole,
 * so the conductor can replan while nothing is half-started.
 */
export function admitWavePlan(
  parse: WavePlan | WaveInvalid | FlockWaveParse,
  options?: WaveAdmissionOptions,
): WaveAdmission {
  if (parse.kind === "invalid") {
    return rejected(parse.reason, parse.detail, parse.stepIndex);
  }
  if (parse.kind !== "plan") {
    return rejected(
      "steps-empty",
      "There is no wave plan in this message to run.",
    );
  }

  for (const [stepIndex, step] of parse.steps.entries()) {
    if (options?.checkStepModel && step.model) {
      const check = options.checkStepModel(step.model);
      if (!check.ok) {
        // The checker's detail carries what the localized reason cannot know —
        // which model, and why it is unavailable.
        return rejected("step-model-unavailable", check.detail, stepIndex);
      }
    }
    if (options?.checkStepRunSettings) {
      const check = options.checkStepRunSettings(step);
      if (!check.ok) {
        return rejected(
          "step-run-settings-unavailable",
          check.detail,
          stepIndex,
        );
      }
    }
  }

  const defect = verificationDefect(parse.steps);
  if (defect) {
    return rejected(defect.reason, defect.detail, defect.stepIndex);
  }

  return {
    kind: "accepted",
    steps: parse.steps,
    ...("parallel" in parse && parse.parallel
      ? { parallel: parse.parallel }
      : {}),
  };
}

/**
 * Builds the initial persisted state for an admitted plan.
 *
 * A first wave omits `rootRequestId`/`revisionCount`/`carriedReports` and gets
 * the defaults; a revision wave passes the previous wave's root identity, its
 * revision count plus one, and the reports the revision must see.
 */
export function createWaveState(args: {
  waveId: string;
  conductorSessionId: string;
  planMessageId: string;
  steps: readonly WaveStep[];
  createdAt: number;
  rootRequestId?: string;
  revisionCount?: number;
  carriedReports?: readonly CompletedWaveStepReport[];
  carriedBindingIds?: readonly string[];
  maxParallel?: number;
}): WaveState {
  return {
    waveId: args.waveId,
    ...(args.maxParallel ? { maxParallel: args.maxParallel } : {}),
    conductorSessionId: args.conductorSessionId,
    planMessageId: args.planMessageId,
    createdAt: args.createdAt,
    phase: "running",
    rootRequestId: args.rootRequestId ?? args.planMessageId,
    revisionCount: args.revisionCount ?? 0,
    digestAttempt: 0,
    ...(args.carriedReports?.length
      ? { carriedReports: [...args.carriedReports] }
      : {}),
    ...(args.carriedBindingIds?.length
      ? { carriedBindingIds: [...args.carriedBindingIds] }
      : {}),
    steps: args.steps.map((step, stepIndex) => ({
      stepIndex,
      role: step.role,
      subtask: step.subtask,
      access: step.access,
      ...optionalPlanFields(step),
      phase: "pending" as const,
    })),
  };
}

/**
 * The optional fields a plan may set on a step, exactly as given.
 *
 * Every place that rebuilds a step — admission, a phase patch, the restart
 * resume, the spawn request — copies these through this one function. A
 * hand-written copy per site is how `budget` and `class` were parsed,
 * validated and then dropped on the floor before the spawn ever saw them
 * (P49/P36), so the list lives in one place.
 */
function optionalPlanFields(
  step: Pick<OptionalPlanFields, keyof OptionalPlanFields>,
): OptionalPlanFields {
  return {
    ...(step.label ? { label: step.label } : {}),
    ...(step.model ? { model: step.model } : {}),
    ...(step.budget ? { budget: step.budget } : {}),
    ...(step.modelClass ? { modelClass: step.modelClass } : {}),
    ...(step.effort ? { effort: step.effort } : {}),
    // `false` is a choice, not an absence: a step that turned fast mode off
    // must not come back from a restart asking for the ranking's fast mode.
    ...(step.fast !== undefined ? { fast: step.fast } : {}),
  };
}

type OptionalPlanFields = Pick<
  WaveStep,
  "label" | "model" | "budget" | "modelClass" | "effort" | "fast"
>;

/** Returns a wave with a new lifecycle phase, or the same object if unchanged. */
export function withWavePhase(wave: WaveState, phase: WavePhase): WaveState {
  if (wave.phase === phase) return wave;
  // Re-asking a digest must give previously unavailable evidence a fresh check.
  if (phase === "digestPending" && wave.artifactsProbed) {
    return { ...wave, phase, artifactsProbed: false };
  }
  return { ...wave, phase };
}

/**
 * Returns a wave carrying the Q5 retry note, or with it removed.
 *
 * Removal matters as much as the note: a wave whose verdict was finally read
 * must not keep quoting an older failure at the conductor on a later retry.
 */
export function withVerdictIssue(
  wave: WaveState,
  issue: WaveVerdictIssue | undefined,
): WaveState {
  if (issue) {
    if (
      wave.verdictIssue?.reason === issue.reason &&
      wave.verdictIssue?.detail === issue.detail
    ) {
      return wave;
    }
    return { ...wave, verdictIssue: issue };
  }
  if (!wave.verdictIssue) return wave;
  const { verdictIssue: _cleared, ...rest } = wave;
  return rest;
}

/**
 * True when at least one step of the wave produced a real report.
 *
 * The wave engine treats any terminal step as "over", which is right while the
 * app runs: a step that stopped is not coming back. Across a restart it is
 * only half the story — the startup reconcile demotes every child whose
 * runtime died with the process, so a wave interrupted mid-flight looks
 * exactly like a wave that finished, except that not one step ever reported.
 * That difference is the whole signal, and it is this predicate.
 */
export function hasAttestedWaveStepReport(
  wave: WaveState,
  reportOf: (runId: string | null | undefined) => StructuredReport | undefined,
): boolean {
  return wave.steps.some((step) => {
    const report = step.runId ? reportOf(step.runId) : undefined;
    // The graph sync writes "The agent was cancelled." for a run that ended
    // without a word of its own. That is the app's line for the digest, not
    // the step reporting — counting it is how a wave of killed workers was
    // digested and judged as if it had finished.
    return report !== undefined && !isSynthesizedStepReport(report);
  });
}

/**
 * True for a running wave that lost an executor before anyone reported.
 *
 * A child at `stopped` or `cancelled` with no report of its own was killed —
 * by a process that died with it, a window that was closed, or an operator's
 * hand — and nothing it did is known. While no step has reported, letting the
 * wave continue would hand the next step a "result unknown" stub as its only
 * input and, at the end, a digest of nothing to the conductor. This is the
 * C3 answer the digest pass gives, asked before the dependents are spawned.
 *
 * Only once every spawned child has stopped: a sibling still working may yet
 * report, and the wave is as much its as the dead step's.
 */
export function waveInterruptedBeforeReport(
  wave: WaveState,
  statusOf: (stepIndex: number) => RunStatus | undefined,
  reportOf: (runId: string | null | undefined) => StructuredReport | undefined,
): boolean {
  if (wave.phase !== "running") return false;
  if (hasAttestedWaveStepReport(wave, reportOf)) return false;
  let killed = false;
  for (const step of wave.steps) {
    if (step.phase !== "spawned") continue;
    const status = statusOf(step.stepIndex);
    if (status === undefined || !isTerminalRunStatus(status)) return false;
    if (status === "stopped" || status === "cancelled") killed = true;
  }
  return killed;
}

/**
 * The reports of a finished wave, in step order, as an `access: "all"` handoff.
 *
 * Used for two things: the digest handed to the conductor, and the
 * `carriedReports` a revision wave inherits (Q4 — a revision must see what the
 * previous wave of the same root produced, or "the revision sees what happened"
 * does not mechanically exist).
 */
export function collectWaveStepReports(
  wave: WaveState,
  reportOf: (runId: string | null | undefined) => StructuredReport | undefined,
  /**
   * The step's child terminal run status, when the caller can see the graph.
   *
   * C3's mixed case (P20) turns on this and nothing else. A reportless step
   * whose child reached `completed` really did finish — the 5b stub is honest
   * about it. A reportless step whose child is `stopped` or `cancelled` was
   * killed, usually by the startup reconcile demoting a runtime that died
   * with the process, and calling that `completed` is how a half-run wave
   * gets accepted. Optional so the pure callers that have no graph keep
   * working exactly as before.
   */
  statusOf?: (stepIndex: number) => RunStatus | undefined,
  /**
   * What stands for a report the verification gate refused: the stub, for
   * a step or a record that must not build on unverified claims, or the
   * report as written under the gate's finding, for the conductor's digest.
   */
  quarantined: "stub" | "written" = "stub",
): CompletedWaveStepReport[] {
  const blocked = wave.steps.flatMap((step) => {
    const report = step.runId ? reportOf(step.runId) : undefined;
    return report?.status === "blocked"
      ? [
          {
            stepIndex: step.stepIndex,
            ...(report.reason ? { reason: report.reason } : {}),
          },
        ]
      : [];
  });
  return [...wave.steps]
    .sort((left, right) => left.stepIndex - right.stepIndex)
    .map((step) => {
      const fallbackRunId =
        step.runId ?? `${wave.waveId}:step:${step.stepIndex}`;
      const childStatus = statusOf?.(step.stepIndex);
      if (step.verificationFailed) {
        const written =
          quarantined === "written" && step.runId
            ? reportOf(step.runId)
            : undefined;
        return {
          stepIndex: step.stepIndex,
          role: step.role,
          subtask: step.subtask,
          report: written
            ? quarantinedReportAsWritten(
                fallbackRunId,
                step.verificationDetail,
                written,
              )
            : synthesizeFailedVerificationReport(
                fallbackRunId,
                step.verificationDetail,
              ),
        };
      }
      const report =
        (step.runId ? reportOf(step.runId) : undefined) ??
        (step.phase === "failed"
          ? synthesizeMissingStepReport(
              fallbackRunId,
              "failed",
              unstartedStepSummary(step),
            )
          : step.phase === "pending" && childStatus === undefined
            ? synthesizeMissingStepReport(
                fallbackRunId,
                "cancelled",
                notStartedStepSummary(blocked),
              )
            : synthesizeMissingStepReport(
                fallbackRunId,
                // The child's own terminal status, whatever it was. Defaulting
                // to `completed` is how a wave tells the conductor that four
                // executors which died on their first send had succeeded —
                // observed live, with all four reading "completed" in the
                // digest. A step that produced no report is only "completed"
                // when its child actually completed.
                childStatus ?? "completed",
                statusOf === undefined || childStatus === "completed"
                  ? MISSING_STEP_REPORT_SUMMARY
                  : INTERRUPTED_STEP_REPORT_SUMMARY,
              ));
      return {
        stepIndex: step.stepIndex,
        role: step.role,
        subtask: step.subtask,
        report,
      };
    });
}

/** Returns a wave with one step's spawn bookkeeping replaced. */
export function withWaveStepPhase(
  wave: WaveState,
  stepIndex: number,
  patch: {
    phase: WaveStepPhase;
    sessionId?: string;
    runId?: string;
    failureReason?: string;
    executorKey?: string;
    dispatchNote?: string;
  },
): WaveState {
  let changed = false;
  const steps = wave.steps.map((step) => {
    if (step.stepIndex !== stepIndex) return step;
    const failureReason =
      patch.phase === "failed"
        ? (patch.failureReason ?? step.failureReason)
        : undefined;
    const executorKey = patch.executorKey ?? step.executorKey;
    const dispatchNote = patch.dispatchNote ?? step.dispatchNote;
    const next: WaveStepState = {
      stepIndex: step.stepIndex,
      role: step.role,
      subtask: step.subtask,
      access: step.access,
      ...optionalPlanFields(step),
      ...resumeFields(step),
      phase: patch.phase,
      ...((patch.sessionId ?? step.sessionId)
        ? { sessionId: patch.sessionId ?? step.sessionId }
        : {}),
      ...((patch.runId ?? step.runId)
        ? { runId: patch.runId ?? step.runId }
        : {}),
      ...(failureReason ? { failureReason } : {}),
      ...(executorKey ? { executorKey } : {}),
      ...(dispatchNote ? { dispatchNote } : {}),
    };
    if (
      !sameStep(step, next) ||
      step.failureReason !== next.failureReason ||
      step.executorKey !== next.executorKey ||
      step.dispatchNote !== next.dispatchNote
    )
      changed = true;
    return next;
  });
  return changed ? { ...wave, steps } : wave;
}

/**
 * Appends text to a step that has not been dispatched yet, so the operator
 * (through flockctl) can extend a brief after the wave was admitted — the
 * acceptor's, say, once the worker it will check has started. Returns the
 * same wave when the step is not pending: a running or finished step's
 * subtask is what its worker already read.
 */
export function withAmendedPendingStep(
  wave: WaveState,
  stepIndex: number,
  addendum: string,
): WaveState {
  const text = addendum.trim();
  if (!text) return wave;
  const steps = wave.steps.map((step) =>
    step.stepIndex === stepIndex && step.phase === "pending"
      ? { ...step, subtask: `${step.subtask}\n\n${text}` }
      : step,
  );
  return steps.some((step, index) => step !== wave.steps[index])
    ? { ...wave, steps }
    : wave;
}

/**
 * What a restarted step's new executor is told before its brief's own
 * words: another session was at this step, and what it left is not to be
 * trusted as done.
 */
export const RESTARTED_STEP_NOTE =
  "Note from the app: this step was started again on the operator's order. An earlier session worked on it and was stopped; files it wrote may be half done, so check what is there before building on it.";

/**
 * Sends a dispatched step back to `pending`, to be run again in a new
 * session: the same plan fields, the restart note, and the correction when
 * one is given. The session that ran it is remembered as the one it was
 * taken from, so the engine never reads that session as the step's
 * executor again. Its report flags and failure are gone with it: the
 * step has not been done yet.
 *
 * Unchanged for a step that is pending or being started.
 */
export function withRestartedStep(
  wave: WaveState,
  stepIndex: number,
  addendum?: string,
): WaveState {
  const text = addendum?.trim();
  const steps = wave.steps.map((step): WaveStepState => {
    if (
      step.stepIndex !== stepIndex ||
      (step.phase !== "spawned" && step.phase !== "failed")
    ) {
      return step;
    }
    const base = step.subtask.includes(RESTARTED_STEP_NOTE)
      ? step.subtask
      : `${step.subtask}\n\n${RESTARTED_STEP_NOTE}`;
    const takenFrom = step.sessionId ?? step.resumedFromSessionId;
    return {
      stepIndex: step.stepIndex,
      role: step.role,
      subtask: text ? `${base}\n\n${text}` : base,
      access: step.access,
      ...optionalPlanFields(step),
      phase: "pending",
      ...(takenFrom ? { resumedFromSessionId: takenFrom } : {}),
    };
  });
  return steps.some((step, index) => step !== wave.steps[index])
    ? { ...wave, steps }
    : wave;
}

/** The resume bookkeeping a step carries across its phase changes. */
function resumeFields(
  step: Pick<WaveStepState, "resumeCount" | "resumedFromSessionId">,
): Pick<WaveStepState, "resumeCount" | "resumedFromSessionId"> {
  return {
    ...(step.resumeCount ? { resumeCount: step.resumeCount } : {}),
    ...(step.resumedFromSessionId
      ? { resumedFromSessionId: step.resumedFromSessionId }
      : {}),
  };
}

export interface WaveSpawnRequest {
  stepIndex: number;
  /** The step to spawn, rebuilt from the persisted state. */
  step: WaveStep;
  /** Reports of every earlier step. Empty unless `step.access` is `"all"`. */
  previousReports: readonly CompletedWaveStepReport[];
  totalSteps: number;
  /**
   * Set when this spawn continues a run the app restart ended: the session
   * whose last words the new executor is handed, and which resume this is.
   */
  resume?: { previousSessionId: string; resumeCount: number };
}

export interface WaveAdvanceContext {
  /** Graph nodes to match against; non-wave nodes are ignored. */
  nodes: readonly SessionNode[];
  /** Report lookup by run id. */
  reportOf: (runId: string | null | undefined) => StructuredReport | undefined;
  /**
   * Step indexes whose spawn is in flight *in this process*. They are never
   * re-requested and never reset, however this advance is configured.
   */
  inFlight?: ReadonlySet<number>;
  /**
   * Reset steps stuck in `spawning` with no node back to `pending`.
   *
   * Only true on the first advance after app start: mid-session a `spawning`
   * step is simply an awaited spawn that has not registered its node yet.
   */
  resumeOrphanedSpawns?: boolean;
  /**
   * Whether a step that completed WITHOUT a report may be treated as terminal
   * now, handing dependents (and the digest) a synthesized "result unknown"
   * stub. A completed run's status routinely lands one tick before its report
   * parse, and the stub used to be handed out in that window — once, with no
   * second chance — so the verdict was rendered on it (risk №4). The runner
   * answers false while a short grace is running and true after it expires;
   * absent means the old immediate behavior.
   */
  allowSyntheticReportFor?: (stepIndex: number) => boolean;
  /**
   * The verification gate (P62): judges a step's report claiming
   * `completed` before it may reach a dependent step or the digest. Absent
   * means no gate — today's behavior, and what the pure tests use. The
   * runner wires `verifyWaveStepReport`.
   */
  verifyStepReport?: (
    report: StructuredReport,
    step: Pick<WaveStepState, "stepIndex" | "role">,
  ) => { ok: true } | { ok: false; detail: string };
}

/** A step whose worker reported the step could not be done (§5 risk 9). */
export interface WaveBlockedStep {
  stepIndex: number;
  /** The worker's own account of what stops it, when the report carried one. */
  reason?: string;
}

export interface WaveAdvance {
  /** The wave with node facts folded back in. Replaces the stored state. */
  wave: WaveState;
  /** True when `wave` differs from the input; lets callers skip a write. */
  changed: boolean;
  /** Steps to spawn now, in step order. */
  spawn: readonly WaveSpawnRequest[];
  /** Every step is spawned and terminal — the wave is over. */
  complete: boolean;
  /**
   * Step indexes that were downgraded to the synthetic stub by THIS advance
   * (their `reportDegraded` flag was just set). The shell announces each one
   * to the operator; the persisted flag is what keeps the announcement to
   * exactly once.
   */
  degraded: readonly number[];
  /**
   * Steps whose report says the step could not be done, found by THIS
   * advance (their `blockedAnnounced` flag was just set), in step order. The
   * shell announces each one; the persisted flag keeps it to exactly once.
   *
   * A blocked step ends the wave early without killing it: nothing more of
   * the wave starts — no step builds on a gap a worker already named — but
   * the steps already running finish their work, and once they have the
   * wave completes into the ordinary digest, the blocked report included.
   * The conductor is never left to learn of it from the operator.
   */
  blocked: readonly WaveBlockedStep[];
  /**
   * The steps still working while a step of the wave is blocked: spawned
   * and not terminal, or with a spawn in flight. Empty when nothing is
   * blocked. The digest waits for these; the shell names them when it tells
   * the conductor of the block, so it can plan around them meanwhile.
   */
  stillRunning: readonly number[];
  /**
   * This advance found nothing to do: no state change, nothing to spawn,
   * not complete, nothing blocked — the wave sat still (P61). A derived
   * fact, not a verdict; the shell's stall detector decides what a run of
   * these means.
   */
  noProgress: boolean;
  /**
   * Step indexes whose report the verification gate refused in THIS advance
   * (their `verificationFailed` flag was just set). The shell announces each
   * one; the persisted flag keeps it to exactly once, like `degraded`.
   */
  verificationFailed: readonly number[];
}

/**
 * The graph node executing one step of a wave.
 *
 * By the step's own session id first: a resumed step has two nodes with its
 * index, and the dead one must not answer for it. A step with no session yet
 * falls back to the first node of its index that no resume superseded.
 */
export function waveStepNode(
  wave: WaveState,
  stepIndex: number,
  nodes: readonly SessionNode[],
): SessionNode | undefined {
  const step = wave.steps.find(
    (candidate) => candidate.stepIndex === stepIndex,
  );
  if (step?.sessionId) {
    const own = nodes.find((node) => node.sessionId === step.sessionId);
    if (own) return own;
  }
  return nodes.find(
    (node) =>
      node.waveId === wave.waveId &&
      node.stepIndex === stepIndex &&
      !node.supersededBySessionId &&
      node.sessionId !== step?.resumedFromSessionId,
  );
}

/** True when the node's run produced a report of its own, not a stand-in. */
function nodeReported(
  node: SessionNode,
  reportOf: (runId: string | null | undefined) => StructuredReport | undefined,
): boolean {
  const report = node.runId ? reportOf(node.runId) : undefined;
  return report !== undefined && !isSynthesizedStepReport(report);
}

function stepToWaveStep(state: WaveStepState): WaveStep {
  return {
    role: state.role,
    subtask: state.subtask,
    access: state.access,
    ...optionalPlanFields(state),
  };
}

function sameStep(left: WaveStepState, right: WaveStepState): boolean {
  return (
    left.phase === right.phase &&
    left.sessionId === right.sessionId &&
    left.runId === right.runId
  );
}

/**
 * Folds the graph's view of a wave back into the wave's own state and returns
 * the steps that may start now.
 *
 * Reconciliation is what makes a restart safe: a step whose child node exists
 * is `spawned` no matter what the persisted phase said, so a wave resumed from
 * localStorage never spawns a second worker for a step that already has one.
 * The one exception is `failed`: a spawn that threw after registering its node
 * was already announced to the operator (Q2 — no auto-retry), so the node's
 * existence must not silently resurrect the step to `spawned` on the next
 * tick — that left the wave running forever with a step the operator was told
 * had died.
 *
 * Scheduling follows D2: `access: []` steps start immediately and in parallel;
 * an `access: "all"` step waits until *every* earlier step of its wave is
 * terminal and then receives their reports. A failed earlier step does not
 * block — its failure report is part of the handoff — and a terminal step with
 * no report at all contributes {@link synthesizeMissingStepReport} rather than
 * stalling the wave forever.
 */
export function advanceWave(
  wave: WaveState,
  context: WaveAdvanceContext,
): WaveAdvance {
  const inFlight = context.inFlight ?? new Set<number>();
  const nodesByStepIndex = new Map<number, SessionNode[]>();
  for (const node of context.nodes) {
    if (node.waveId !== wave.waveId) continue;
    if (typeof node.stepIndex !== "number") continue;
    const siblings = nodesByStepIndex.get(node.stepIndex);
    if (siblings) siblings.push(node);
    else nodesByStepIndex.set(node.stepIndex, [node]);
  }
  // A step resumed after a restart has two nodes: the session the app died
  // under and the one that took over. The first stays in the graph for the
  // operator to open, but the step's executor is the second — so the dead
  // session is skipped by the step's own record of it, and by the mark the
  // shell leaves on it once the new session exists.
  const nodeByStepIndex = new Map<number, SessionNode>();
  for (const step of wave.steps) {
    const node = (nodesByStepIndex.get(step.stepIndex) ?? []).find(
      (candidate) =>
        !candidate.supersededBySessionId &&
        candidate.sessionId !== step.resumedFromSessionId,
    );
    if (node) nodeByStepIndex.set(step.stepIndex, node);
  }

  let changed = false;
  const resumes: WaveSpawnRequest["resume"][] = [];
  const reconciled = wave.steps.map((step) => {
    const node = nodeByStepIndex.get(step.stepIndex);
    let next: WaveStepState = step;
    if (
      node &&
      step.phase !== "failed" &&
      node.interruptedByRestart &&
      !nodeReported(node, context.reportOf) &&
      (step.resumeCount ?? 0) < MAX_WAVE_STEP_RESUMES &&
      !inFlight.has(step.stepIndex)
    ) {
      // The app went down under this executor before it said anything. That
      // is not the step failing, so it is not the retry WAVES forbids: the
      // step goes back to `pending` carrying the dead session's id, and the
      // spawn below hands the new executor what that session last said.
      const resumeCount = (step.resumeCount ?? 0) + 1;
      next = {
        stepIndex: step.stepIndex,
        role: step.role,
        subtask: step.subtask,
        access: step.access,
        ...optionalPlanFields(step),
        phase: "pending",
        resumeCount,
        resumedFromSessionId: node.sessionId,
      };
      resumes[step.stepIndex] = {
        previousSessionId: node.sessionId,
        resumeCount,
      };
      changed = true;
    } else if (node && step.phase !== "failed") {
      next = {
        ...step,
        phase: "spawned",
        sessionId: node.sessionId,
        runId: node.runId ?? undefined,
      };
    } else if (
      step.phase === "spawning" &&
      context.resumeOrphanedSpawns &&
      !inFlight.has(step.stepIndex)
    ) {
      next = {
        stepIndex: step.stepIndex,
        role: step.role,
        subtask: step.subtask,
        access: step.access,
        ...optionalPlanFields(step),
        phase: "pending",
      };
    }
    if (!sameStep(step, next)) changed = true;
    return next;
  });

  const statusByStepIndex = new Map<number, RunStatus>();
  for (const step of reconciled) {
    const node = nodeByStepIndex.get(step.stepIndex);
    if (node) statusByStepIndex.set(step.stepIndex, node.status);
  }
  // A step's run that is at work again — its agent woken by the background
  // work it left running, or kept open while that work runs — has not given
  // its last word yet. Whatever was judged of an earlier stop is void: the
  // report that counts is the one the run ends with.
  const runLive = (step: WaveStepState): boolean => {
    const status = statusByStepIndex.get(step.stepIndex);
    return status !== undefined && !isTerminalRunStatus(status);
  };
  const unjudged = reconciled.map((step): WaveStepState => {
    if (step.phase !== "spawned" || !runLive(step)) return step;
    if (!step.reportVerified && !step.reportDegraded) return step;
    const {
      reportVerified: _verified,
      verificationFailed: _failed,
      verificationDetail: _detail,
      reportDegraded: _degraded,
      ...rest
    } = step;
    changed = true;
    return rest;
  });

  // Risk №4's escape hatch, made visible (5b): a completed step whose report
  // never came may go terminal on the synthesized stub once the runner's
  // grace has expired. The downgrade is recorded on the step — exactly once,
  // and as persisted state — so the shell can announce it to the operator
  // without a restart ever producing a second announcement.
  const degraded: number[] = [];
  const preGate = unjudged.map((step) => {
    if (step.reportDegraded || step.phase !== "spawned") return step;
    if (statusByStepIndex.get(step.stepIndex) !== "completed") return step;
    if (context.reportOf(step.runId) !== undefined) return step;
    if (context.allowSyntheticReportFor?.(step.stepIndex) !== true) return step;
    degraded.push(step.stepIndex);
    changed = true;
    return { ...step, reportDegraded: true };
  });

  // P62: the verification gate, judged exactly once per real report. Runs on
  // claims of success only — failure, cancellation and blockage are their
  // own honest signals. A refused report is not deleted: the step keeps its
  // flag and detail, and every consumer downstream substitutes the
  // quarantine stub for the report's own words.
  const verificationFailed: number[] = [];
  const verifiedSteps = preGate.map((step) => {
    if (step.reportVerified || step.phase !== "spawned" || runLive(step)) {
      return step;
    }
    const report = context.reportOf(step.runId);
    if (report === undefined) return step;
    if (report.status !== "completed") {
      changed = true;
      return { ...step, reportVerified: true };
    }
    const check = context.verifyStepReport?.(report, step) ?? { ok: true };
    changed = true;
    if (check.ok) return { ...step, reportVerified: true };
    verificationFailed.push(step.stepIndex);
    return {
      ...step,
      reportVerified: true,
      verificationFailed: true,
      verificationDetail: check.detail,
    };
  });

  // A worker's report saying "this step cannot be done" outranks scheduling:
  // the cheapest response to a blocked step (§5 risk 9) is to start nothing
  // more, not to spend every remaining step building on a gap the worker
  // already named. It is not a reason to kill the siblings already at work:
  // on 2026-11-08 a 30-second "blocked" stopped an independent two-hour link
  // step, and the conductor — told nothing — sat idle until the operator
  // asked. So the running steps finish, the wave completes into its digest
  // with the blocked report in it, and the shell tells the conductor of the
  // block at once. The flag is the exactly-once of that announcement.
  const blocked: WaveBlockedStep[] = [];
  let anyBlocked = false;
  const flagged = verifiedSteps.map((step) => {
    if (step.phase !== "spawned") return step;
    const report = context.reportOf(step.runId);
    if (report?.status !== "blocked") return step;
    anyBlocked = true;
    if (step.blockedAnnounced) return step;
    blocked.push({
      stepIndex: step.stepIndex,
      ...(report.reason ? { reason: report.reason } : {}),
    });
    changed = true;
    return { ...step, blockedAnnounced: true };
  });
  const steps = flagged;

  const isStepTerminal = (step: WaveStepState): boolean => {
    if (step.phase === "failed") return true;
    if (step.phase !== "spawned") return false;
    const status = statusByStepIndex.get(step.stepIndex);
    if (status === undefined || !isTerminalRunStatus(status)) return false;
    // Completed but reportless: the report parse usually lands one tick after
    // the status flip. Holding terminality until the runner's grace expires
    // means dependents and the digest get the real report instead of the
    // "result unknown" stub whenever the report is merely late, not missing.
    // A step already marked `reportDegraded` is past all that: its grace was
    // spent and announced, and re-waiting after a restart (whose fresh process
    // has no deadline for it) would only delay the digest a second time.
    if (
      status === "completed" &&
      !step.reportDegraded &&
      context.reportOf(step.runId) === undefined &&
      context.allowSyntheticReportFor !== undefined &&
      !context.allowSyntheticReportFor(step.stepIndex)
    ) {
      return false;
    }
    return true;
  };

  const reportForEarlierStep = (
    previous: WaveStepState,
  ): CompletedWaveStepReport => {
    const fallbackRunId =
      previous.runId ?? `${wave.waveId}:step:${previous.stepIndex}`;
    if (previous.verificationFailed) {
      return {
        stepIndex: previous.stepIndex,
        role: previous.role,
        subtask: previous.subtask,
        report: synthesizeFailedVerificationReport(
          fallbackRunId,
          previous.verificationDetail,
        ),
      };
    }
    const existing = previous.runId
      ? context.reportOf(previous.runId)
      : undefined;
    const previousStatus =
      statusByStepIndex.get(previous.stepIndex) ?? "completed";
    const report =
      existing ??
      (previous.phase === "failed"
        ? synthesizeMissingStepReport(
            fallbackRunId,
            "failed",
            unstartedStepSummary(previous),
          )
        : synthesizeMissingStepReport(
            fallbackRunId,
            previousStatus,
            // The same wording the digest uses: a child that was stopped or
            // failed did not "finish without a report", and telling the next
            // worker it did hands it a result that may never have existed.
            previousStatus === "completed"
              ? MISSING_STEP_REPORT_SUMMARY
              : INTERRUPTED_STEP_REPORT_SUMMARY,
          ));
    return {
      stepIndex: previous.stepIndex,
      role: previous.role,
      subtask: previous.subtask,
      report,
    };
  };

  // The executors at work now: started and not over, or being started.
  // No more than the wave's width run at once; the rest wait their turn.
  const width = wave.maxParallel ?? DEFAULT_WAVE_PARALLEL;
  let atWork = steps.filter(
    (step) =>
      step.phase === "spawning" ||
      (step.phase === "spawned" && !isStepTerminal(step)) ||
      (step.phase === "pending" && inFlight.has(step.stepIndex)),
  ).length;
  const spawn: WaveSpawnRequest[] = [];
  for (const step of steps) {
    // No step starts under a blocked report: whatever comes after it would
    // build on the gap, and the conductor is about to replan anyway.
    if (anyBlocked) break;
    if (atWork >= width) break;
    if (step.phase !== "pending") continue;
    if (inFlight.has(step.stepIndex)) continue;

    const earlier = steps.filter(
      (candidate) => candidate.stepIndex < step.stepIndex,
    );
    if (step.access === "all" && !earlier.every(isStepTerminal)) continue;

    // Q4: a revision wave's `"all"` steps see the previous wave of the root
    // ahead of this wave's own earlier steps. Carried reports are already in
    // step order and are marked so the prompt can say which wave they are from.
    const previousReports: CompletedWaveStepReport[] =
      step.access === "all"
        ? [
            ...(wave.carriedReports ?? []).map((entry) => ({
              ...entry,
              fromPreviousWave: true as const,
            })),
            ...earlier.map(reportForEarlierStep),
          ]
        : [];

    const resume =
      resumes[step.stepIndex] ??
      (step.resumedFromSessionId && step.resumeCount
        ? {
            previousSessionId: step.resumedFromSessionId,
            resumeCount: step.resumeCount,
          }
        : undefined);
    spawn.push({
      stepIndex: step.stepIndex,
      step: stepToWaveStep(step),
      previousReports,
      totalSteps: steps.length,
      ...(resume ? { resume } : {}),
    });
    atWork += 1;
  }

  // A blocked wave completes once the steps already running are done: a step
  // that never started is over too, and the digest says it never started.
  const complete = steps.every(
    (step) => isStepTerminal(step) || (anyBlocked && step.phase === "pending"),
  );
  const stillRunning = anyBlocked
    ? steps
        .filter(
          (step) =>
            step.phase === "spawning" ||
            (step.phase === "spawned" && !isStepTerminal(step)),
        )
        .map((step) => step.stepIndex)
    : [];

  return {
    wave: changed ? { ...wave, steps } : wave,
    changed,
    spawn,
    complete,
    degraded,
    blocked,
    stillRunning,
    noProgress: !changed && spawn.length === 0 && !complete,
    verificationFailed,
  };
}
