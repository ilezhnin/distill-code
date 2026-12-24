import { IconPlayerPause, IconPlayerStop } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/shared/lib/cn";
import { ActiveChatPulseDot } from "@/shared/ui/SessionActivityIndicator";

import { isWorkingStatus } from "../brigadeActivity";
import type { RunStatus } from "../types";

/**
 * Everything the glyph can be asked to show: run statuses, plus the one
 * report-only status. `blocked` is never a run's state — the run completes,
 * the *report* says the step could not be done — so it reaches this component
 * only from surfaces that render reports, like the digest card.
 */
export type BrigadeGlyphStatus = RunStatus | "blocked";

const STATUS_DOT_CLASS: Record<BrigadeGlyphStatus, string> = {
  starting: "bg-info",
  running: "bg-info",
  waiting: "bg-warning",
  completed: "bg-success",
  failed: "bg-destructive",
  cancelled: "bg-muted-foreground",
  stopped: "bg-muted-foreground",
  // Deliberately not the failure red: nothing went wrong in the work — the
  // work is waiting on the operator, which is what this app's warning tone
  // already means (see `waiting`, whose glyph is the pause icon instead).
  blocked: "bg-warning",
};

/**
 * Everything a brigade chip needs to render, with no session attached: graph
 * children, ephemeral harness subagents and placeholders all project into this
 * shape.
 *
 * `id` (not `key`) carries the identity, because React strips a `key` prop
 * before the component ever sees it. Callers spread the view model and pass
 * `key={vm.id}` alongside.
 */
export interface BrigadeChipViewModel {
  /** Stable identity; handed back to `onOpen`/`onStop`. */
  id: string;
  /** Chip label. */
  name: string;
  /**
   * The run's status — or `blocked`, which a run never is but a finished
   * step's report can claim, and which the chip then wears in the report's
   * colour rather than the run's green.
   */
  status: BrigadeGlyphStatus;
  /**
   * What the hover tooltip says under the name; falls back to the localized
   * status label.
   */
  title?: string;
  /**
   * What kind of agent this is, when the name says what it does instead:
   * an in-harness subagent is named by its task, and its kind (`fork`,
   * `Explore`, a configured agent) is drawn beside it, quieter.
   */
  kindLabel?: string;
  /**
   * Zero-based wave step this child executes, rendered as a 1-based prefix.
   * Absent for chips that are not wave steps (legacy orchestrator children,
   * ephemeral harness subagents).
   */
  stepIndex?: number;
  /**
   * Localized access mode of that step ("sees nothing" / "sees earlier
   * reports"). Absent when the plan that named it is not in this transcript.
   */
  accessLabel?: string;
  /**
   * The model the plan explicitly named for this step (4a). Rendered as a
   * suffix because D5 makes an explicit model's visibility a contract: the
   * operator must be able to see, on the step itself, that the plan pinned it.
   * Absent for steps the ranking or inheritance targets — those already have
   * their own notices, and stamping every chip would drown the exception.
   */
  modelLabel?: string;
  /**
   * What the step is doing and has spent, as one line: `$0.41 · 7 tools ·
   * Reading waveEngine.ts` while it works, `12.3k · 7 tools · 2m 10s` once
   * it is done.
   *
   * On the chip rather than only in the row's total because the total answers
   * "is this wave expensive" and this answers "which step is", and the step
   * label answers "what is it doing right now" — the two questions an operator
   * asks of a row of working agents without wanting to open four transcripts.
   */
  summaryLabel?: string;
  /**
   * Why a run that is over ended the way it did, in one line: the host's
   * reason for a failure, the worker's reason for a block. Drawn under the
   * name in the status's own colour, and repeated in the tooltip, so a chip
   * never says only "failed" when the chat behind it knows more.
   */
  reasonLabel?: string;
  /** Omitted → the chip is not clickable. */
  onOpen?: (id: string) => void;
  /** Omitted → no stop button, whatever the status. */
  onStop?: (id: string) => void;
  /**
   * True for a step the plan promised that nothing has spawned yet.
   *
   * Not a `RunStatus`: the run does not exist, and inventing a persisted
   * status for "has not started" would put a value into the graph's
   * vocabulary that no node will ever carry. The chip renders it as a hollow
   * dot and a dimmed label — present, holding its place, plainly not running.
   */
  pending?: boolean;
}

export interface BrigadeChipProps extends BrigadeChipViewModel {
  className?: string;
}

/**
 * Exported so surfaces that show the same run statuses without a whole chip —
 * the child-chat tab strip — read from one status vocabulary.
 */
export function BrigadeStatusGlyph({ status }: { status: BrigadeGlyphStatus }) {
  if (status === "running" || status === "starting") {
    return <ActiveChatPulseDot className="shrink-0" />;
  }
  if (status === "waiting") {
    return (
      <IconPlayerPause
        aria-hidden="true"
        className="size-3.5 shrink-0 text-muted-foreground"
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cn("size-2 shrink-0 rounded-full", STATUS_DOT_CLASS[status])}
    />
  );
}

