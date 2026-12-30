import { automationNotice } from "@/features/chat-automation/automationQueue";
import { formatDate } from "@/shared/i18n/format";
import type { MessageMetadata } from "@/shared/types/messages";

import {
  createCronJob,
  executeCronJob,
  pauseCronJob,
  resumeCronJob,
  stopCronJob,
} from "./cronRuntime";
import {
  cronJobsForSessions,
  findCronJobByPrefix,
  getCronJobs,
  hydrateCronStore,
} from "./cronStore";
import { isCronJobVisibleInTray } from "./cronTypes";

const dateOptions = { dateStyle: "short", timeStyle: "short" } as const;

export async function prepareCronDispatch(): Promise<void> {
  await hydrateCronStore();
}

function parseCronSlashCreate(args: string): {
  schedule: string;
  mode: "command" | "prompt";
  command?: string;
  prompt?: string;
} {
  const trimmed = args.trim();
  const cmdMarker = /(?:^|\s)--(?:cmd|command)\s+([\s\S]+)$/i.exec(trimmed);
  const head = cmdMarker ? trimmed.slice(0, cmdMarker.index).trim() : trimmed;
  const cmdText = cmdMarker?.[1]?.trim();

  if (cmdMarker) {
    if (!head || !cmdText) {
      throw new Error(
        "Usage: /cron <schedule> --cmd <shell command> (e.g. /cron 30m --cmd pwsh -File archive.ps1)",
      );
    }
    return { schedule: head, mode: "command", command: cmdText };
  }

  // Try leading 5-field cron expression: `*/30 * * * * <prompt>`
  const fiveField = /^(\S+\s+\S+\s+\S+\s+\S+\s+\S+)\s+([\s\S]+)$/.exec(head);
  if (fiveField && /[*/,\d@]/.test(fiveField[1])) {
    return {
      schedule: fiveField[1],
      mode: "prompt",
      prompt: fiveField[2].trim(),
    };
  }

  // Try leading interval or @alias: `30m <prompt>`, `@hourly <prompt>`, `in 2h <prompt>`
  const leading =
    /^(in\s+\d+\s*[a-z]+|every\s+\d+\s*[a-z]+|@[a-z]+|\d+\s*[smhd])\s+([\s\S]+)$/i.exec(
      head,
    );
  if (leading) {
    return {
      schedule: leading[1].trim(),
      mode: "prompt",
      prompt: leading[2].trim(),
    };
  }

  throw new Error(
    "Usage: /cron <interval|5-field cron> <prompt>, /cron <schedule> --cmd <command>, or /cron list|pause|resume|stop|run <id>.",
  );
}

export async function handleCronCommand(
  sessionId: string,
  args: string,
  metadata?: Partial<MessageMetadata>,
): Promise<void> {
  const trimmed = args.trim();
  const owned = cronJobsForSessions(getCronJobs(), new Set([sessionId])).filter(
    isCronJobVisibleInTray,
  );

  if (!trimmed || trimmed.toLowerCase() === "list") {
    if (owned.length === 0) {
      automationNotice(
        sessionId,
        "No scheduled cron jobs for this chat.",
        metadata,
      );
      return;
    }
    const lines = owned.map((job) => {
      const next =
        job.status === "paused"
          ? `paused${job.pausedReason ? ` (${job.pausedReason})` : ""}`
          : job.nextRunAt !== null
            ? `next ${formatDate(job.nextRunAt, dateOptions)}`
            : "unscheduled";
      return `[${job.id.slice(0, 8)}] ${job.name} (${job.mode}, ${job.schedule}, ${next}, runs: ${job.runCount})`;
    });
    automationNotice(sessionId, lines.join("\n"), metadata);
    return;
  }

  const control = /^(pause|resume|stop|cancel|run)(?:\s+([\s\S]*))?$/i.exec(
    trimmed,
  );
  if (control) {
    const action = control[1].toLowerCase();
    const target = control[2]?.trim();
    if (!target) {
      automationNotice(
        sessionId,
        `Specify a cron job id or name: /cron ${action} <id-or-name>`,
        metadata,
      );
      return;
    }
    const found = findCronJobByPrefix(target);
    if (found.ambiguous) {
      automationNotice(
        sessionId,
        `Multiple cron jobs match "${target}": ${found.ambiguous.map((id) => id.slice(0, 8)).join(", ")}`,
        metadata,
      );
      return;
    }
    const job = found.job;
    if (!job) {
      automationNotice(sessionId, `No cron job matches "${target}".`, metadata);
      return;
    }
    try {
      if (action === "pause") {
        pauseCronJob(job.id, "Paused by operator.");
        automationNotice(
          sessionId,
          `Paused cron job "${job.name}" (${job.id.slice(0, 8)}).`,
          metadata,
        );
      } else if (action === "resume") {
        await resumeCronJob(job.id);
        automationNotice(
          sessionId,
          `Resumed cron job "${job.name}" (${job.id.slice(0, 8)}).`,
          metadata,
        );
      } else if (action === "run") {
        void executeCronJob(job.id, { manual: true });
        automationNotice(
          sessionId,
          `Triggered cron job "${job.name}" (${job.id.slice(0, 8)}).`,
          metadata,
        );
      } else {
        void stopCronJob(job.id, "Stopped by operator.");
        automationNotice(
          sessionId,
          `Stopped cron job "${job.name}" (${job.id.slice(0, 8)}).`,
          metadata,
        );
      }
    } catch (error) {
      automationNotice(
        sessionId,
        error instanceof Error ? error.message : String(error),
        metadata,
      );
    }
    return;
  }

  try {
    const parsed = parseCronSlashCreate(trimmed);
    const created = await createCronJob({
      ownerSessionId: sessionId,
      schedule: parsed.schedule,
      mode: parsed.mode,
      command: parsed.command,
      prompt: parsed.prompt,
    });
    const nextText =
      created.nextRunAt !== null
        ? formatDate(created.nextRunAt, dateOptions)
        : "unscheduled";
    automationNotice(
      sessionId,
      `Scheduled cron job "${created.name}" [${created.id.slice(0, 8)}] (${created.mode}, ${created.schedule}, next ${nextText}).`,
      metadata,
    );
  } catch (error) {
    automationNotice(
      sessionId,
      error instanceof Error ? error.message : String(error),
      metadata,
    );
  }
}
