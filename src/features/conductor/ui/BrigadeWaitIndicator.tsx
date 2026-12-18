import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { IconChevronRight } from "@tabler/icons-react";
import { Clock } from "lucide-react";
import { useReducedMotion } from "motion/react";

import { useRunningClock } from "@/features/chat/hooks/useRunningClock";
import {
  type PendingWakeup,
  type TaskLane,
  fitTimelineSpan,
} from "@/features/chat/lib/backgroundTaskLanes";
import {
  TaskTimelineAxis,
  TaskTimelineTrack,
  clockTime,
  taskTime,
} from "@/features/chat/ui/BackgroundTaskTimeline";
import { useWorkingIndicatorAnimationPreference } from "@/shared/preferences/workingIndicatorAnimationPreference";
import { isSessionRunning } from "@/features/chat/lib/sessionActivity";
import { cn } from "@/shared/lib/cn";
import type { ChatState } from "@/shared/types/chat";
import { Button } from "@/shared/ui/button";
import { ActiveChatPulseDot } from "@/shared/ui/SessionActivityIndicator";

import { buildAgentForest, flattenAgentForest } from "../agentTree";
import {
  type CronJob,
  isCronJobRunning,
  isCronJobVisibleInTray,
} from "@/features/cron/cronTypes";
import { isMonitorJobLive, type MonitorJob } from "../monitorJobs";
import { brigadeWaitIndicator } from "../brigadeActivity";
import {
  isConductorSession,
  useConductorGraphStore,
} from "../conductorGraphStore";
import {
  conductorHeld,
  setConductorHold,
  subscribeToConductorHolds,
} from "../conductorHold";
import { useConductorTranscript } from "../ConductorTranscriptContext";
import type { SessionNode } from "../types";
import {
  isPokeInFlight,
  pokeSessionForInterimSummary,
  subscribeToPokeState,
} from "../wavePoke";
import { OPERATOR_STOP_REASON, stopWaveByOperator } from "../waveStop";
import { getWaveEngineState } from "../waveStore";
import { isWaveLive } from "../waveVerdict";
import type { WavePhase } from "../waveEngine";
import { AgentTreeView } from "./AgentTreeView";
import { stopOrchestratorSession } from "../orchestratorControls";
import { useBrigadeChipSummary } from "./useBrigadeChipSummary";
import { CronJobList, cronJobLanes } from "./CronJobList";
import { MonitorJobList, monitorJobLanes } from "./MonitorJobList";

/**
 * The words after an agent's name in the tree: the same live summary its
 * chip under the plan carries, so the two surfaces never disagree about what
 * a worker is doing or why it stopped.
 */
function AgentTreeDetail({ node }: { node: SessionNode }) {
  const report = useConductorGraphStore((state) =>
    node.runId ? state.reportsByRunId[node.runId] : undefined,
  );
  const live = useBrigadeChipSummary(node, report);
  const text = live.reasonLabel ?? live.summaryLabel;
  if (!text) return null;
  return (
    <span
      data-testid="agent-tree-detail"
      className={cn(
        live.reasonLabel && live.status === "failed" && "text-destructive",
      )}
    >
      · {text}
    </span>
  );
}

/**
 * Persistent "this chat is waiting on external work" line above the composer,
 * plus the poke that asks it for an interim summary.
 *
 * The poke was deliberately withheld in 1d: until the wave engine landed, any
 * message into a conductor chat was intercepted by the auto-spawn heuristic and
 * started a second brigade instead of asking about the first. That hook is
 * gone, so the button is safe and lives here — next to the line that tells the
 * operator there is something to be impatient about.
 *
 * The in-flight flag is read from `wavePoke.ts` rather than held as component
 * state: this indicator unmounts the moment the poke lands (the session goes
 * from idle to running, and the line is idle-only), so local state would be a
 * guard that disappears exactly when it matters.
 */
/**
 * The line for a live wave with no working children, per phase.
 *
 * `running` is not here: a running wave with no working child is a wave whose
 * steps are spawning, which is the one live phase that is genuinely about to
 * have children to count.
 */
function waveWaitLabelKey(phase: WavePhase): string | null {
  switch (phase) {
    case "running":
      return "conductor.wave.spawning";
    case "digestPending":
      return "conductor.wave.digestPending";
    case "dispatchingDigest":
      return "conductor.wave.dispatchingDigest";
    case "awaitingVerdict":
      return "conductor.wave.awaitingVerdict";
    default:
      return null;
  }
}

const NO_JOBS: readonly MonitorJob[] = [];
const NO_CRON_JOBS: readonly CronJob[] = [];

/**
 * What the operator last chose for each list above a chat's composer, kept
 * while the app runs: opening an agent's chat from the list and coming back
 * must not fold the list again.
 */
