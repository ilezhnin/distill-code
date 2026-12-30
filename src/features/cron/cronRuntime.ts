/**
 * Built-in cron scheduler and executor for Flock.
 *
 * Runs inside the app while Flock is open:
 * - Command-mode jobs run natively via `cron_run_command` (zero LLM tokens),
 *   with live `flockctl` shims, Windows Job Object containment, and per-run logs.
 * - Cleanup jobs use the automatic archive transaction without starting a shell or model.
 * - Prompt-mode jobs run either in a fresh isolated child session under the
 *   owning chat (Hermes default) or directly as a queued turn in a target chat.
 * - Survives app restarts: interrupted runs are marked on recovery, and overdue
 *   active schedules coalesce into one catch-up run.
 */

import { enqueueAutomationTurn } from "@/features/chat-automation/automationQueue";
import { acceptFirstSend } from "@/features/chat/lib/firstWorkspaceSend";
import { createDeferredQueuedMessagePayload } from "@/features/chat/lib/admittedSend";
import { flockctlCrossSessionSendOptions } from "@/features/chat/lib/queuedMessageOrigin";
import {
  normalizeSessionExecutionTarget,
  targetFromAgentModelSelection,
} from "@/features/chat/lib/sessionExecutionTarget";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { useChatStore } from "@/features/chat/stores/chatStore";
import { useConductorGraphStore } from "@/features/conductor/conductorGraphStore";
import { stopOrchestratorSession } from "@/features/conductor/orchestratorControls";
import {
  getWaveEngineState,
  isConductorHeld,
  subscribeWaveEngineState,
} from "@/features/conductor/waveStore";
import {
  isInSessionTree,
  enforceFlockctlSpawnAcl,
  registerFlockctlChildNode,
} from "@/features/flockctl/commands/runtime/spawnGate";
import { useAgentStore } from "@/features/agents/stores/agentStore";
import { DEFAULT_HARNESS_ID } from "@/features/providers/curatedProviders";
import { resolveSessionCwd } from "@/features/projects/lib/sessionCwdSelection";
import { useProjectStore } from "@/features/projects/stores/projectStore";
import { getTextContent } from "@/shared/types/messages";

import {
  approveCronCommand,
  cronCommandApproved,
  commandApproval,
  cancelCronCommand,
  runCronCommand,
} from "./cronApi";
import { computeNextCronRun } from "./cronSchedule";
import {
  appendCronRun,
  createCronJobRecord,
  getCronJob,
  getCronJobs,
  hydrateCronStore,
  patchCronJob,
  removeCronJobsForSession,
  updateCronRun,
  useCronStore,
} from "./cronStore";
import {
  CRON_CONSECUTIVE_FAILURE_PAUSE,
  type CronJob,
  type CreateCronJobInput,
  activeCronRun,
  isCronJobRunning,
} from "./cronTypes";

const MAX_TIMER_STEP_MS = 60_000;
const ISOLATED_RUN_TIMEOUT_MS = 30 * 60_000;

let schedulerTimer: ReturnType<typeof setTimeout> | null = null;
let schedulerStarted = false;
let stopSubscriptions: (() => void) | null = null;
const inFlightJobIds = new Set<string>();
let automaticCleanupJobId: string | null = null;
const isolatedRunCleanups = new Map<string, () => void>();

function isJobHeld(job: CronJob): boolean {
  const waves = getWaveEngineState();
  const root =
    useConductorGraphStore.getState().nodesById[job.ownerSessionId]
      ?.rootConductorId;
  return (
    isConductorHeld(waves, job.ownerSessionId) || isConductorHeld(waves, root)
  );
}

function ownerSessionAvailable(sessionId: string): boolean {
  const session = useChatSessionStore.getState().getSession(sessionId);
  return Boolean(session && session.archivedAt == null);
}

