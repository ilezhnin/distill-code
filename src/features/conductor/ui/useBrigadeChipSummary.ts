/**
 * The live words on a worker's chip, from the worker's own chat.
 *
 * One subscription per chip, to that worker's runtime and messages in the
 * chat store — which is where the ACP notification handler already routes a
 * child's stream, so a worker that runs in the background still moves its
 * chip. The summary is throttled: a worker that reads twenty files a second
 * must not make its chip flicker, and the status itself is never held back,
 * because a chip that keeps saying "working" after its worker died is the
 * failure these words exist to prevent.
 */

import { useMemo, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";

import { toolCallLabel } from "@/features/chat/ui/ToolCallAdapter";
import {
  type AccountQuotaWait,
  useAccountQuotaWaitStore,
} from "@/features/chat/lib/accountQuotaWait";
import { useChatStore } from "@/features/chat/stores/chatStore";
import { isSessionRunning } from "@/features/chat/lib/sessionActivity";
import { sessionPulse } from "@/features/chat/lib/sessionPulse";
import { useLocaleFormatting } from "@/shared/i18n";

import { isWorkingStatus } from "../brigadeActivity";
import {
  CHIP_SUMMARY_THROTTLE_MS,
  brigadeChipFacts,
  formatRunDuration,
  type BrigadeChipFacts,
} from "../brigadeChipSummary";
import { isMonitorJobLive, type MonitorJob } from "../monitorJobs";
import { useMonitorJobStore } from "../monitorJobStore";
import type { SessionNode, StructuredReport } from "../types";
import type { BrigadeGlyphStatus } from "./BrigadeChip";
import { useNow } from "./MonitorJobList";

export interface BrigadeChipSummary {
  status: BrigadeGlyphStatus;
  /** `12.3k · 7 tools · Reading waveEngine.ts`, or nothing yet. */
  summaryLabel?: string;
  /** Why a finished worker ended the way it did, in one line. */
  reasonLabel?: string;
}

// Sample the worker before rendering: counting tools walks the entire chat.
// A new node status reads a fresh snapshot even between two stream updates.
function useWorkerSnapshot({ sessionId, status }: SessionNode) {
  const source = useMemo(() => {
    const read = () => {
      const state = useChatStore.getState();
      return {
        runtime: state.sessionStateById[sessionId],
        messages: state.messagesBySession[sessionId],
      };
    };
    let shown = read();
    let lastShownAt = Date.now();
    const subscribe = (notify: () => void) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const publish = () => {
        clearTimeout(timer);
        timer = undefined;
        shown = read();
        lastShownAt = Date.now();
        notify();
      };
      const update = () => {
        const state = useChatStore.getState();
        const runtime = state.sessionStateById[sessionId];
        const messages = state.messagesBySession[sessionId];
        if (runtime === shown.runtime && messages === shown.messages) return;
        if (
          isWorkingStatus(status) &&
          runtime &&
          isSessionRunning(runtime.chatState) &&
          runtime.chatState === shown.runtime?.chatState &&
          runtime.activeRunId === shown.runtime.activeRunId
        ) {
          if (timer !== undefined) return;
          const remaining =
            CHIP_SUMMARY_THROTTLE_MS - (Date.now() - lastShownAt);
          if (remaining > 0) {
            timer = setTimeout(publish, remaining);
            return;
          }
        }
        publish();
      };
      const unsubscribe = useChatStore.subscribe(update);
      update();
      return () => {
        clearTimeout(timer);
        unsubscribe();
      };
    };
    return { subscribe, getSnapshot: () => shown };
  }, [sessionId, status]);
  return useSyncExternalStore(source.subscribe, source.getSnapshot);
}

/**
 * The chip's line for why a run ended. A provider's refusal of too many
 * requests arrives in each bridge's own words ("exceeded retry limit, last
 * status: 429 Too Many Requests"), which the chip cut off before the part
 * that says what happened; it reads as what it is. The agent's chat keeps
 * the provider's words.
 */
export function formatBrigadeChipReason(
  reason: string | undefined,
  t: (key: string, options?: Record<string, unknown>) => string,
): string | undefined {
  if (!reason) return undefined;
  return /\b429\b|too many requests/i.test(reason)
    ? t("conductor.chip.rateLimited")
    : reason;
}

/**
 * Why an agent that a harness ran is gone, when its record holds no reason of
 * its own: its harness ended it with what ran it.
 */
function harnessEndReason(
  { managedBy, status }: SessionNode,
  t: (key: string) => string,
): string | undefined {
  if (managedBy !== "harness") return undefined;
  if (status === "stopped") return t("conductor.chip.harnessStopped");
  if (status === "cancelled") return t("conductor.chip.harnessInterrupted");
  return undefined;
}

const WAIT_LINES = {
  quota: "conductor.chip.quotaWait",
  rate_limit: "conductor.chip.rateLimitWait",
  outage: "conductor.chip.outageWait",
} as const satisfies Record<AccountQuotaWait["reason"], string>;

/**
 * The chip's line for an agent whose message waits for its provider: why,
 * and when it is sent again. A burst of agents the provider refused with a
 * 429, or met with an outage, reads as waiting, not as failed rows
 * (LAWS/WAVES.md).
 */