export function BrigadeChip({
  id,
  name,
  status,
  title,
  kindLabel,
  stepIndex,
  accessLabel,
  modelLabel,
  summaryLabel,
  reasonLabel,
  onOpen,
  onStop,
  pending,
  className,
}: BrigadeChipProps) {
  const { t } = useTranslation("chat");
  const statusLabel = pending
    ? t("conductor.status.pending")
    : t(`conductor.status.${status}`);
  const showStop =
    Boolean(onStop) &&
    !pending &&
    status !== "blocked" &&
    isWorkingStatus(status);
  // Every word a narrow chat may cut, each once: a task can equal its name.
  const tooltip = [
    ...new Set([
      name,
      [accessLabel, modelLabel].filter(Boolean).join(" · "),
      title || statusLabel,
      reasonLabel,
    ]),
  ]
    .filter(Boolean)
    .join("\n");
  // Step number and access mode are diagnostic affordances, not decoration:
  // when a wave returns a wrong answer they are how the operator gets from
  // "this is wrong" to "that step", matching the plan list above the row.
  const step = typeof stepIndex === "number" ? stepIndex + 1 : undefined;
  const label =
    step === undefined
      ? t("conductor.openChild", { name, status: statusLabel })
      : accessLabel
        ? t("conductor.openChildStepAccess", {
            step,
            access: accessLabel,
            name,
            status: statusLabel,
          })
        : t("conductor.openChildStep", { step, name, status: statusLabel });

  return (
    <span
      data-testid="brigade-chip"
      data-status={pending ? "pending" : status}
      data-step={step}
      data-pending={pending ? "true" : undefined}
      className={cn("inline-flex max-w-full items-center gap-1", className)}
    >
      <button
        type="button"
        data-testid="conductor-agent-chip"
        aria-label={label}
        title={tooltip}
        onClick={onOpen && !pending ? () => onOpen(id) : undefined}
        // The site's agent chip: a pill with a hairline, the status dot, the
        // name, and what kind of work it is in mono. Hover takes the ink.
        className={cn(
          "inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full border border-input bg-card px-2 py-0.5 text-xs text-muted-foreground transition-colors",
          pending
            ? "cursor-default border-dashed"
            : "hover:border-foreground hover:text-foreground",
        )}
      >
        {step === undefined ? null : (
          <span
            aria-hidden="true"
            data-testid="brigade-chip-step"
            className="shrink-0 tabular-nums text-muted-foreground"
          >
            {step}
          </span>
        )}
        {pending ? (
          <span
            aria-hidden="true"
            data-testid="brigade-chip-pending-dot"
            className="size-2 shrink-0 rounded-full border border-muted-foreground/60"
          />
        ) : (
          <BrigadeStatusGlyph status={status} />
        )}
        <span
          className={cn(
            "truncate font-medium",
            pending ? "text-muted-foreground" : "text-foreground",
          )}
        >
          {name}
        </span>
        {/* In a chat too narrow for all of it these words give way before the
            name does, the longest first. Their least share is fixed, so the
            name holds still while the live words change. */}
        <span className="grid max-w-max shrink-0 grow basis-[min(16ch,45%)] auto-cols-[minmax(0,max-content)] grid-flow-col items-center gap-1.5 empty:hidden">
          {kindLabel ? (
            <span
              data-testid="brigade-chip-kind"
              className="truncate rounded-full bg-muted px-1.5 font-mono text-[11px] text-muted-foreground"
            >
              {kindLabel}
            </span>
          ) : null}
          {accessLabel ? (
            <span
              aria-hidden="true"
              data-testid="brigade-chip-access"
              className="truncate text-[11px] text-muted-foreground"
            >
              {accessLabel}
            </span>
          ) : null}
          {modelLabel ? (
            <span
              aria-hidden="true"
              data-testid="brigade-chip-model"
              className="truncate font-mono text-[11px] italic text-muted-foreground"
            >
              {modelLabel}
            </span>
          ) : null}
          {summaryLabel ? (
            <span
              aria-hidden="true"
              data-testid="brigade-chip-summary"
              className="max-w-[40ch] truncate font-mono text-[11px] tabular-nums text-muted-foreground"
            >
              · {summaryLabel}
            </span>
          ) : null}
          {reasonLabel ? (
            <span
              data-testid="brigade-chip-reason"
              className={cn(
                "max-w-[40ch] truncate text-[11px]",
                status === "failed"
                  ? "text-destructive"
                  : status === "blocked"
                    ? "text-warning"
                    : "text-muted-foreground",
              )}
            >
              · {reasonLabel}
            </span>
          ) : null}
        </span>
      </button>
      {showStop && onStop ? (
        <button
          type="button"
          data-testid="conductor-agent-stop"
          aria-label={t("conductor.stopChild", { name })}
          onClick={() => onStop(id)}
          className="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <IconPlayerStop className="size-3" />
        </button>
      ) : null}
    </span>
  );
}
