import { beforeEach, describe, expect, it } from "vitest";

import {
  type ChatSession,
  useChatSessionStore,
} from "@/features/chat/stores/chatSessionStore";
import { parseHarnessAgent } from "@/shared/api/harnessAgents";

import { useAgentNodeStore } from "./agentNodeStore";
import { workingChildCountForSession } from "./brigadeActivity";
import { useConductorGraphStore } from "./conductorGraphStore";
import { footerAgentNodes } from "./sessionVisibility";
import type { SessionNode } from "./types";

function chat(id: string, agent?: Record<string, unknown>): ChatSession {
  return {
    id,
    title: `Title of ${id}`,
    createdAt: "2026-12-24T20:00:00.000Z",
    updatedAt: "2026-12-24T20:00:00.000Z",
    messageCount: 1,
    harnessAgent: agent && parseHarnessAgent(agent),
  };
}

function agentChat(id: string, agent: Record<string, unknown> = {}) {
  return chat(id, {
    rootSessionId: "chat",
    parentSessionId: "chat",
    agentId: `${id}-in-the-harness`,
    toolCallId: `${id}-call`,
    state: "running",
    startedAt: "2026-12-24T20:32:00.000Z",
    ...agent,
  });
}

const nodesById = () => useAgentNodeStore.getState().nodesById;
const shownUnder = (id: string) =>
  footerAgentNodes(nodesById(), nodesById()[id], [id]).map(
    (node) => node.sessionId,
  );

describe("useAgentNodeStore", () => {
  beforeEach(() => {
    useConductorGraphStore.setState({ nodesById: {} });
    useChatSessionStore.setState({ sessions: [] });
  });

  it("hangs every agent a harness runs under the chat that started it", () => {
    useChatSessionStore.setState({
      sessions: [
        chat("chat"),
        agentChat("lead", { runName: "festive-gifs", phase: "Research" }),
        agentChat("helper", {
          parentSessionId: "lead",
          state: "failed",
          failure: "429 Too Many Requests",
          endedAt: "2026-12-24T20:40:00.000Z",
        }),
      ],
    });

    // An ordinary chat has no node, and shows its agents all the same.
    expect(nodesById().chat).toBeUndefined();
    expect(shownUnder("chat")).toEqual(["lead"]);
    expect(shownUnder("lead")).toEqual(["helper"]);
    expect(workingChildCountForSession(nodesById(), "chat")).toBe(1);
    expect(workingChildCountForSession(nodesById(), "lead")).toBe(0);
    expect(nodesById().lead).toMatchObject({
      managedBy: "harness",
      displayName: "Title of lead",
      task: "festive-gifs · Research",
      status: "running",
      anchorToolCallIds: ["lead-call"],
      harnessAgentId: "lead-in-the-harness",
    });
    expect(nodesById().helper).toMatchObject({
      rootConductorId: "chat",
      status: "failed",
      stopReason: "429 Too Many Requests",
      finishedAt: Date.parse("2026-12-24T20:40:00.000Z"),
      // The chat's own transcript only knows the call that started the lead.
      anchorToolCallIds: ["helper-call", "lead-call"],
    });
  });

  it("hangs an agent under the chat it works in until the agent above it is loaded", () => {
    const helper = agentChat("helper", { parentSessionId: "lead" });
    useChatSessionStore.setState({ sessions: [chat("chat"), helper] });
    expect(shownUnder("chat")).toEqual(["helper"]);

    useChatSessionStore.setState({
      sessions: [chat("chat"), helper, agentChat("lead")],
    });
    expect(shownUnder("chat")).toEqual(["lead"]);
    expect(shownUnder("lead")).toEqual(["helper"]);
  });

  it("stays the same while the chats stream and no agent has news", () => {
    const agent = agentChat("lead");
    useChatSessionStore.setState({ sessions: [chat("chat"), agent] });
    const before = nodesById();

    useChatSessionStore.setState({
      sessions: [
        { ...chat("chat"), messageCount: 2 },
        { ...agent, messageCount: 7 },
      ],
    });
    expect(nodesById()).toBe(before);

    useChatSessionStore.setState({
      sessions: [chat("chat"), agentChat("lead", { state: "completed" })],
    });
    expect(nodesById().lead.status).toBe("completed");
  });

  it("shows the conductor's agents beside them and leaves its graph alone", () => {
    const worker = {
      sessionId: "worker",
      role: "worker",
      managedBy: "wave",
      parentSessionId: "chat",
    } as SessionNode;
    useConductorGraphStore.setState({ nodesById: { worker } });
    useChatSessionStore.setState({
      sessions: [chat("chat"), agentChat("lead")],
    });

    expect(shownUnder("chat")).toEqual(["worker", "lead"]);
    expect(nodesById().worker).toBe(worker);
    expect(useConductorGraphStore.getState().nodesById).toEqual({ worker });
  });
});