export function formatProviderWait(
  wait: Pick<AccountQuotaWait, "reason" | "retryAt">,
  t: (key: string, options?: Record<string, unknown>) => string,
  formatTime: (at: number) => string,
): string {
  return t(WAIT_LINES[wait.reason], { time: formatTime(wait.retryAt) });
}

/** The chip's words for one set of facts. */
export function formatBrigadeChipSummary(
  facts: BrigadeChipFacts,
  t: (key: string, options?: Record<string, unknown>) => string,
): string | undefined {
  const parts: string[] = [];
  if (facts.spendLabel) parts.push(facts.spendLabel);
  if (typeof facts.toolCount === "number" && facts.toolCount > 0) {
    parts.push(t("conductor.chip.tools", { count: facts.toolCount }));
  }
  if (facts.lastStep) {
    parts.push(
      facts.lastStep.kind === "tool"
        ? toolCallLabel(t, facts.lastStep.request).text
        : facts.lastStep.headline,
    );
  } else if (facts.durationMs !== undefined) {
    parts.push(formatRunDuration(facts.durationMs));
  }
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

/** How often a row looks at the clock. */
const CHIP_CLOCK_MS = 30_000;

export function useBrigadeChipSummary(
  node: SessionNode,
  report: StructuredReport | undefined,
): BrigadeChipSummary {
  const { t } = useTranslation("chat");
  const { formatDate } = useLocaleFormatting();
  // Silence is the absence of an event, so nothing would redraw the row
  // to say it: a clock does.
  const now = useNow(CHIP_CLOCK_MS);
  const { runtime, messages } = useWorkerSnapshot(node);
  const providerWait = useAccountQuotaWaitStore(
    (state) => state.waits[node.sessionId],
  );
  const facts = useMemo(
    () => brigadeChipFacts({ node, runtime, messages, report }),
    [messages, node, report, runtime],
  );
  const summaryLabel = useMemo(
    () => formatBrigadeChipSummary(facts, t),
    [facts, t],
  );
  // The oldest job the agent waits on, when its own turn is over. The node is
  // already `waiting` here (`withLiveJobStatus`); this says on what.
  const job = useMonitorJobStore((state) => {
    let oldest: MonitorJob | undefined;
    for (const key in state.jobsById) {
      const candidate = state.jobsById[key];
      if (
        candidate &&
        isMonitorJobLive(candidate) &&
        candidate.ownerSessionId === node.sessionId &&
        (!oldest || candidate.startedAt < oldest.startedAt)
      ) {
        oldest = candidate;
      }
    }
    return oldest;
  });
  if (
    job &&
    facts.status === "waiting" &&
    !providerWait &&
    !(runtime && isSessionRunning(runtime.chatState))
  ) {
    return {
      status: "waiting",
      summaryLabel,
      reasonLabel: t("conductor.chip.waitingOnJob", {
        label: job.label,
        duration: formatRunDuration(Math.max(0, Date.now() - job.startedAt)),
      }),
    };
  }
  // Said the moment the queue parks the message, before the graph's own
  // pass has moved the node to waiting.
  if (
    providerWait &&
    facts.status !== "blocked" &&
    isWorkingStatus(facts.status)
  ) {
    return {
      status: "waiting",
      summaryLabel,
      reasonLabel: formatProviderWait(providerWait, t, (at) =>
        formatDate(at, { timeStyle: "medium" }),
      ),
    };
  }
  // A turn that runs and has sent nothing for a while, with no tool call
  // it could be waiting on: said on the row, where a working executor
  // and a silent one used to look the same.
  const quietMs = quietTurnMs(
    node.sessionId,
    Boolean(runtime && isSessionRunning(runtime.chatState)),
    now,
  );
  if (
    quietMs !== null &&
    facts.status !== "blocked" &&
    isWorkingStatus(facts.status)
  ) {
    return {
      status: facts.status,
      summaryLabel,
      reasonLabel: t("conductor.chip.quiet", {
        duration: formatRunDuration(quietMs - (quietMs % 60_000)),
      }),
    };
  }
  return {
    status: facts.status,
    summaryLabel,
    reasonLabel:
      formatBrigadeChipReason(facts.reason, t) ?? harnessEndReason(node, t),
  };
}

/** How long a turn must be silent before its row says so. */
export const CHIP_QUIET_AFTER_MS = 2 * 60_000;

/**
 * How long a running turn has sent nothing, once that is long enough to
 * say: null for a turn that is not running, one that spoke recently, one
 * with a tool call in flight (a build says nothing for as long as it
 * runs), and a session nothing was heard from in this run of the app.
 */
export function quietTurnMs(
  sessionId: string,
  turnRunning: boolean,
  now: number,
): number | null {
  if (!turnRunning) return null;
  const pulse = sessionPulse(sessionId);
  if (!pulse || pulse.toolsInFlight > 0) return null;
  const quietFor = now - pulse.lastEventAt;
  return quietFor >= CHIP_QUIET_AFTER_MS ? quietFor : null;
}