function scheduleNextWake(): void {
  if (!schedulerStarted) return;
  if (schedulerTimer !== null) {
    clearTimeout(schedulerTimer);
    schedulerTimer = null;
  }
  const now = Date.now();
  let earliest = Number.POSITIVE_INFINITY;
  for (const job of Object.values(getCronJobs())) {
    if (job.status !== "active") continue;
    if (job.mode === "cleanup" && automaticCleanupJobId) continue;
    if (job.expiresAt !== undefined && job.expiresAt <= now) {
      earliest = Math.min(earliest, now);
      continue;
    }
    if (job.nextRunAt !== null && !isJobHeld(job)) {
      earliest = Math.min(earliest, job.nextRunAt);
    }
  }
  if (!Number.isFinite(earliest)) return;
  const delay = Math.max(0, Math.min(MAX_TIMER_STEP_MS, earliest - now));
  schedulerTimer = setTimeout(() => {
    schedulerTimer = null;
    tickCronJobs();
    scheduleNextWake();
  }, delay);
}

export function tickCronJobs(now = Date.now()): void {
  for (const job of Object.values(getCronJobs())) {
    if (job.status !== "active") continue;
    if (job.expiresAt !== undefined && job.expiresAt <= now) {
      patchCronJob(
        job.id,
        {
          status: "completed",
          nextRunAt: null,
          pausedReason: "Schedule expired.",
        },
        now,
      );
      continue;
    }
    if (job.nextRunAt === null || job.nextRunAt > now) continue;
    if (isJobHeld(job)) continue;
    if (job.mode === "cleanup" && automaticCleanupJobId) continue;
    if (inFlightJobIds.has(job.id) || isCronJobRunning(job)) {
      // Never overlap two runs of the same job; advance to next future slot.
      const next = computeNextCronRun(job, now);
      patchCronJob(job.id, { nextRunAt: next }, now);
      continue;
    }
    void executeCronJob(job.id, { manual: false });
  }
}

function finalizeRun(
  jobId: string,
  runId: string,
  outcome: {
    state: "completed" | "failed" | "stopped";
    exitCode?: number | null;
    summary?: string;
    logPath?: string;
    childSessionId?: string;
  },
  manual: boolean,
): CronJob | undefined {
  const now = Date.now();
  const current = getCronJob(jobId);
  if (!current) return undefined;

  const failed = outcome.state === "failed";
  const nextFailures = failed
    ? current.consecutiveFailures + 1
    : outcome.state === "completed"
      ? 0
      : current.consecutiveFailures;
  const runCount = current.runCount + 1;

  let nextStatus = current.status;
  let nextRunAt = current.nextRunAt;
  let pausedReason = current.pausedReason;

  if (current.status === "active") {
    const reachedMaxRuns =
      current.maxRuns !== undefined && runCount >= current.maxRuns;
    const expired = current.expiresAt !== undefined && current.expiresAt <= now;
    const oneShotDone = current.scheduleKind === "once" && !manual;
    const cleanupDone =
      current.mode === "cleanup" && !current.cleanupTargets?.length;
    if (reachedMaxRuns || expired || oneShotDone || cleanupDone) {
      nextStatus = "completed";
      nextRunAt = null;
      pausedReason = reachedMaxRuns
        ? `Reached max runs (${current.maxRuns}).`
        : expired
          ? "Schedule expired."
          : undefined;
    } else if (nextFailures >= CRON_CONSECUTIVE_FAILURE_PAUSE) {
      nextStatus = "paused";
      nextRunAt = null;
      pausedReason = `Paused after ${nextFailures} consecutive failures: ${outcome.summary ?? "run failed"}`;
    } else if (!manual) {
      const computed = computeNextCronRun(current, now);
      if (computed === null) {
        nextStatus = "completed";
        nextRunAt = null;
      } else if (
        current.expiresAt !== undefined &&
        computed >= current.expiresAt
      ) {
        nextStatus = "completed";
        nextRunAt = null;
        pausedReason = "Schedule expired.";
      } else {
        nextRunAt = computed;
      }
    }
  }

  return updateCronRun(
    jobId,
    runId,
    {
      endedAt: now,
      state: outcome.state,
      ...(outcome.exitCode !== undefined ? { exitCode: outcome.exitCode } : {}),
      ...(outcome.summary !== undefined ? { summary: outcome.summary } : {}),
      ...(outcome.logPath !== undefined ? { logPath: outcome.logPath } : {}),
      ...(outcome.childSessionId !== undefined
        ? { childSessionId: outcome.childSessionId }
        : {}),
    },
    {
      runCount,
      consecutiveFailures: nextFailures,
      status: nextStatus,
      nextRunAt,
      ...(pausedReason !== undefined ? { pausedReason } : {}),
    },
    now,
  );
}

