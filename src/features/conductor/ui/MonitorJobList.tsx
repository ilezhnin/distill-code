import { type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { TaskLane } from "@/features/chat/lib/backgroundTaskLanes";
import type { BackgroundTaskState } from "@/features/chat/stores/backgroundTasksStore";

import { formatRunDuration } from "../brigadeChipSummary";
import {
  isMonitorJobLive,
  type MonitorJob,
  monitorJobQuietSince,
} from "../monitorJobs";

/** A clock that moves every `intervalMs`, for ages that count up on screen. */
export function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/** `5m 10s` → `5m`: an age on a status line needs no seconds past a minute. */
function shortAge(ms: number): string {
  const text = formatRunDuration(ms);
  return ms >= 60_000 ? text.replace(/ \d+s$/, "") : text;
}

/**
 * The words after a job's label: how long it runs, when it last printed a
 * line, and — once its owner was told it went quiet — that it is silent.
 */
export function monitorJobFacts(
  job: MonitorJob,
  now: number,
  t: (key: string, options?: Record<string, unknown>) => string,
): { parts: string[]; silent?: string } {
  if (!isMonitorJobLive(job)) {
    const parts = [t(`backgroundTasks.${jobState(job)}`)];
    if (job.endedAt !== undefined)
      parts.push(formatRunDuration(job.endedAt - job.startedAt));
    return { parts };
  }
  const parts = [
    t("conductor.jobs.running", { duration: shortAge(now - job.startedAt) }),
    job.lastOutputAt !== undefined
      ? t("conductor.jobs.lastOutput", {
          duration: shortAge(now - job.lastOutputAt),
        })
      : t("conductor.jobs.noOutput"),
  ];
  const quietSince = monitorJobQuietSince(job);
  const silent =
    job.silenceNotice?.quietSince === quietSince
      ? t("conductor.jobs.silent", { duration: shortAge(now - quietSince) })
      : undefined;
  return { parts, ...(silent ? { silent } : {}) };
}

function jobState(job: MonitorJob): BackgroundTaskState {
  switch (job.state) {
    case "exited":
      return job.exitCode ? "failed" : "completed";
    case "lost":
      return "interrupted";
    default:
      return job.state;
  }
}

interface JobLane extends TaskLane {
  job: MonitorJob;
}

/** A state key identifies a series only within its owner's chat. */
export function monitorJobLanes(jobs: readonly MonitorJob[]): JobLane[] {
  const lanes = new Map<string, JobLane>();
  for (const job of jobs) {
    const key = JSON.stringify([job.ownerSessionId, job.stateKey]);
    let lane = lanes.get(key);
    if (!lane) {
      lane = { key, job, kind: "work", blocks: [] };
      lanes.set(key, lane);
    }
    lane.job = job;
    lane.blocks.push({
      agentTurn: false,
      task: {
        id: job.jobId,
        name: job.label,
        state: jobState(job),
        startedAt: job.startedAt,
        endedAt: job.endedAt,
      },
    });
  }
  return [...lanes.values()].sort(
    (a, b) =>
      Number(isMonitorJobLive(b.job)) - Number(isMonitorJobLive(a.job)) ||
      (isMonitorJobLive(a.job)
        ? a.job.startedAt - b.job.startedAt
        : b.job.startedAt - a.job.startedAt),
  );
}

/** Jobs open the chat where their output lands. */
export function MonitorJobList({
  lanes,
  now,
  span,
  agentName,
  onOpenOwner,
  renderTrack,
}: {
  lanes: readonly JobLane[];
  now: number;
  span: number;
  /**
   * The name of the agent of this chat that owns a job, or nothing for a job
   * the chat owns itself, which needs no way in: it is the chat on screen.
   */
  agentName: (sessionId: string) => string | undefined;
  onOpenOwner?: (sessionId: string) => void;
  renderTrack: (
    lane: TaskLane,
    owner?: string,
    onOpen?: () => void,
  ) => ReactNode;
}) {
  const { t } = useTranslation("chat");
  if (lanes.length === 0) return null;
  return (
    <ul className="min-w-0" data-testid="monitor-job-list">
      {lanes.map((lane) => {
        const { job } = lane;
        if (
          !isMonitorJobLive(job) &&
          (job.endedAt ?? job.startedAt) < now - span
        )
          return null;
        const { parts, silent } = monitorJobFacts(job, now, t);
        const name = agentName(job.ownerSessionId);
        const open =
          name && onOpenOwner
            ? () => onOpenOwner(job.ownerSessionId)
            : undefined;
        const description = [job.label, name, ...parts, silent]
          .filter(Boolean)
          .join(" · ");
        const body = (
          <>
            <span className="block truncate">
              <span className="font-medium text-foreground">{job.label}</span>
              {name ? <span> · {name}</span> : null}
            </span>
            <span className="block truncate text-[11px]">
              {silent ? (
                <span className="text-warning">{silent} · </span>
              ) : null}
              {parts.join(" · ")}
            </span>
          </>
        );
        return (
          <li
            key={lane.key}
            className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground"
            data-testid="monitor-job-row"
            title={description}
          >
            {open ? (
              <button
                type="button"
                className="min-w-0 flex-1 pl-4 text-left underline-offset-2 hover:text-foreground hover:underline"
                aria-label={
                  isMonitorJobLive(job)
                    ? [
                        t("conductor.jobs.open", { name }),
                        job.label,
                        ...parts,
                        silent,
                      ]
                        .filter(Boolean)
                        .join(" · ")
                    : description
                }
                onClick={open}
              >
                {body}
              </button>
            ) : (
              <div className="min-w-0 flex-1 pl-4">{body}</div>
            )}
            {renderTrack(lane, name, open)}
          </li>
        );
      })}
    </ul>
  );
}
