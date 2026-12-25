import { create } from "zustand";

import {
  type ChatSession,
  useChatSessionStore,
} from "@/features/chat/stores/chatSessionStore";
import type { HarnessAgent } from "@/shared/api/harnessAgents";

import { useConductorGraphStore } from "./conductorGraphStore";
import type { RunStatus, SessionNode } from "./types";

type NodesById = Record<string, SessionNode>;

/** The own chat of an agent that a harness runs inside another chat. */
type AgentChat = ChatSession & { harnessAgent: HarnessAgent };
type AgentChats = ReadonlyMap<string, AgentChat>;

/** What the nodes were read from, and the nodes. */
interface Reading {
  sessions: readonly ChatSession[];
  graph: NodesById;
  chats: AgentChats;
  nodesById: NodesById;
}

const RUN_STATUS: Record<HarnessAgent["state"], RunStatus> = {
  running: "running",
  completed: "completed",
  failed: "failed",
  stopped: "stopped",
  interrupted: "cancelled",
};

function epochMs(iso: string | undefined): number | undefined {
  const at = iso ? Date.parse(iso) : Number.NaN;
  return Number.isFinite(at) ? at : undefined;
}

function agentNode(chat: AgentChat, chats: AgentChats): SessionNode {
  const agent = chat.harnessAgent;
  // The agents above this one, nearest first. One whose chat is not loaded
  // has no row to hang it under, so it hangs under the chat they all run in.
  const above: AgentChat[] = [];
  let next = chats.get(agent.parentSessionId);
  while (next && next !== chat && !above.includes(next)) {
    above.push(next);
    next = chats.get(next.harnessAgent.parentSessionId);
  }
  return {
    sessionId: chat.id,
    projectId: chat.projectId ?? "",
    role: "worker",
    managedBy: "harness",
    parentSessionId: above[0]?.id ?? agent.rootSessionId,
    rootConductorId: agent.rootSessionId,
    runId: null,
    harnessId: chat.executionTarget?.harnessId ?? "",
    displayName: chat.title,
    status: RUN_STATUS[agent.state],
    task:
      [agent.runName, agent.phase].filter(Boolean).join(" · ") || agent.kind,
    createdAt: epochMs(agent.startedAt),
    finishedAt: epochMs(agent.endedAt),
    anchorToolCallIds: [chat, ...above].flatMap(
      ({ harnessAgent }) => harnessAgent.toolCallId ?? [],
    ),
    harnessAgentId: agent.agentId,
    stopReason: agent.failure,
  };
}

/** The agents' chats among `sessions`: `before` itself while none changed. */
function readChats(
  sessions: readonly ChatSession[],
  before: AgentChats | undefined,
): AgentChats {
  const chats = new Map<string, AgentChat>();
  let news = false;
  for (const session of sessions) {
    if (!session.harnessAgent) continue;
    const chat = session as AgentChat;
    const held = before?.get(chat.id);
    news ||=
      held?.harnessAgent !== chat.harnessAgent ||
      held.title !== chat.title ||
      held.projectId !== chat.projectId ||
      held.executionTarget !== chat.executionTarget;
    chats.set(chat.id, chat);
  }
  return before && !news && chats.size === before.size ? before : chats;
}

function readNodes(
  graph: NodesById,
  chats: AgentChats,
  before: NodesById | undefined,
): NodesById {
  if (chats.size === 0) return graph;
  const nodesById = { ...graph };
  for (const chat of chats.values()) {
    const node = agentNode(chat, chats);
    const held = before?.[chat.id];
    nodesById[chat.id] =
      held && JSON.stringify(held) === JSON.stringify(node) ? held : node;
  }
  return nodesById;
}

function read(before?: Reading): Reading {
  const { sessions } = useChatSessionStore.getState();
  const graph = useConductorGraphStore.getState().nodesById;
  const chats =
    before && before.sessions === sessions
      ? before.chats
      : readChats(sessions, before?.chats);
  const nodesById =
    before && before.chats === chats && before.graph === graph
      ? before.nodesById
      : readNodes(graph, chats, before?.nodesById);
  return { sessions, graph, chats, nodesById };
}

let reading = read();

/**
 * Every agent that hangs under a chat, whoever runs it: the nodes of the
 * conductor graph, and the agents a harness runs inside a chat's own session,
 * which the host keeps chats for (`ChatSession.harnessAgent`).
 *
 * Whatever shows who works, and under whom, reads this. The conductor's own
 * machinery reads the graph: an agent of a harness is no step it scheduled,
 * and must not crowd its nodes out of the graph's bound.
 *
 * `nodesById` stays the same object while no agent has news. Chats change with
 * every streamed reply, and every list of agents hangs on its identity.
 */
export const useAgentNodeStore = create<{ nodesById: NodesById }>()(() => ({
  nodesById: reading.nodesById,
}));

function refresh(): void {
  const before = reading;
  reading = read(before);
  if (reading.nodesById !== before.nodesById) {
    useAgentNodeStore.setState({ nodesById: reading.nodesById });
  }
}

useChatSessionStore.subscribe(refresh);
useConductorGraphStore.subscribe(refresh);
