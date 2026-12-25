import { i18n } from "@/shared/i18n";
import { protocolBlocks } from "@/shared/lib/protocolFences";

import type { SessionNode, StructuredReport } from "./types";

/** The fence tag an executor reports through (LAWS/WAVES.md, The report). */
export const REPORT_FENCE_TAG = "distill-report";

/**
 * The executor's report: the first closed `distill-report` block its reply
 * shows as its own (`protocolBlocks`). It used to be any text between the
 * tag and the next three backticks, so a report the executor quoted from a
 * file or a page became its report, artifact paths and all.
 */
function reportBlock(
  text: string,
): { body: string; start: number; end: number } | null {
  if (!text.toLowerCase().includes(REPORT_FENCE_TAG)) return null;
  const block = protocolBlocks(text, REPORT_FENCE_TAG).find(
    (candidate) => candidate.closed,
  );
  return block
    ? {
        body: text.slice(block.bodyStart, block.bodyEnd),
        start: block.start,
        end: block.end,
      }
    : null;
}

/**
 * Hard cap on a blocked report's `reason`, applied by truncation.
 *
 * The reason is rendered verbatim into an operator notice when a wave step
 * blocks, so a worker that dumps its whole transcript into the field must not
 * flood the conductor chat. Truncation rather than rejection, because the
 * report parser is lenient by design — losing the tail of an oversized reason
 * is recoverable, losing the blocked claim itself is not. The cap is a short
 * paragraph: enough for a real explanation, an order of magnitude above the
 * step-label cap (60), which is a name and not an account.
 */
export const MAX_BLOCKED_REASON_LENGTH = 500;

/**
 * Cap on a report's `summary`, and on each entry of its list fields.
 *
 * The summary falls back to the worker's entire final message when the fence is
 * missing or unparseable, and from there it is quoted verbatim into the digest,
 * into every later `access: "all"` step's prompt as escaped JSON, into
 * `carriedReports` in waves.json on a revision, and into the task-memory file.
 * A worker that pasted a 60 KB file listing into its last message therefore
 * bought four copies of it, one of them persisted. Truncated rather than
 * refused, like the blocked reason: the tail of an oversized summary is
 * recoverable from the worker's own chat, the report is not.
 *
 * Generous on purpose — a real summary is a paragraph or three, and this is an
 * order of magnitude above that.
 */
export const MAX_REPORT_SUMMARY_LENGTH = 4_000;

/** Cap on one decision, risk or artifact label. Each is a line, not an essay. */
export const MAX_REPORT_ENTRY_LENGTH = 500;

/**
 * Cap on how many decisions, risks or artifacts one report may carry.
 *
 * A report that named forty risks has a different problem from one that named
 * three, and the count is what says that — the fortieth line does not.
 */
export const MAX_REPORT_LIST_ENTRIES = 40;

/** The marker an oversized field ends with, so nothing reads as complete. */
export const TRUNCATION_MARKER = " […truncated]";

function cappedText(value: string, limit: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= limit) return trimmed;
  return `${trimmed.slice(0, limit)}${TRUNCATION_MARKER}`;
}

function cappedList(values: readonly string[]): string[] {
  const entries = values
    .slice(0, MAX_REPORT_LIST_ENTRIES)
    .map((entry) => cappedText(entry, MAX_REPORT_ENTRY_LENGTH));
  const dropped = values.length - entries.length;
  return dropped > 0
    ? [...entries, `…and ${dropped} more, not shown.`]
    : entries;
}

/**
 * Stand-in reason for a `blocked` report whose worker gave none.
 *
 * A blocked report with no reason still blocks — downgrading it to "done"
 * because a field is missing would be the exact fabrication the status exists
 * to prevent — but the operator card must never render an empty line.
 */
export const MISSING_BLOCKED_REASON =
  "The worker reported it is blocked but gave no reason.";

/**
 * The visible trace of a report whose `status` field held a value the app
 * does not recognize.
 *
 * The status falls back to the run's own outcome — a typo must not invent a
 * `blocked` or un-invent a failure — but silently reading `"blocke"` as done
 * is how a wave gets built on a step that said it could not be done. So the
 * miss is recorded where every reader of the report will see it: as a risk,
 * which the digest, the operator card and every `access: "all"` handoff all
 * render.
 */
