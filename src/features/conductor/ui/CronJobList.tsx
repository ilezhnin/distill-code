import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  CirclePause,
  CircleStop,
  Clock,
  FolderOpen,
  Play,
  X,
} from "lucide-react";

import type {
  PendingWakeup,
  TaskLane,
} from "@/features/chat/lib/backgroundTaskLanes";
import {
  StateIcon,
  clockTime,
  timeUntil,
} from "@/features/chat/ui/BackgroundTaskTimeline";
import {
  executeCronJob,
  pauseCronJob,
  resumeCronJob,
  stopCronJob,
} from "@/features/cron/cronRuntime";
import {
  type CronJob,
  activeCronRun,
  isCronJobRunning,
} from "@/features/cron/cronTypes";
import { i18n } from "@/shared/i18n";
import { cn } from "@/shared/lib/cn";
import { revealInFileManager } from "@/shared/lib/fileManager";
import { Button } from "@/shared/ui/button";
import { Spinner } from "@/shared/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/tooltip";

import { formatRunDuration } from "../brigadeChipSummary";

export interface CronJobLane extends TaskLane {
  job: CronJob;
  nextWakeup: PendingWakeup | null;
}

export function cronJobLanes(
  jobs: readonly CronJob[],
  now: number,
): CronJobLane[] {
  return jobs.map((source) => {
    const job =
      source.mode === "cleanup"
        ? { ...source, name: i18n.t("chat:conductor.cron.cleanupName") }
        : source;
    return {
      key: `cron:${job.id}`,
      job,
      kind: "cron",
      title: job.name,
      nextWakeup:
        job.status === "active" && job.nextRunAt !== null && job.nextRunAt > now
          ? { at: job.nextRunAt, reason: job.schedule }
          : null,
      blocks: job.runs.map((run) => ({
        agentTurn: job.mode === "prompt",
        task: {
          id: run.runId,
          name: job.name,
          state: run.state,
          startedAt: run.startedAt,
          ...(run.endedAt !== undefined ? { endedAt: run.endedAt } : {}),
          ...(run.summary ? { summary: run.summary } : {}),
          ...(run.logPath ? { outputFilePath: run.logPath } : {}),
        },
      })),
    };
  });
}

function shortAge(ms: number): string {
  const text = formatRunDuration(Math.max(0, ms));
  return ms >= 60_000 ? text.replace(/ \d+s$/, "") : text;
}

function formatRunElapsed(
  startedAt: number,
  endedAt: number | undefined,
  now: number,
): string {
  const ms = Math.max(0, (endedAt ?? now) - startedAt);
  return ms >= 1000 ? formatRunDuration(ms) : `${Math.round(ms)}ms`;
}

