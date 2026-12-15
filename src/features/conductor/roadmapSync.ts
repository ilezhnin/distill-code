/**
 * Reading the roadmap a conductor publishes and keeping the newest version.
 *
 * Driven from the wave engine's tick, before plan admission, so a goal turn's
 * answer that carries both a roadmap and a plan is read in the right order:
 * the roadmap first (it may close the goal), the plan after. The pass is
 * idempotent on two levels — the roadmap record remembers the message it came
 * from and its time, and an in-memory set remembers the messages this process
 * already read — so a tick that fires on every streamed token re-reads
 * nothing it has seen.
 */

import { announceUnreadProtocolBlock } from "@/features/chat/lib/unreadProtocolBlockNotice";
import { useChatStore } from "@/features/chat/stores/chatStore";
import { isLegacyReplayReplyId } from "@/shared/api/acpReplayMetadata";
import { unreadProtocolBlocks } from "@/shared/lib/protocolFences";
import {
  getTextContent,
  isMessageKnownAs,
  type Message,
} from "@/shared/types/messages";

import type { SessionNode } from "./types";
import { BoundedSet } from "./boundedSet";
import { useConductorGraphStore } from "./conductorGraphStore";
import {
  ROADMAP_FENCE_TAG,
  parseFlockRoadmap,
  roadmapProgress,
  type ConductorRoadmap,
} from "./flockRoadmap";
import {
  roadmapInvalidNoticeText,
  roadmapUpdatedNoticeText,
} from "./waveNotices";
import { withRoadmap, type WaveEngineState } from "./waveStore";

/** Messages this process already read for a roadmap fence, or found without one. */
const scanned = new BoundedSet(5_000);
const conductorsByNodes = new WeakMap<
  Record<string, SessionNode>,
  readonly SessionNode[]
>();
let cleanRoadmapTranscripts = new WeakMap<
  readonly Message[],
  {
    roadmap: ConductorRoadmap | undefined;
    length: number;
    last: Message | undefined;
    lastStatus: unknown;
  }
>();

function conductorNodesOf(
  nodesById: Record<string, SessionNode>,
): readonly SessionNode[] {
  const cached = conductorsByNodes.get(nodesById);
  if (cached) return cached;
  const conductors = Object.values(nodesById).filter(
    (node) => node.role === "conductor",
  );
  conductorsByNodes.set(nodesById, conductors);
  return conductors;
}

const MENTIONS_ROADMAP_TAG = new RegExp(ROADMAP_FENCE_TAG, "i");

/** The notice a conductor chat gets about one of its roadmap changes. */
export type RoadmapNoticeSink = (
  sessionId: string,
  text: string,
  retryAction: boolean,
  type?: "error" | "warning",
) => unknown;

function isSettledAssistantMessage(message: Message): boolean {
  return (
    message.role === "assistant" &&
    message.metadata?.completionStatus !== "inProgress" &&
    !isLegacyReplayReplyId(message.id)
  );
}

/**
 * Applies a roadmap fence to the conductor's record, keeping the loop's
 * bookkeeping: the continue count and the turn in flight belong to the goal,
 * not to the message that restated it. A roadmap whose goal text changed is a
 * new goal and starts its count over.
 */
export function applyRoadmapMessage(
  current: ConductorRoadmap | undefined,
  conductorSessionId: string,
  message: Pick<Message, "id" | "created">,
  body: Omit<
    ConductorRoadmap,
    | "conductorSessionId"
    | "updatedAt"
    | "sourceMessageId"
    | "sourceCreatedAt"
    | "continueTurns"
    | "continueTurn"
  >,
  now: number,
): ConductorRoadmap {
  const sameGoal = current?.goal.trim() === body.goal.trim();
  return {
    ...body,
    conductorSessionId,
    updatedAt: now,
    sourceMessageId: message.id,
    sourceCreatedAt: message.created,
    continueTurns: sameGoal ? (current?.continueTurns ?? 0) : 0,
    ...(sameGoal && current?.continueTurn
      ? { continueTurn: current.continueTurn }
      : {}),
  };
}

/**
 * Roadmap pass: every settled conductor message newer than the conductor's
 * current roadmap is read once; the newest readable fence becomes the roadmap.
 */
export function processRoadmaps(
  state: WaveEngineState,
  notify: RoadmapNoticeSink,
): WaveEngineState {
  let next = state;
  const chat = useChatStore.getState();
  const graph = useConductorGraphStore.getState();
  for (const node of conductorNodesOf(graph.nodesById)) {
    const messages = chat.messagesBySession[node.sessionId];
    if (!messages?.length) continue;
    const last = messages[messages.length - 1];
    const lastStatus = last?.metadata?.completionStatus;
    const currentRoadmap = next.roadmaps[node.sessionId];
    const clean = cleanRoadmapTranscripts.get(messages);
    if (
      clean &&
      clean.roadmap === currentRoadmap &&
      clean.length === messages.length &&
      clean.last === last &&
      clean.lastStatus === lastStatus
    ) {
      continue;
    }
    for (const message of messages) {
      if (scanned.has(message.id)) continue;
      if (!isSettledAssistantMessage(message)) continue;
      const current = next.roadmaps[node.sessionId];
      // Older than the roadmap the conductor already has: read before, or
      // superseded by a later block — either way not news. Nor is the very
      // message that roadmap came from, whatever time it carries now: a reply
      // read again from the log is stamped with the time of its last piece,
      // later than the one it had while it streamed, and reading it as newer
      // than itself announced an unchanged roadmap after every restart.
      if (
        current &&
        (message.created <= current.sourceCreatedAt ||
          isMessageKnownAs(message, (id) => id === current.sourceMessageId))
      ) {
        scanned.add(message.id);
        continue;
      }
      const text = getTextContent(message);
      // Without regard to case, as the reader matches the tag.
      if (!MENTIONS_ROADMAP_TAG.test(text)) {
        scanned.add(message.id);
        continue;
      }
      const parse = parseFlockRoadmap(text);
      scanned.add(message.id);
      if (parse.kind === "none") {
        // A roadmap the reply holds but does not show as its own: said once,
        // not dropped in silence. Informational, so the relay hands it to
        // the conductor with its next turn instead of waking it.
        const unread = unreadProtocolBlocks(text, ROADMAP_FENCE_TAG)[0];
        if (unread) {
          announceUnreadProtocolBlock({
            sessionId: node.sessionId,
            messageId: message.id,
            created: message.created,
            kind: "roadmap",
            reason: unread.reason,
          });
        }
        continue;
      }
      if (parse.kind === "invalid") {
        notify(
          node.sessionId,
          roadmapInvalidNoticeText(parse.detail),
          false,
          "warning",
        );
        continue;
      }
      const roadmap = applyRoadmapMessage(
        current,
        node.sessionId,
        message,
        parse.roadmap,
        Date.now(),
      );
      next = withRoadmap(next, roadmap);
      const progress = roadmapProgress(roadmap);
      notify(
        node.sessionId,
        roadmapUpdatedNoticeText({
          goal: roadmap.goal,
          done: progress.done,
          total: progress.total,
          status: roadmap.status,
        }),
        false,
        "warning",
      );
    }
    cleanRoadmapTranscripts.set(messages, {
      roadmap: next.roadmaps[node.sessionId],
      length: messages.length,
      last,
      lastStatus,
    });
  }
  return next;
}

/** Clears the process-local scan marks. Tests only. */
export function resetRoadmapSyncForTests(): void {
  scanned.clear();
  cleanRoadmapTranscripts = new WeakMap();
}