const listChoices = new Map<string, boolean>();

/** Whether a list is open: what the operator chose for it, or its default. */
function useListOpen(
  key: string | undefined,
  openByDefault: boolean,
): [boolean, (open: boolean) => void] {
  // The choice is held with the key it was made for: one indicator serves
  // whichever chat is on screen.
  const [choice, setChoice] = useState<{
    key: string | undefined;
    open: boolean;
  }>();
  const chosen =
    choice && choice.key === key
      ? choice.open
      : key
        ? listChoices.get(key)
        : undefined;
  const setOpen = useCallback(
    (open: boolean) => {
      if (key) listChoices.set(key, open);
      setChoice({ key, open });
    },
    [key],
  );
  return [chosen ?? openByDefault, setOpen];
}

/** The mark on a count line that says it opens onto a list. */
function ListChevron({ open }: { open: boolean }) {
  return (
    <IconChevronRight
      aria-hidden
      className={cn(
        "size-3 shrink-0 transition-transform",
        open && "rotate-90",
      )}
    />
  );
}

function agentLane(node: SessionNode): TaskLane {
  const state =
    node.status === "starting"
      ? "running"
      : node.status === "waiting"
        ? "paused"
        : node.status === "cancelled"
          ? "stopped"
          : node.status;
  return {
    key: node.sessionId,
    kind: "agent",
    blocks: [
      {
        agentTurn: false,
        task: {
          id: node.sessionId,
          name: node.displayName,
          state,
          startedAt: node.createdAt,
          endedAt: node.finishedAt,
        },
      },
    ],
  };
}

/** One clock and axis across both disclosures, mounted only while open. */
function BrigadeTimeline({
  nodes,
  jobs,
  cronJobs,
  showAgents,
  onOpen,
}: {
  nodes: readonly SessionNode[];
  jobs: readonly MonitorJob[];
  cronJobs: readonly CronJob[];
  showAgents: boolean;
  onOpen?: (sessionId: string) => void;
}) {
  const { t } = useTranslation("chat");
  const now = useRunningClock(true);
  const reducedMotion = useReducedMotion();
  const animationPreference = useWorkingIndicatorAnimationPreference();
  const jobLanes = useMemo(() => monitorJobLanes(jobs), [jobs]);
  const scheduledLanes = useMemo(
    () => cronJobLanes(cronJobs, now),
    [cronJobs, now],
  );
  const forest = useMemo(() => {
    if (!showAgents) return [];
    const byId: Record<string, SessionNode> = {};
    for (const node of nodes) byId[node.sessionId] = node;
    return buildAgentForest(byId, { include: "live" });
  }, [nodes, showAgents]);
  const agents = useMemo(
    () =>
      Object.fromEntries(
        flattenAgentForest(forest).map(({ node }) => [
          node.sessionId,
          agentLane(node),
        ]),
      ),
    [forest],
  );
  const minimumSpan = scheduledLanes.length > 0 ? 60 * 60_000 : 5 * 60_000;
  const span = fitTimelineSpan(
    [...jobLanes, ...scheduledLanes, ...Object.values(agents)],
    now,
    minimumSpan,
  );
  // Size from the whole timeline so indentation never shifts a child's clock.
  const trackClass = "w-[56cqw] min-w-0 shrink-0 @max-[26rem]:w-[44cqw]";
  const track = (
    lane: TaskLane,
    owner?: string,
    open?: (id: string | null) => void,
    status?: string,
    wakeup?: PendingWakeup | null,
    selectedId?: string | null,
  ) => (
    <div className={trackClass}>
      <TaskTimelineTrack
        lane={lane}
        now={now}
        span={span}
        wakeup={wakeup}
        selectedId={selectedId}
        animated={animationPreference.enabled && !reducedMotion}
        onSelect={open}
        describe={(_, { task }) =>
          lane.kind === "cron"
            ? [
                task.name,
                owner,
                task.startedAt !== undefined ? clockTime(task.startedAt) : null,
                t(`backgroundTasks.${task.state}`),
                taskTime(task, now),
                task.summary,
              ]
                .filter(Boolean)
                .join(" · ")
            : [
                task.name,
                owner,
                status ?? t(`backgroundTasks.${task.state}`),
                taskTime(task, now),
              ]
                .filter(Boolean)
                .join(" · ")
        }
      />
    </div>
  );
  return (
    <div
      data-testid="brigade-wait-lists"
      aria-live="off"
      className="@container mt-0.5 max-h-[min(40vh,15rem)] overflow-y-auto overscroll-contain"
    >
      <div className="flex justify-end">
        <div className={cn("@container", trackClass)}>
          <TaskTimelineAxis now={now} span={span} />
        </div>
      </div>
      <MonitorJobList
        lanes={jobLanes}
        now={now}
        agentName={(owner) =>
          nodes.find((node) => node.sessionId === owner)?.displayName
        }
        onOpenOwner={onOpen}
        renderTrack={track}
      />
      <CronJobList
        lanes={scheduledLanes}
        now={now}
        agentName={(owner) =>
          nodes.find((node) => node.sessionId === owner)?.displayName
        }
        onOpenOwner={onOpen}
        renderTrack={track}
      />
      {showAgents && onOpen ? (
        <AgentTreeView
          forest={forest}
          onOpen={onOpen}
          onStop={(childSessionId) => {
            void stopOrchestratorSession(childSessionId, OPERATOR_STOP_REASON);
          }}
          renderDetail={(node) => <AgentTreeDetail node={node} />}
          renderTrack={(node) =>
            track(
              agents[node.sessionId],
              undefined,
              () => onOpen(node.sessionId),
              t(`conductor.status.${node.status}`),
            )
          }
        />
      ) : null}
    </div>
  );
}