function shouldNotifyOwner(
  job: CronJob,
  failed: boolean,
  output: string,
): boolean {
  switch (job.notifyOn) {
    case "never":
      return false;
    case "error":
      return failed;
    case "output":
      return failed || output.trim().length > 0;
    case "always":
      return true;
  }
}

function notifyOwnerAboutCommandRun(
  job: CronJob,
  runId: string,
  failed: boolean,
  summary: string,
  logPath: string,
  outputTail: string,
): void {
  if (!shouldNotifyOwner(job, failed, outputTail)) return;
  if (!ownerSessionAvailable(job.ownerSessionId)) return;
  const lines = [
    `[cron: ${job.name}] ${summary}`,
    ...(outputTail ? ["", outputTail.slice(0, 2000)] : []),
    ...(logPath ? ["", `Log: ${logPath}`] : []),
  ];
  enqueueAutomationTurn(job.ownerSessionId, lines.join("\n"), {
    senderLabel: `cron: ${job.name}`,
    deliveryId: `cron:${job.id}:${runId}`,
  });
}

async function executeCommandMode(
  job: CronJob,
  runId: string,
  manual: boolean,
): Promise<void> {
  try {
    const approval = commandApproval(job);
    const result = await runCronCommand({ runId, approval });
    const failed =
      !result.cancelled && (result.timedOut || result.exitCode !== 0);
    const state = result.cancelled
      ? "stopped"
      : failed
        ? "failed"
        : "completed";
    const summary = result.cancelled
      ? "Cancelled."
      : result.timedOut
        ? `Timed out after ${approval.timeoutSeconds}s.`
        : result.exitCode === 0
          ? result.outputTail
            ? result.outputTail.split(/\r?\n/).slice(-1)[0].slice(0, 240)
            : "Completed (exit 0)."
          : `Exited with code ${result.exitCode ?? "unknown"}.`;

    const updated = finalizeRun(
      job.id,
      runId,
      {
        state,
        exitCode: result.exitCode,
        summary,
        logPath: result.logPath,
      },
      manual,
    );
    if (updated && !result.cancelled) {
      notifyOwnerAboutCommandRun(
        updated,
        runId,
        failed,
        summary,
        result.logPath,
        result.outputTail,
      );
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const updated = finalizeRun(
      job.id,
      runId,
      {
        state: "failed",
        summary: message,
      },
      manual,
    );
    if (updated) {
      notifyOwnerAboutCommandRun(updated, runId, true, message, "", message);
    }
  }
}

async function executePromptMode(
  job: CronJob,
  runId: string,
  manual: boolean,
): Promise<void> {
  const prompt = job.prompt?.trim();
  if (!prompt) {
    finalizeRun(
      job.id,
      runId,
      { state: "failed", summary: "Cron prompt is empty." },
      manual,
    );
    return;
  }

  if (job.target === "session") {
    const targetId = job.targetSessionId ?? job.ownerSessionId;
    if (!ownerSessionAvailable(targetId)) {
      finalizeRun(
        job.id,
        runId,
        {
          state: "failed",
          summary: `Target session "${targetId}" is unavailable or archived.`,
        },
        manual,
      );
      return;
    }
    const enqueued = enqueueAutomationTurn(targetId, prompt, {
      senderLabel: `cron: ${job.name}`,
      deliveryId: `cron:${job.id}:${runId}`,
      metadata: { flockCronId: job.id, flockCronRunId: runId },
    });
    finalizeRun(
      job.id,
      runId,
      enqueued
        ? { state: "completed", summary: "Queued turn in chat." }
        : {
            state: "failed",
            summary: "Target chat queue could not accept the scheduled turn.",
          },
      manual,
    );
    return;
  }

  // Isolated session mode (Hermes default): fresh child session under owner.
  try {
    const ownerSession = useChatSessionStore
      .getState()
      .getSession(job.ownerSessionId);
    const projectId = job.projectId ?? ownerSession?.projectId ?? undefined;
    const project = projectId
      ? (useProjectStore
          .getState()
          .projects.find((candidate) => candidate.id === projectId) ?? null)
      : null;
    const harnessId =
      job.harnessId ??
      ownerSession?.executionTarget?.harnessId ??
      DEFAULT_HARNESS_ID;
    const modelId = job.modelId ?? ownerSession?.executionTarget?.modelId;
    const executionTarget = modelId
      ? targetFromAgentModelSelection(harnessId, {
          modelProviderId: harnessId,
          modelId,
          modelName: modelId,
        })
      : normalizeSessionExecutionTarget({ harnessId });
    const workingDir =
      job.cwd ?? ownerSession?.workingDir ?? (await resolveSessionCwd(project));

    if (job.createdBySessionId) {
      if (!isInSessionTree(job.ownerSessionId, job.createdBySessionId))
        throw new Error("Cron owner is outside the creator's subtree.");
      enforceFlockctlSpawnAcl({
        principal: { kind: "agent", sessionId: job.createdBySessionId },
        verb: "create",
        targetLayer: "worker",
        targetPersona: useAgentStore
          .getState()
          .personas.find((p) => p.id === job.agentId),
      });
    }
    const child = await useChatSessionStore.getState().createSession({
      workingDir,
      projectId,
      executionTarget,
      runSettings: {
        ...(job.effort ? { effort: job.effort } : {}),
        ...(job.fastMode !== undefined ? { fast: job.fastMode } : {}),
      },
      personaId: job.agentId,
      deferProviderSetup: false,
    });

    updateCronRun(job.id, runId, { childSessionId: child.id });

    registerFlockctlChildNode({
      parentSessionId: ownerSessionAvailable(job.ownerSessionId)
        ? job.ownerSessionId
        : undefined,
      sessionId: child.id,
      role: "worker",
      harnessId,
      displayName: `cron: ${job.name}`,
      projectId,
      modelId,
      effort: job.effort,
      fast: job.fastMode,
      personaId: job.agentId,
      task: prompt.slice(0, 200),
    });

    const accepted = acceptFirstSend(
      child.id,
      createDeferredQueuedMessagePayload({
        text: prompt,
        persona: job.agentId
          ? { kind: "persona", id: job.agentId }
          : { kind: "inherit" },
        sendOptions: flockctlCrossSessionSendOptions({
          senderLabel: `cron: ${job.name}`,
          deliveryId: `cron:${job.id}:${runId}`,
        }),
      }),
      { project, queueReady: true },
    );

    if (!accepted.accepted) {
      finalizeRun(
        job.id,
        runId,
        {
          state: "failed",
          childSessionId: child.id,
          summary: "Scheduled session could not accept its prompt.",
        },
        manual,
      );
      return;
    }

    await awaitIsolatedSessionCompletion(job.id, runId, child.id, manual);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    finalizeRun(job.id, runId, { state: "failed", summary: message }, manual);
  }
}

function awaitIsolatedSessionCompletion(
  jobId: string,
  runId: string,
  childSessionId: string,
  manual: boolean,
): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (
      state: "completed" | "failed" | "stopped",
      summary: string,
    ) => {
      if (settled) return;
      settled = true;
      isolatedRunCleanups.delete(runId);
      clearTimeout(timeout);
      unsubscribeGraph();
      unsubscribeChat();
      finalizeRun(jobId, runId, { state, childSessionId, summary }, manual);
      resolve();
    };

    const readAssistantSummary = (): string => {
      const messages =
        useChatStore.getState().messagesBySession[childSessionId] ?? [];
      const reply = messages.findLast((msg) => msg.role === "assistant");
      if (!reply) return "Completed.";
      const text = getTextContent(reply).trim();
      return text ? text.slice(0, 240) : "Completed.";
    };

    const inspect = () => {
      const node = useConductorGraphStore.getState().getNode(childSessionId);
      if (node) {
        if (node.status === "completed") {
          finish("completed", readAssistantSummary());
          return;
        }
        if (node.status === "failed") {
          finish("failed", node.stopReason ?? "Scheduled run failed.");
          return;
        }
        if (node.status === "cancelled") {
          finish("stopped", "Cancelled.");
          return;
        }
      }
      const chatState =
        useChatStore.getState().sessionStateById[childSessionId]?.chatState;
      const messages =
        useChatStore.getState().messagesBySession[childSessionId] ?? [];
      const hasAssistant = messages.some((msg) => msg.role === "assistant");
      if (chatState === "idle" && hasAssistant) {
        const last = messages.findLast((msg) => msg.role === "assistant");
        const errored = last?.metadata?.completionStatus === "error";
        finish(
          errored ? "failed" : "completed",
          errored
            ? (last?.metadata?.failureReason ?? "Scheduled run failed.")
            : readAssistantSummary(),
        );
      }
    };

    const unsubscribeGraph = useConductorGraphStore.subscribe(inspect);
    const unsubscribeChat = useChatStore.subscribe(inspect);
    const timeout = setTimeout(() => {
      finish("failed", "Isolated cron session timed out after 30 minutes.");
    }, ISOLATED_RUN_TIMEOUT_MS);

    isolatedRunCleanups.set(runId, () => {
      finish("stopped", "Cancelled.");
    });
    inspect();
  });
}

