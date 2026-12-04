import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import {
  type QueuedMessageRecord,
  useChatStore,
} from "@/features/chat/stores/chatStore";
import {
  collectQueuedMessageBatch,
  queuedMessageBatchSend,
} from "./queuedMessageBatch";
import { acquireSessionDispatchTarget } from "./sessionTargetCoordinator";
import { steerPromptInSession } from "./steerCore";

/**
 * How long a self-started turn the bridge would not take a message into is
 * left alone before the queue tries it again.
 */
export const SELF_STARTED_TURN_RETRY_MS = 3_000;

/**
 * Whether the harness's bridge takes a steer into a turn its agent started by
 * itself. codex-acp joins Codex's current turn whoever started it. Claude
 * Code's bridge steers only a prompt's turn and answers that none runs, and
 * Kimi's self-started turns never reach the host's turn lane; their queues
 * send when such a turn ends.
 */
function steersSelfStartedTurns(harnessId: string | undefined): boolean {
  return harnessId === "codex-acp";
}

type Attempt = { runId: string; at: number; inFlight: boolean };

const attempts = new Map<string, Attempt>();

function dismissIfCurrent(sessionId: string, record: QueuedMessageRecord) {
  const latest = useChatStore
    .getState()
    .queuedMessageBySession[sessionId]?.find(
      (entry) => entry.recordId === record.recordId,
    );
  // A record edited or removed while the steer was under way is the
  // operator's latest word and stays as it is.
  if (latest?.payload === record.payload && !latest.editing) {
    useChatStore.getState().dismissQueuedMessage(sessionId, record.recordId);
  }
}

/**
 * Sends a chat's queue into a turn its agent started by itself.
 *
 * A Codex goal starts its next turn within milliseconds of the last one's
 * end, so a queue that waits for the end of the turn sent nothing for as long
 * as the goal ran, and Steer was refused (2026-12-03). Such a turn is not the
 * operator's, and an agent that can be steered can begin processing the
 * queue's first message in it, so the chat is ready for that message
 * (LAWS/CHAT.md): it goes into the turn as a steer, with the messages that
 * would share its turn, and the rest of the queue follows the same way.
 *
 * Called on every piece of work of the self-started turn `runId`. A bridge
 * that answers that no turn runs leaves the message first in the queue; it is
 * tried again a few seconds later, or sent as its own turn when the agent
 * stops.
 */
export function deliverQueueIntoSelfStartedTurn(
  sessionId: string,
  runId: string,
  now = Date.now(),
): void {
  const last = attempts.get(sessionId);
  if (last?.inFlight) return;
  if (last?.runId === runId && now - last.at < SELF_STARTED_TURN_RETRY_MS) {
    return;
  }
  const state = useChatStore.getState();
  if (state.getSessionRuntime(sessionId).activeRunId !== runId) return;
  const harnessId = useChatSessionStore.getState().getSession(sessionId)
    ?.executionTarget?.harnessId;
  if (!steersSelfStartedTurns(harnessId)) return;
  const batch = collectQueuedMessageBatch(
    state.queuedMessageBySession[sessionId] ?? [],
  );
  if (batch.length === 0) return;
  // Held like a dispatch, so the queue's own drain cannot send the same
  // message as a turn while this steer is unresolved.
  const lease = acquireSessionDispatchTarget(sessionId);
  if (lease.status !== "acquired") return;

  attempts.set(sessionId, { runId, at: now, inFlight: true });
  const { text, sendOptions } = queuedMessageBatchSend(sessionId, batch);
  const attachments =
    batch.length === 1 ? batch[0].payload.attachments : undefined;
  let accepted = false;
  void steerPromptInSession(sessionId, text, attachments, sendOptions, {
    rejectionHandledByCaller: true,
  })
    .then((steered) => {
      accepted = steered;
      if (steered) {
        for (const record of batch) dismissIfCurrent(sessionId, record);
      }
    })
    .catch(() => {
      // Left first in the queue; tried again after the retry interval.
    })
    .finally(() => {
      lease.release();
      attempts.set(sessionId, {
        runId,
        at: accepted ? 0 : Date.now(),
        inFlight: false,
      });
      if (accepted) {
        queueMicrotask(() => deliverQueueIntoSelfStartedTurn(sessionId, runId));
      }
    });
}

/** Forgets the attempts made into a chat's self-started turns. */
export function forgetSelfStartedTurnQueue(sessionId?: string): void {
  if (sessionId === undefined) attempts.clear();
  else attempts.delete(sessionId);
}