export function unrecognizedReportStatusRisk(value: unknown): string {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  const shown = (text ?? String(value)).slice(0, 40);
  return `The report's "status" ("${shown}") is not one of completed, failed, cancelled or blocked; the run's own outcome was used instead.`;
}

function blockedReasonOf(value: unknown): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed) return MISSING_BLOCKED_REASON;
  return trimmed.length > MAX_BLOCKED_REASON_LENGTH
    ? `${trimmed.slice(0, MAX_BLOCKED_REASON_LENGTH - 1)}…`
    : trimmed;
}

export function wrapOrchestratorTaskPrompt(task: string): string {
  return `${task.trim()}

Do this step and stop. Do not carry on into the next piece of work, and do not keep trying variations once you have an answer or once you are genuinely stuck. Failure is a legitimate result: if you did the work and it did not succeed, report it with "status": "failed" and "needsOperator": true instead of looping. And if you cannot do the step at all — a file or input it names does not exist, the instructions contradict each other, something only the operator can unblock — report "status": "blocked" and put what is stopping you in a "reason" field. A detail of the brief that turns out stale, such as a path or a process id, is something to look up and correct, saying so in "decisions", not a reason to report blocked. Never invent a result just to have something to report: a blocked report is acted on, a fabricated one is built on.

Put in "decisions" every choice and assumption you made that someone continuing from your report would otherwise have to guess. They get this report, never your conversation.

Work you leave running in the background — a background shell, or a flock-monitor job registered to your own session — keeps this step open after your turn ends: the app shows the step as still working and you are woken when that work ends. End a turn without the report block only while such work runs, and write the report once the result is known, success or failure. Never report "completed" for work that is still going: a flock-monitor job you own, or a session you started, keeps the step open whatever you reported, the app wakes you when it ends, and your last report is the one that counts. Only a background shell you deliberately leave up, such as a server a later step needs, is closed over by the report.

When you finish, end with this report block and no extra commentary after it:

\`\`\`distill-report
{
  "status": "completed",
  "summary": "What you did and the main result",
  "decisions": [],
  "artifacts": [],
  "risks": [],
  "needsOperator": false,
  "nextSuggestedTask": null
}
\`\`\`

"artifacts" is your evidence trail: list every file you created, changed, ran, or inspected, each as an object like {"label": "x.md", "path": "src/x.md"} (use "url" instead of "path" for a link). An empty list reads as "I never touched the work", so leave it empty only when that is literally true.

The report block belongs in your reply and nowhere else: never write it — or any other fenced protocol block — into the files you create or edit. A file that ends up holding your report is a defect the next step will have to clean up.`;
}

/** A report as its fence carries it: everything but the run it belongs to. */
export type ReportFenceBody = Omit<StructuredReport, "runId">;

/**
 * The JSON inside one `distill-report` fence, read leniently, or `null` when
 * it is not JSON at all.
 *
 * Shared by the run's report (which keys it by run and fills an empty summary
 * from the worker's prose) and by the worker's own transcript, which draws the
 * fence as a record. One reader, so what the conductor is told and what the
 * operator sees in the worker's chat can never disagree on a field.
 *
 * `status` is what the run itself did, and wins when the fence's own status is
 * missing or not one of the four words the contract allows; the mismatch is
 * then recorded as a risk, so a typo can neither invent a `blocked` nor
 * un-invent a failure in silence.
 */
/**
 * Whether a bare artifact string reads as a file path: no white space, and
 * a separator or an extension. Only such a string is probed on disk.
 */
function looksLikePath(text: string): boolean {
  return (
    !/\s/.test(text) && (/[\\/]/.test(text) || /\.[A-Za-z0-9]{1,8}$/.test(text))
  );
}