export function BrigadeWaitIndicator({
  chatState,
  nodes,
  jobs = NO_JOBS,
  cronJobs = NO_CRON_JOBS,
  sessionId,
  className,
}: {
  chatState: ChatState;
  nodes: readonly SessionNode[];
  /**
   * The `flock-monitor` jobs this chat and its agents own, including past runs. A chat
   * that started a job and ended its turn is waiting on it exactly as one
   * waiting on its agents is, and the line says so with the jobs listed.
   */
  jobs?: readonly MonitorJob[];
  /** Built-in Flock cron jobs owned by this chat or its descendants. */
  cronJobs?: readonly CronJob[];
  /** Session the poke is sent to. Omit and no poke is offered. */
  sessionId?: string;
  className?: string;
}) {
  const { t } = useTranslation("chat");
  const { visible, workingCount } = brigadeWaitIndicator({
    chatState,
    children: nodes,
  });
  const liveJobs = useMemo(() => jobs.filter(isMonitorJobLive), [jobs]);
  const visibleCronJobs = useMemo(
    () => cronJobs.filter(isCronJobVisibleInTray),
    [cronJobs],
  );
  const monitorJobsVisible =
    liveJobs.length > 0 && !isSessionRunning(chatState);
  const jobsVisible = monitorJobsVisible || visibleCronJobs.length > 0;
  const anyJobRunning =
    monitorJobsVisible || visibleCronJobs.some(isCronJobRunning);
  const { onOpenChild } = useConductorTranscript();
  // The agents start folded into their count line: a brigade of twenty drawn
  // above the composer left no room for the conversation it works for. The
  // line still counts them, and one click lists them.
  const [treeOpen, setTreeOpen] = useListOpen(
    sessionId && `${sessionId}:agents`,
    false,
  );
  const [jobsOpen, setJobsOpen] = useListOpen(
    sessionId && `${sessionId}:jobs`,
    true,
  );
  const pokePending = useSyncExternalStore(
    subscribeToPokeState,
    () => (sessionId ? isPokeInFlight(sessionId) : false),
    () => false,
  );
  // The stop control (5b) targets THE WAVE, not one child, and it is offered
  // for every live phase rather than only `running`. A wave waiting on a
  // digest or a verdict holds this conductor's only wave slot — every later
  // plan it makes is refused while that lasts — so those are exactly the
  // states an operator needs a lever for. It is NOT conditioned on the
  // conductor being idle: a conductor mid-answer while five workers edit the
  // folder is exactly when an operator reaches for stop. Read at render time:
  // the wave store has no subscriptions, but everything that changes this
  // answer also patches the graph or the chat store, which re-renders here.
  const liveWave = sessionId
    ? getWaveEngineState().waves.find(
        (wave) => wave.conductorSessionId === sessionId && isWaveLive(wave),
      )
    : undefined;
  // A wave past `running` has no working children, so the count line above is
  // hidden and this indicator used to render nothing at all — the one state
  // where the loop can wedge was the one state with no controls in it.
  //
  // The line says what the wave is actually doing. One "waiting for the
  // verdict" label for every live phase was wrong in two of them: during
  // `spawning` the wave is still creating its children and during
  // `digestPending` it is building the digest, neither of which is waiting on
  // the conductor. And nothing is waited on while the conductor itself is
  // streaming — that is the answer arriving.
  const waveWaitLabel =
    liveWave && !visible && !isSessionRunning(chatState)
      ? waveWaitLabelKey(liveWave.phase)
      : null;

  // The operator's hold on this conductor's new work. Offered where there
  // is work to hold back from, and shown for as long as it is on: a hold
  // nobody can see is one nobody lifts.
  const held = useSyncExternalStore(
    subscribeToConductorHolds,
    () => conductorHeld(sessionId),
    () => false,
  );
  const holdable = Boolean(sessionId) && isConductorSession(sessionId);

  const brigadeLine =
    visible || Boolean(waveWaitLabel) || Boolean(liveWave) || held;
  if (!brigadeLine && !jobsVisible) return null;

  const showJobs = jobsVisible && jobsOpen;
  const showAgents = visible && treeOpen && Boolean(onOpenChild);

  return (
    <div
      aria-live="polite"
      className={cn("min-w-0 px-1 pb-1.5", className)}
      data-testid="brigade-wait-indicator"
      role="status"
    >
      {brigadeLine ? (
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <ActiveChatPulseDot className="shrink-0" />
          {/* The count is the disclosure. Every agent it is counting is one row
          below, at its own depth, and every row opens that agent's chat —
          which is what the line claiming they exist owes the operator. */}
          {visible ? (
            <button
              type="button"
              data-testid="brigade-wait-toggle"
              aria-expanded={treeOpen}
              onClick={() => setTreeOpen(!treeOpen)}
              className="flex min-w-0 items-center gap-1 text-left underline-offset-2 hover:text-foreground hover:underline"
            >
              <span className="min-w-0 truncate">
                {t("conductor.waitingOnChildren", { count: workingCount })}
              </span>
              {onOpenChild ? <ListChevron open={treeOpen} /> : null}
            </button>
          ) : waveWaitLabel ? (
            <span className="min-w-0 truncate">{t(waveWaitLabel)}</span>
          ) : held ? (
            <span className="min-w-0 truncate" data-testid="brigade-hold-label">
              {t("conductor.hold.label")}
            </span>
          ) : null}
          {sessionId && visible ? (
            <Button
              type="button"
              variant="ghost"
              size="xxs"
              className="shrink-0"
              data-testid="brigade-poke-button"
              disabled={pokePending}
              onClick={() => pokeSessionForInterimSummary(sessionId)}
            >
              {pokePending
                ? t("conductor.poke.pending")
                : t("conductor.poke.ask")}
            </Button>
          ) : null}
          {sessionId && holdable && (held || brigadeLine) ? (
            <Button
              type="button"
              variant="ghost"
              size="xxs"
              className="shrink-0"
              data-testid="brigade-hold-button"
              aria-pressed={held}
              title={t(
                held ? "conductor.hold.liftHint" : "conductor.hold.setHint",
              )}
              onClick={() => setConductorHold(sessionId, !held)}
            >
              {t(held ? "conductor.hold.lift" : "conductor.hold.set")}
            </Button>
          ) : null}
          {sessionId && liveWave ? (
            <Button
              type="button"
              variant="ghost"
              size="xxs"
              destructive
              className="shrink-0"
              data-testid="brigade-stop-wave-button"
              onClick={() => stopWaveByOperator(sessionId, liveWave.waveId)}
            >
              {t("conductor.wave.stop")}
            </Button>
          ) : null}
        </div>
      ) : null}
      {jobsVisible ? (
        <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          {anyJobRunning ? (
            <ActiveChatPulseDot className="shrink-0" />
          ) : (
            <Clock aria-hidden="true" className="size-3 shrink-0" />
          )}
          <button
            type="button"
            data-testid="monitor-job-toggle"
            aria-expanded={jobsOpen}
            onClick={() => setJobsOpen(!jobsOpen)}
            className="flex min-w-0 items-center gap-1 text-left underline-offset-2 hover:text-foreground hover:underline"
          >
            <span className="min-w-0 truncate">
              {monitorJobsVisible && visibleCronJobs.length > 0
                ? t("conductor.jobs.waitingWithScheduled", {
                    count: liveJobs.length,
                    scheduled: visibleCronJobs.length,
                  })
                : monitorJobsVisible
                  ? t("conductor.jobs.waiting", { count: liveJobs.length })
                  : t("conductor.jobs.scheduled", {
                      count: visibleCronJobs.length,
                    })}
            </span>
            <ListChevron open={jobsOpen} />
          </button>
        </div>
      ) : null}
      {showJobs || showAgents ? (
        <BrigadeTimeline
          nodes={nodes}
          jobs={showJobs && monitorJobsVisible ? liveJobs : NO_JOBS}
          cronJobs={showJobs ? visibleCronJobs : NO_CRON_JOBS}
          showAgents={showAgents}
          onOpen={
            onOpenChild ? (id) => onOpenChild(id, "openInTab") : undefined
          }
        />
      ) : null}
    </div>
  );
}