export async function executeCronJob(
  jobId: string,
  options: { manual?: boolean } = {},
): Promise<CronJob | undefined> {
  const manual = options.manual === true;
  const job = getCronJob(jobId);
  if (!job) return undefined;
  if (inFlightJobIds.has(jobId) || isCronJobRunning(job)) {
    throw new Error(`Cron job "${job.name}" is already running.`);
  }
  inFlightJobIds.add(jobId);
  try {
    if (
      job.mode === "command" &&
      (job.createdBySessionId ||
        !(await cronCommandApproved(job).catch(() => false)))
    ) {
      return pauseCronJob(
        job.id,
        "Shell job requires operator review. Review and resume to approve.",
      );
    }
    if (
      job.mode === "prompt" &&
      job.createdBySessionId &&
      (!isInSessionTree(job.ownerSessionId, job.createdBySessionId) ||
        !isInSessionTree(
          job.targetSessionId ?? job.ownerSessionId,
          job.createdBySessionId,
        ))
    ) {
      return pauseCronJob(job.id, "The creator no longer controls this chat.");
    }
    if (getCronJob(job.id) !== job) return undefined;
    if (!manual && job.mode === "cleanup") automaticCleanupJobId = jobId;
    const runId = crypto.randomUUID();
    const startedAt = Date.now();
    const nextWhileRunning =
      !manual && job.status === "active"
        ? computeNextCronRun(job, startedAt)
        : job.nextRunAt;

    appendCronRun(
      jobId,
      {
        runId,
        startedAt,
        state: "running",
        ...(manual ? { manual: true } : {}),
      },
      { nextRunAt: nextWhileRunning },
      startedAt,
    );

    const fresh = getCronJob(jobId);
    if (!fresh) return undefined;
    if (fresh.mode === "cleanup") {
      try {
        const { archiveFinishedChildren } = await import(
          "./archiveFinishedChildren"
        );
        const archived = await archiveFinishedChildren(fresh, () => {
          const current = getCronJob(jobId);
          return (
            !!current && current.status === "active" && !isJobHeld(current)
          );
        });
        finalizeRun(
          jobId,
          runId,
          {
            state:
              getCronJob(jobId)?.status === "active" ? "completed" : "stopped",
            summary: `Archived ${archived} finished child chats.`,
          },
          manual,
        );
      } catch (error) {
        finalizeRun(
          jobId,
          runId,
          { state: "failed", summary: String(error) },
          manual,
        );
      }
    } else if (fresh.mode === "command") {
      await executeCommandMode(fresh, runId, manual);
    } else {
      await executePromptMode(fresh, runId, manual);
    }
    return getCronJob(jobId);
  } finally {
    inFlightJobIds.delete(jobId);
    if (automaticCleanupJobId === jobId) automaticCleanupJobId = null;
    scheduleNextWake();
  }
}