export function CronJobList({
  lanes,
  now,
  agentName,
  onOpenOwner,
  renderTrack,
}: {
  lanes: readonly CronJobLane[];
  now: number;
  agentName: (sessionId: string) => string | undefined;
  onOpenOwner?: (sessionId: string) => void;
  renderTrack: (
    lane: TaskLane,
    owner?: string,
    onSelect?: (id: string | null) => void,
    status?: string,
    wakeup?: PendingWakeup | null,
    selectedId?: string | null,
  ) => ReactNode;
}) {
  const { t } = useTranslation("chat");
  const [selected, setSelected] = useState<{
    jobId: string;
    runId: string | null;
  } | null>(null);
  // A pending approval has no refusal message yet.
  const [resumeErrors, setResumeErrors] = useState<
    Record<string, string | null>
  >({});

  async function resume(jobId: string) {
    setResumeErrors((errors) => ({ ...errors, [jobId]: null }));
    try {
      await resumeCronJob(jobId);
      setResumeErrors(({ [jobId]: _, ...rest }) => rest);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setResumeErrors((errors) => ({ ...errors, [jobId]: message }));
    }
  }

  if (lanes.length === 0) return null;

  const modeLabels = {
    command: t("conductor.cron.modeCommand"),
    prompt: t("conductor.cron.modePrompt"),
    cleanup: t("conductor.cron.modeCleanup"),
  };
  const selectedLane = lanes.find((lane) => lane.job.id === selected?.jobId);
  const selectedJob = selectedLane?.job;
  const activeRun = selectedJob
    ? ((selected?.runId
        ? selectedJob.runs.find((run) => run.runId === selected.runId)
        : undefined) ?? selectedJob.runs.at(-1))
    : undefined;
  const recentRuns = selectedJob
    ? [...selectedJob.runs].reverse().slice(0, 20)
    : [];

  return (
    <div data-testid="cron-job-section">
      <ul className="min-w-0" data-testid="cron-job-list">
        {lanes.map((lane) => {
          const { job } = lane;
          const liveRun = activeCronRun(job);
          const running = isCronJobRunning(job);
          const paused = job.status === "paused";
          const ownerName = agentName(job.ownerSessionId);
          const statusText =
            running && liveRun
              ? t("conductor.jobs.running", {
                  duration: shortAge(now - liveRun.startedAt),
                })
              : paused
                ? t("conductor.cron.paused")
                : lane.nextWakeup
                  ? t("conductor.cron.nextIn", {
                      time: timeUntil(lane.nextWakeup.at, now),
                    })
                  : t("conductor.cron.waiting");

          const facts = [
            job.schedule,
            modeLabels[job.mode],
            statusText,
            t("conductor.cron.runCount", { count: job.runCount }),
            paused && job.pausedReason ? job.pausedReason : null,
          ]
            .filter(Boolean)
            .join(" · ");

          return (
            <li
              key={lane.key}
              className={cn(
                "flex min-w-0 items-center gap-3 text-xs text-muted-foreground",
                paused && resumeErrors[job.id] && "flex-wrap",
              )}
              data-testid="cron-job-row"
              data-cron-id={job.id}
              data-cron-status={job.status}
            >
              <div className="flex h-7 min-w-0 flex-1 items-center gap-1.5 pl-4">
                <span className="flex size-3.5 shrink-0 items-center justify-center">
                  {running ? (
                    <Spinner decorative className="size-3" />
                  ) : paused ? (
                    <CirclePause
                      aria-hidden="true"
                      className="size-3.5 text-warning"
                    />
                  ) : (
                    <Clock
                      aria-hidden="true"
                      className="size-3.5 text-muted-foreground"
                    />
                  )}
                </span>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      className={cn(
                        "min-w-0 flex-1 truncate text-left font-medium underline-offset-2 hover:text-foreground hover:underline",
                        paused ? "text-muted-foreground" : "text-foreground",
                      )}
                      onClick={() =>
                        setSelected((current) =>
                          current?.jobId === job.id
                            ? null
                            : {
                                jobId: job.id,
                                runId: job.runs.at(-1)?.runId ?? null,
                              },
                        )
                      }
                    >
                      {job.name}
                    </button>
                  </TooltipTrigger>
                  <TooltipContent
                    className="max-w-xs wrap-anywhere text-left"
                    pointerEvents="none"
                  >
                    <span className="block font-medium">{job.name}</span>
                    {ownerName && <span className="block">{ownerName}</span>}
                    <span className="block">{facts}</span>
                    {lane.nextWakeup && (
                      <span className="block">
                        {t("backgroundTasks.nextAt", {
                          time: clockTime(lane.nextWakeup.at),
                        })}
                      </span>
                    )}
                  </TooltipContent>
                </Tooltip>
                <span className="shrink-0 text-[11px] tabular-nums">
                  {statusText}
                </span>
                <div className="flex shrink-0 items-center gap-0.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xxs"
                    data-testid="cron-job-toggle-pause"
                    disabled={resumeErrors[job.id] === null}
                    aria-label={
                      paused
                        ? t("conductor.cron.resumeJob", { name: job.name })
                        : t("conductor.cron.pauseJob", { name: job.name })
                    }
                    title={
                      paused
                        ? t("conductor.cron.resume")
                        : t("conductor.cron.pause")
                    }
                    onClick={() => {
                      if (paused) {
                        void resume(job.id);
                      } else {
                        pauseCronJob(job.id, t("conductor.cron.pausedByUser"));
                      }
                    }}
                  >
                    {paused ? (
                      <Play aria-hidden="true" className="size-3" />
                    ) : (
                      <CirclePause aria-hidden="true" className="size-3" />
                    )}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xxs"
                    destructive
                    data-testid="cron-job-stop"
                    aria-label={t("conductor.cron.stopJob", { name: job.name })}
                    title={t("conductor.cron.stop")}
                    onClick={() => {
                      if (selected?.jobId === job.id) setSelected(null);
                      void stopCronJob(
                        job.id,
                        t("conductor.cron.stoppedByUser"),
                      );
                    }}
                  >
                    <CircleStop aria-hidden="true" className="size-3" />
                  </Button>
                </div>
              </div>
              {renderTrack(
                lane,
                ownerName,
                (runId) =>
                  setSelected((current) =>
                    current?.jobId === job.id && current.runId === runId
                      ? null
                      : {
                          jobId: job.id,
                          runId: runId ?? job.runs.at(-1)?.runId ?? null,
                        },
                  ),
                undefined,
                lane.nextWakeup,
                selected?.jobId === job.id ? selected.runId : null,
              )}
              {paused && resumeErrors[job.id] && (
                <p
                  role="alert"
                  className="basis-full wrap-anywhere text-destructive"
                >
                  {resumeErrors[job.id]}
                </p>
              )}
            </li>
          );
        })}
      </ul>

      {selectedJob ? (
        <div
          className="mt-1 space-y-1 rounded-sm border border-border bg-card/80 px-3 py-2 text-xs"
          data-testid="cron-job-detail"
        >
          <div className="flex items-center gap-2">
            <span className="min-w-0 truncate font-medium text-foreground">
              {selectedJob.name}
            </span>
            <span className="shrink-0 text-muted-foreground">
              {selectedJob.schedule} · {modeLabels[selectedJob.mode]} ·{" "}
              {t("conductor.cron.runCount", { count: selectedJob.runCount })}
            </span>
            <div className="ml-auto flex shrink-0 items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="xxs"
                disabled={isCronJobRunning(selectedJob)}
                onClick={() => {
                  void executeCronJob(selectedJob.id, { manual: true });
                }}
              >
                {t("conductor.cron.runNow")}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-xxs"
                aria-label={t("backgroundTasks.closeDetail")}
                title={t("backgroundTasks.closeDetail")}
                onClick={() => setSelected(null)}
              >
                <X aria-hidden="true" className="size-3" />
              </Button>
            </div>
          </div>
          {selectedJob.mode !== "cleanup" && (
            <p className="truncate font-mono text-[11px] text-muted-foreground">
              {selectedJob.mode === "command"
                ? selectedJob.command
                : selectedJob.prompt}
            </p>
          )}
          {selectedJob.status === "paused" && selectedJob.pausedReason ? (
            <p className="text-warning">{selectedJob.pausedReason}</p>
          ) : null}
          {activeRun ? (
            <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <StateIcon state={activeRun.state} />
                <span className="tabular-nums text-foreground">
                  {clockTime(activeRun.startedAt)}
                </span>
                <span>
                  {t(`backgroundTasks.${activeRun.state}`)} ·{" "}
                  {formatRunElapsed(
                    activeRun.startedAt,
                    activeRun.endedAt,
                    now,
                  )}
                </span>
                {activeRun.summary ? (
                  <span className="truncate">· {activeRun.summary}</span>
                ) : null}
              </span>
              {activeRun.logPath ? (
                <Button
                  type="button"
                  variant="ghost"
                  flush
                  size="xxs"
                  leftIcon={
                    <FolderOpen aria-hidden="true" className="size-3" />
                  }
                  onClick={() => {
                    if (activeRun.logPath) {
                      void revealInFileManager(activeRun.logPath);
                    }
                  }}
                >
                  {t("backgroundTasks.showOutput")}
                </Button>
              ) : null}
              {activeRun.childSessionId && onOpenOwner ? (
                <Button
                  type="button"
                  variant="ghost"
                  flush
                  size="xxs"
                  onClick={() => {
                    if (activeRun.childSessionId) {
                      onOpenOwner(activeRun.childSessionId);
                    }
                  }}
                >
                  {t("conductor.cron.openRunChat")}
                </Button>
              ) : null}
            </div>
          ) : null}
          {recentRuns.length > 1 ? (
            <ul
              className="mt-1 max-h-24 space-y-0.5 overflow-y-auto border-t border-border/60 pt-1"
              aria-label={t("conductor.cron.recentRuns")}
              data-testid="cron-job-runs-list"
            >
              {recentRuns.map((run) => {
                const isSelected = activeRun?.runId === run.runId;
                return (
                  <li key={run.runId}>
                    <button
                      type="button"
                      className={cn(
                        "flex w-full items-center gap-1.5 rounded-xs px-1 py-0.5 text-left text-[11px] hover:bg-muted/60",
                        isSelected
                          ? "bg-muted text-foreground"
                          : "text-muted-foreground",
                      )}
                      onClick={() =>
                        setSelected({ jobId: selectedJob.id, runId: run.runId })
                      }
                    >
                      <StateIcon state={run.state} />
                      <span className="shrink-0 tabular-nums">
                        {clockTime(run.startedAt)}
                      </span>
                      <span className="shrink-0 tabular-nums">
                        {formatRunElapsed(run.startedAt, run.endedAt, now)}
                      </span>
                      <span className="min-w-0 truncate">
                        {run.summary ?? t(`backgroundTasks.${run.state}`)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
