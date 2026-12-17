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
  return jobs.map((job) => ({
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
  }));
}

function shortAge(ms: number): string {
  const text = formatRunDuration(Math.max(0, ms));
  return ms >= 60_000 ? text.replace(/ \d+s$/, "") : text;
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
  ) => ReactNode;
}) {
  const { t } = useTranslation("chat");
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);

  if (lanes.length === 0) return null;

  const selectedLane = lanes.find((lane) => lane.job.id === selectedJobId);
  const selectedJob = selectedLane?.job;
  const selectedLatest = selectedJob?.runs.at(-1);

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
            job.mode === "command"
              ? t("conductor.cron.modeCommand")
              : t("conductor.cron.modePrompt"),
            statusText,
            t("conductor.cron.runCount", { count: job.runCount }),
            paused && job.pausedReason ? job.pausedReason : null,
          ]
            .filter(Boolean)
            .join(" · ");

          return (
            <li
              key={lane.key}
              className="flex min-w-0 items-center gap-3 text-xs text-muted-foreground"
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
                        setSelectedJobId((current) =>
                          current === job.id ? null : job.id,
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
                        resumeCronJob(job.id);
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
                      if (selectedJobId === job.id) setSelectedJobId(null);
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
                () =>
                  setSelectedJobId((current) =>
                    current === job.id ? null : job.id,
                  ),
                statusText,
                lane.nextWakeup,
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
              {selectedJob.schedule} ·{" "}
              {selectedJob.mode === "command"
                ? t("conductor.cron.modeCommand")
                : t("conductor.cron.modePrompt")}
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
                onClick={() => setSelectedJobId(null)}
              >
                <X aria-hidden="true" className="size-3" />
              </Button>
            </div>
          </div>
          <p className="truncate font-mono text-[11px] text-muted-foreground">
            {selectedJob.mode === "command"
              ? selectedJob.command
              : selectedJob.prompt}
          </p>
          {selectedJob.status === "paused" && selectedJob.pausedReason ? (
            <p className="text-warning">{selectedJob.pausedReason}</p>
          ) : null}
          {selectedLatest ? (
            <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
              <span>
                {t("conductor.cron.lastRun", {
                  state: t(`backgroundTasks.${selectedLatest.state}`),
                })}
                {selectedLatest.summary ? ` · ${selectedLatest.summary}` : ""}
              </span>
              {selectedLatest.logPath ? (
                <Button
                  type="button"
                  variant="ghost"
                  flush
                  size="xxs"
                  leftIcon={
                    <FolderOpen aria-hidden="true" className="size-3" />
                  }
                  onClick={() => {
                    if (selectedLatest.logPath) {
                      void revealInFileManager(selectedLatest.logPath);
                    }
                  }}
                >
                  {t("backgroundTasks.showOutput")}
                </Button>
              ) : null}
              {selectedLatest.childSessionId && onOpenOwner ? (
                <Button
                  type="button"
                  variant="ghost"
                  flush
                  size="xxs"
                  onClick={() => {
                    if (selectedLatest.childSessionId) {
                      onOpenOwner(selectedLatest.childSessionId);
                    }
                  }}
                >
                  {t("conductor.cron.openRunChat")}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