export async function createCronJob(
  input: CreateCronJobInput,
  requestId?: string,
): Promise<CronJob> {
  const id = crypto.randomUUID();
  if (input.mode === "command") {
    if (input.createdBySessionId)
      throw new Error("Only the operator can approve shell jobs.");
    const cwd =
      input.cwd?.trim() ||
      useChatSessionStore.getState().getSession(input.ownerSessionId)
        ?.workingDir;
    input = { ...input, cwd: cwd ?? undefined, command: input.command?.trim() };
    await approveCronCommand(commandApproval({ ...input, id }), requestId);
  }
  const job = createCronJobRecord(input, Date.now(), id);
  scheduleNextWake();
  return job;
}

export function pauseCronJob(
  jobId: string,
  reason = "Paused.",
): CronJob | undefined {
  const job = getCronJob(jobId);
  if (!job || job.status !== "active") return job;
  const updated = patchCronJob(jobId, {
    status: "paused",
    nextRunAt: null,
    pausedReason: reason,
  });
  scheduleNextWake();
  return updated;
}

export async function resumeCronJob(
  jobId: string,
  now = Date.now(),
  requestId?: string,
): Promise<CronJob | undefined> {
  const job = getCronJob(jobId);
  if (!job || job.status !== "paused") return job;
  if (job.mode === "command") {
    await approveCronCommand(commandApproval(job), requestId);
    if (getCronJob(jobId) !== job)
      throw new Error("Job changed during approval.");
  }
  const next = computeNextCronRun(job, now);
  if (next === null && job.scheduleKind !== "once") {
    throw new Error(`Cron job "${job.name}" has no future run time.`);
  }
  const updated = patchCronJob(
    jobId,
    {
      status: "active",
      ...(job.mode === "command" ? { createdBySessionId: undefined } : {}),
      consecutiveFailures: 0,
      pausedReason: undefined,
      nextRunAt: next ?? now,
    },
    now,
  );
  scheduleNextWake();
  return updated;
}

