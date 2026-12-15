import { type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { IconAlertTriangle } from "@tabler/icons-react";

import type { TaskLane } from "@/features/chat/lib/backgroundTaskLanes";
import { formatDate } from "@/shared/i18n/format";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/tooltip";

import { formatRunDuration } from "../brigadeChipSummary";
import {
  type MonitorJob,
  monitorJobQuietSince,
  monitorOutputRanges,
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
  const text = formatRunDuration(Math.max(0, ms));
  return ms >= 60_000 ? text.replace(/ \d+s$/, "") : text;
}

interface JobLane extends TaskLane {
  job: MonitorJob;
}

/** Mirror the count above the list, one lane for each live run. */
export function monitorJobLanes(jobs: readonly MonitorJob[]): JobLane[] {
  return jobs.map((job) => ({
    key: job.jobId,
    job,
    kind: "work",
    blocks: [
      {
        agentTurn: false,
        outputRanges: monitorOutputRanges(job),
        task: {
          id: job.jobId,
          name: job.label,
          state: "running",
          startedAt: job.startedAt,
        },
      },
    ],
  }));
}

/** Jobs open the chat where their output lands. */
export function MonitorJobList({
  lanes,
  now,
  agentName,
  onOpenOwner,
  renderTrack,
}: {
  lanes: readonly JobLane[];
  now: number;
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
        const name = agentName(job.ownerSessionId);
        const open =
          name && onOpenOwner
            ? () => onOpenOwner(job.ownerSessionId)
            : undefined;
        const duration = shortAge(now - job.startedAt);
        const quietSince = monitorJobQuietSince(job);
        const silent = job.silenceNotice?.quietSince === quietSince;
        const output =
          job.lastOutputAt !== undefined
            ? `${t("conductor.jobs.lastOutput", { duration: shortAge(now - quietSince) })} (${formatDate(job.lastOutputAt, { timeStyle: "medium" })})`
            : t("conductor.jobs.noOutput");
        const facts = [
          t("conductor.jobs.running", { duration }),
          output,
          silent &&
            t("conductor.jobs.silent", {
              duration: shortAge(now - quietSince),
            }),
        ]
          .filter(Boolean)
          .join(" · ");
        const body = (
          <>
            <span className="min-w-0 truncate font-medium text-foreground">
              {job.label}
            </span>
            {silent && (
              <IconAlertTriangle
                aria-hidden="true"
                className="size-3.5 shrink-0 text-warning"
              />
            )}
            <span className="ml-auto shrink-0 text-[11px] tabular-nums">
              {duration}
            </span>
          </>
        );
        return (
          <Tooltip key={lane.key}>
            <TooltipTrigger asChild tabIndex={open ? undefined : 0}>
              <li
                className="flex min-w-0 items-center gap-3 text-xs text-muted-foreground"
                data-testid="monitor-job-row"
              >
                {open ? (
                  <button
                    type="button"
                    className="flex h-7 min-w-0 flex-1 items-center gap-1.5 pl-4 text-left underline-offset-2 hover:text-foreground hover:underline"
                    aria-label={`${job.label} · ${t("conductor.jobs.open", { name })} · ${facts}`}
                    onClick={open}
                  >
                    {body}
                  </button>
                ) : (
                  <span className="flex h-7 min-w-0 flex-1 items-center gap-1.5 pl-4">
                    {body}
                    <span className="sr-only">{facts}</span>
                  </span>
                )}
                {renderTrack(lane, name, open)}
              </li>
            </TooltipTrigger>
            <TooltipContent
              className="max-w-xs wrap-anywhere text-left"
              pointerEvents="none"
            >
              <span className="block font-medium">{job.label}</span>
              {name && <span className="block">{name}</span>}
              <span className="block">{facts}</span>
              <span className="mt-1 flex items-center gap-1">
                <span
                  aria-hidden="true"
                  className="h-2 w-4 rounded-xs bg-info"
                />
                {t("conductor.jobs.outputKey")}
                <span
                  aria-hidden="true"
                  className="flock-lane-wait ml-2 h-2 w-4 rounded-xs bg-info/10 ring-1 ring-inset ring-info/50"
                />
                {t("conductor.jobs.quietKey")}
              </span>
            </TooltipContent>
          </Tooltip>
        );
      })}
    </ul>
  );
}