export function parseReportFenceBody(
  body: string,
  status: StructuredReport["status"],
): ReportFenceBody | null {
  let parsed: Partial<StructuredReport>;
  try {
    const value: unknown = JSON.parse(body);
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return null;
    }
    parsed = value as Partial<StructuredReport>;
  } catch {
    return null;
  }
  const claimedStatus = (parsed as { status?: unknown }).status;
  const reportedStatus =
    claimedStatus === "completed" ||
    claimedStatus === "failed" ||
    claimedStatus === "cancelled" ||
    claimedStatus === "blocked"
      ? claimedStatus
      : status;
  // A status field that is present but unreadable is announced, never
  // swallowed: the fallback to the run's outcome is the safe *status*, and
  // the risk line is what keeps it from being a silent "done".
  const statusRisks =
    claimedStatus === undefined ||
    claimedStatus === null ||
    claimedStatus === reportedStatus
      ? []
      : [unrecognizedReportStatusRisk(claimedStatus)];
  return {
    status: reportedStatus,
    ...(reportedStatus === "blocked"
      ? { reason: blockedReasonOf((parsed as { reason?: unknown }).reason) }
      : {}),
    summary: cappedText(
      typeof parsed.summary === "string" ? parsed.summary : "",
      MAX_REPORT_SUMMARY_LENGTH,
    ),
    decisions: cappedList(
      Array.isArray(parsed.decisions)
        ? parsed.decisions.filter(
            (item): item is string => typeof item === "string",
          )
        : [],
    ),
    artifacts: (Array.isArray(parsed.artifacts)
      ? parsed.artifacts.flatMap((item: unknown) => {
          // A file named as a bare string, or as an object with its path
          // and no label, names an artifact as well as the declared form
          // does. Dropping those left a report that listed its files
          // with none, and the verification gate failed it (11-14).
          if (typeof item === "string") {
            const named = item.trim();
            if (!named) return [];
            return [
              {
                label: cappedText(named, MAX_REPORT_ENTRY_LENGTH),
                ...(looksLikePath(named)
                  ? { path: cappedText(named, MAX_REPORT_ENTRY_LENGTH) }
                  : {}),
              },
            ];
          }
          if (!item || typeof item !== "object") return [];
          const artifact = item as StructuredReport["artifacts"][number];
          const label =
            typeof artifact.label === "string"
              ? artifact.label
              : typeof artifact.path === "string"
                ? artifact.path
                : typeof artifact.url === "string"
                  ? artifact.url
                  : null;
          if (label === null) return [];
          return [
            {
              label: cappedText(label, MAX_REPORT_ENTRY_LENGTH),
              ...(typeof artifact.path === "string"
                ? { path: cappedText(artifact.path, MAX_REPORT_ENTRY_LENGTH) }
                : {}),
              ...(typeof artifact.url === "string"
                ? { url: cappedText(artifact.url, MAX_REPORT_ENTRY_LENGTH) }
                : {}),
            },
          ];
        })
      : []
    ).slice(0, MAX_REPORT_LIST_ENTRIES),
    risks: [
      ...cappedList(
        Array.isArray(parsed.risks)
          ? parsed.risks.filter(
              (item): item is string => typeof item === "string",
            )
          : [],
      ),
      ...statusRisks,
    ],
    // A blocked step is by definition the operator's to unblock, whatever
    // the worker set the flag to.
    needsOperator:
      parsed.needsOperator === true || reportedStatus === "blocked",
    nextSuggestedTask:
      typeof parsed.nextSuggestedTask === "string"
        ? cappedText(parsed.nextSuggestedTask, MAX_REPORT_ENTRY_LENGTH)
        : null,
  };
}

/**
 * The summaries the graph sync writes for a run that ended without a word of
 * its own. Kept beside the parser so the wave engine can tell such a stand-in
 * from a report (see {@link isSynthesizedStepReport}), including stand-ins
 * persisted by builds that did not yet flag them.
 */
export const RUN_FALLBACK_SUMMARIES = {
  failed: "The agent failed.",
  cancelled: "The agent was cancelled.",
  completed: "The agent finished.",
} as const;

const RUN_FALLBACK_SUMMARY_TEXTS: readonly string[] = Object.values(
  RUN_FALLBACK_SUMMARIES,
);

/**
 * True for a report the app wrote in the run's stead, not one the run gave.
 *
 * The flag is the answer for anything written since it exists; the bare
 * stand-in text with nothing else in the report recognises the ones persisted
 * before it did.
 */
export function isSynthesizedStepReport(report: StructuredReport): boolean {
  if (report.synthesized) return true;
  return (
    RUN_FALLBACK_SUMMARY_TEXTS.includes(report.summary) &&
    report.decisions.length === 0 &&
    report.artifacts.length === 0
  );
}