export async function stopCronJob(
  jobId: string,
  reason = "Stopped.",
): Promise<CronJob | undefined> {
  const job = getCronJob(jobId);
  if (!job) return undefined;
  const live = activeCronRun(job);
  const updated = patchCronJob(jobId, {
    status: "stopped",
    nextRunAt: null,
    pausedReason: reason,
  });
  if (live) {
    if (job.mode === "command") {
      await cancelCronCommand(live.runId).catch(() => false);
    } else {
      if (live.childSessionId) {
        await stopOrchestratorSession(live.childSessionId, reason).catch(
          () => {},
        );
      }
      isolatedRunCleanups.get(live.runId)?.();
    }
  }
  scheduleNextWake();
  return updated;
}

/**
 * When a chat is deleted, its cron jobs stop. When a subagent chat is archived,
 * standing active/paused cron jobs transfer up to its live root conductor so
 * archiving finished workers never silently kills scheduled maintenance.
 */
export function handleSessionClosedForCron(
  sessionId: string,
  mode: "deleted" | "archived",
): void {
  const jobs = Object.values(getCronJobs()).filter(
    (job) => job.ownerSessionId === sessionId,
  );
  if (jobs.length === 0) return;

  if (mode === "archived") {
    const node = useConductorGraphStore.getState().getNode(sessionId);
    const parentTarget =
      node?.rootConductorId && ownerSessionAvailable(node.rootConductorId)
        ? node.rootConductorId
        : node?.parentSessionId && ownerSessionAvailable(node.parentSessionId)
          ? node.parentSessionId
          : null;
    if (parentTarget && parentTarget !== sessionId) {
      for (const job of jobs) {
        if (job.mode === "cleanup") {
          void stopCronJob(job.id, "Owning chat was archived.");
          continue;
        }
        if (job.status === "active" || job.status === "paused") {
          patchCronJob(job.id, {
            ownerSessionId: parentTarget,
            ...(job.mode === "command"
              ? {
                  status: "paused",
                  nextRunAt: null,
                  pausedReason:
                    "The owner changed. Review the shell job before resuming.",
                }
              : {}),
          });
        }
      }
      return;
    }
  }

  for (const job of jobs) {
    void stopCronJob(
      job.id,
      mode === "deleted"
        ? "Owning chat was deleted."
        : "Owning chat was archived.",
    );
  }
  if (mode === "deleted") {
    removeCronJobsForSession(sessionId);
  }
}

