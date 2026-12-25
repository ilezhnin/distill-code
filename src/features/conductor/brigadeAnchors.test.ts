import { describe, expect, it } from "vitest";

import type { Message } from "@/shared/types/messages";

import { groupBrigadeNodesByHostMessage } from "./brigadeAnchors";
import type { SessionNode } from "./types";

function reply(id: string, agentMessageIds?: string[]): Message {
  return {
    id,
    role: "assistant",
    created: 1,
    content: [{ type: "text", text: "A plan." }],
    metadata: {
      completionStatus: "completed",
      ...(agentMessageIds ? { agentMessageIds } : {}),
    },
  };
}

function child(sessionId: string, anchorMessageId: string): SessionNode {
  return {
    sessionId,
    projectId: "project",
    role: "worker",
    managedBy: "wave",
    parentSessionId: "conductor-1",
    rootConductorId: "conductor-1",
    runId: `run-${sessionId}`,
    harnessId: "goose",
    displayName: sessionId,
    status: "completed",
    anchorMessageId,
  };
}

describe("groupBrigadeNodesByHostMessage", () => {
  it("keeps a wave on the reply that planned it when the anchor is an id its agent gave it", () => {
    // A wave planned while replies were named by their agent is anchored
    // under that name; the reply reads under the host's id now.
    const messages = [
      reply("host-reply-1", ["msg_first", "msg_last"]),
      reply("host-reply-2"),
    ];
    const grouped = groupBrigadeNodesByHostMessage(
      [
        child("old-wave-child", "msg_last"),
        child("new-wave-child", "host-reply-2"),
      ],
      messages,
    );

    expect(grouped.get("host-reply-1")?.map((node) => node.sessionId)).toEqual([
      "old-wave-child",
    ]);
    expect(grouped.get("host-reply-2")?.map((node) => node.sessionId)).toEqual([
      "new-wave-child",
    ]);
  });

  it("keeps an agent a harness runs on the reply whose call started it", () => {
    const calling = (id: string, callId: string): Message => ({
      ...reply(id),
      content: [
        {
          type: "toolRequest",
          id: callId,
          name: "Agent",
          arguments: {},
          status: "completed",
        },
      ],
    });
    const agent = (sessionId: string, anchorToolCallIds: string[]) => ({
      ...child(sessionId, ""),
      managedBy: "harness" as const,
      anchorMessageId: undefined,
      anchorToolCallIds,
    });

    const grouped = groupBrigadeNodesByHostMessage(
      [
        agent("lead", ["call-1"]),
        // Started by the lead: this transcript never saw its call.
        agent("helper", ["call-of-the-lead", "call-1"]),
        agent("other", ["call-2"]),
      ],
      [calling("reply-1", "call-1"), calling("reply-2", "call-2")],
    );

    const shown = (id: string) =>
      grouped.get(id)?.map((node) => node.sessionId);
    expect(shown("reply-1")).toEqual(["lead", "helper"]);
    expect(shown("reply-2")).toEqual(["other"]);
  });
});