export function parseStructuredReport(
  runId: string,
  status: StructuredReport["status"],
  assistantText: string,
): StructuredReport {
  const fenced = reportBlock(assistantText);
  const body = fenced ? parseReportFenceBody(fenced.body, status) : null;
  if (body) {
    // A worker whose whole reply is the report block leaves nothing behind
    // once the fence is stripped. Falling back to the raw text (as the
    // unfenced path already does) keeps every report's summary non-empty:
    // an empty one reads as "no report yet" to every consumer, and one of
    // them re-attached it on every graph pass until the renderer crashed.
    return {
      runId,
      ...body,
      fromReportBlock: true,
      summary:
        body.summary ||
        cappedText(
          stripReportFence(assistantText) || assistantText,
          MAX_REPORT_SUMMARY_LENGTH,
        ),
    };
  }

  return {
    runId,
    status,
    summary: cappedText(
      stripReportFence(assistantText) || assistantText,
      MAX_REPORT_SUMMARY_LENGTH,
    ),
    decisions: [],
    artifacts: [],
    risks: [],
    needsOperator: status !== "completed",
    nextSuggestedTask: null,
  };
}

/** True when the text carries a `distill-report` block. */
export function hasReportFence(text: string): boolean {
  return reportBlock(text) !== null;
}

/** Historical cleanup needs the worker's explicit claim, without a status inferred from its run. */
export function hasCompletedReportClaim(text: string): boolean {
  const block = reportBlock(text);
  if (!block) return false;
  return parseReportFenceBody(block.body, "failed")?.status === "completed";
}

export function stripReportFence(text: string): string {
  const block = reportBlock(text);
  return block
    ? `${text.slice(0, block.start)}${text.slice(block.end)}`.trim()
    : text.trim();
}

/**
 * Renders a set of finished children's reports as the prose a reader sees.
 *
 * Takes only the display name off the node so callers that hold a partial node
 * (the digest builder works from wave steps, not from graph nodes) can use it.
 */
export function formatConductorAnswer(
  results: Array<{
    node: Pick<SessionNode, "displayName">;
    report: StructuredReport;
  }>,
): string {
  return results
    .map(({ node, report }) => {
      const lines = [
        `**${node.displayName}** — ${i18n.t(`chat:conductor.status.${report.status}`)}`,
        report.summary,
      ];
      if (report.status === "blocked" && report.reason) {
        // The reason is the one fact a blocked report exists to carry; the
        // summary alone reads like any other unfinished step.
        lines.push(
          i18n.t("chat:conductor.blockedReason", { reason: report.reason }),
        );
      }
      if (report.decisions.length > 0) {
        lines.push(
          i18n.t("chat:conductor.decisions"),
          ...report.decisions.map((item) => `- ${item}`),
        );
      } else if (report.status === "completed") {
        // An empty decisions list on a step that claims success is the
        // signature of a report that degraded into prose: the worker wrote a
        // summary and skipped the structure, and nothing downstream could
        // tell that apart from a step that genuinely decided nothing. Saying
        // so costs one line and is the only warning the conductor gets.
        lines.push(i18n.t("chat:conductor.noDecisions"));
      }
      if (report.artifacts.length > 0) {
        lines.push(
          i18n.t("chat:conductor.artifacts"),
          ...report.artifacts.map((artifact) =>
            artifact.path || artifact.url
              ? `- ${artifact.label} (${artifact.path ?? artifact.url})`
              : `- ${artifact.label}`,
          ),
        );
      }
      if (report.risks.length > 0) {
        lines.push(
          i18n.t("chat:conductor.risks"),
          ...report.risks.map((item) => `- ${item}`),
        );
      }
      if (report.operatorIntervened) {
        lines.push(i18n.t("chat:conductor.operatorIntervened"));
      }
      if (report.needsOperator) {
        lines.push(i18n.t("chat:conductor.needsOperator"));
      }
      if (report.nextSuggestedTask) {
        lines.push(
          `${i18n.t("chat:conductor.nextTask")}: ${report.nextSuggestedTask}`,
        );
      }
      return lines.filter(Boolean).join("\n");
    })
    .join("\n\n");
}