export async function restoreAndStartCronScheduler(
  now = Date.now(),
): Promise<void> {
  await hydrateCronStore(now);
  for (const job of Object.values(getCronJobs())) {
    const interrupted = job.runs.filter((run) => run.state === "running");
    for (const run of interrupted) {
      updateCronRun(
        job.id,
        run.runId,
        {
          state: "interrupted",
          endedAt: now,
          summary: "Flock restarted while this run was in progress.",
        },
        {},
        now,
      );
    }
    if (job.status === "active") {
      if (job.expiresAt !== undefined && job.expiresAt <= now) {
        patchCronJob(
          job.id,
          {
            status: "completed",
            nextRunAt: null,
            pausedReason: "Schedule expired.",
          },
          now,
        );
      } else if (job.mode === "cleanup" && interrupted.length) {
        patchCronJob(job.id, { nextRunAt: now }, now);
      } else if (job.nextRunAt === null) {
        const next = computeNextCronRun(job, now);
        patchCronJob(job.id, { nextRunAt: next }, now);
      }
    }
  }

  if (!schedulerStarted) {
    schedulerStarted = true;
    const unsubCron = useCronStore.subscribe(() => {
      scheduleNextWake();
    });
    const unsubWaves = subscribeWaveEngineState(() => {
      tickCronJobs();
      scheduleNextWake();
    });
    let cancelled = false;
    let stopHistory: (() => void) | undefined;
    void import("./childCleanupHistory")
      .then(({ startChildCleanupHistory }) => {
        if (!cancelled) stopHistory = startChildCleanupHistory();
      })
      .catch((error) =>
        console.error("Failed to start historical child cleanup:", error),
      );
    stopSubscriptions = () => {
      cancelled = true;
      stopHistory?.();
      unsubCron();
      unsubWaves();
    };
  }
  tickCronJobs(now);
  scheduleNextWake();
}

export function stopCronSchedulerForTests(): void {
  schedulerStarted = false;
  if (schedulerTimer !== null) {
    clearTimeout(schedulerTimer);
    schedulerTimer = null;
  }
  stopSubscriptions?.();
  stopSubscriptions = null;
  inFlightJobIds.clear();
  automaticCleanupJobId = null;
  for (const cleanup of isolatedRunCleanups.values()) cleanup();
  isolatedRunCleanups.clear();
}
