import { beforeEach, describe, expect, it, vi } from "vitest";

import { scheduleChildCleanup } from "@/features/cron/childCleanup";
import { getCronJobs, resetCronStoreForTests } from "@/features/cron/cronStore";
import { useChatStore } from "@/features/chat/stores/chatStore";
import { i18n } from "@/shared/i18n";

import { useConductorGraphStore } from "./conductorGraphStore";
import type { SessionNode, StructuredReport } from "./types";

const deliverEnvelope = vi.hoisted(() => vi.fn());
vi.mock("./digestDelivery", () => ({
  deliverEnvelope,
  classifyDigestDispatchError: () => ({ status: "failed" as const }),
}));

const { publishTerminalGroupDigests, resetDigestPublisherForTests } =
  await import("./digestPublisher");

const PARENT = "conductor-1";

function node(over: Partial<SessionNode> & { sessionId: string }): SessionNode {
  return {
    projectId: "project",
    role: "orchestrator",
    managedBy: "ui",
    parentSessionId: PARENT,
    rootConductorId: PARENT,
    runId: `run-${over.sessionId}`,
    harnessId: "goose",
    displayName: over.sessionId,
    status: "completed",
    ...over,
  };
}

function report(runId: string, summary: string): StructuredReport {
  return {
    runId,
    status: "completed",
    summary,
    decisions: [],
    artifacts: [],
    risks: [],
    needsOperator: false,
    nextSuggestedTask: null,
  };
}

function workersFor(parentSessionId: string): SessionNode[] {
  return useConductorGraphStore
    .getState()
    .getChildren(parentSessionId)
    .filter((candidate) => candidate.role === "worker");
}

function notices(sessionId: string): string[] {
  return (useChatStore.getState().messagesBySession[sessionId] ?? []).flatMap(
    (message) =>
      message.content.flatMap((block) =>
        block.type === "systemNotification" ? [block.text] : [],
      ),
  );
}

describe("publishTerminalGroupDigests", () => {
  beforeEach(async () => {
    await i18n.loadNamespaces("chat");
    resetDigestPublisherForTests();
    resetCronStoreForTests();
    deliverEnvelope.mockReset();
    deliverEnvelope.mockResolvedValue({ status: "dispatched" as const });
    useChatStore.setState({ messagesBySession: {} });
    useConductorGraphStore.setState({ nodesById: {}, reportsByRunId: {} });
  });

  it("publishes a turn exactly once, however often the sync fires", async () => {
    const graph = useConductorGraphStore.getState();
    graph.registerNode(node({ sessionId: "orch-1", anchorMessageId: "msg-1" }));
    graph.attachReport(report("run-orch-1", "Legacy work done"));

    publishTerminalGroupDigests(workersFor);
    publishTerminalGroupDigests(workersFor);
    await Promise.resolve();
    publishTerminalGroupDigests(workersFor);
    await Promise.resolve();

    expect(deliverEnvelope).toHaveBeenCalledTimes(1);
    expect(
      useConductorGraphStore.getState().getReport("run-orch-1")
        ?.publishedToParent,
    ).toBe(true);
  });

  it("delivers a flockctl child's result to the ordinary chat that started it", async () => {
    // The chat has no node of its own; its child names it as parent and root.
    const graph = useConductorGraphStore.getState();
    graph.registerNode(
      node({
        sessionId: "brigade-1",
        role: "worker",
        managedBy: "agent-cli",
        parentSessionId: "plain-chat",
        rootConductorId: "plain-chat",
        status: "running",
      }),
    );
    graph.attachReport(report("run-brigade-1", "Release notes drafted"));

    publishTerminalGroupDigests(workersFor);
    await Promise.resolve();
    expect(deliverEnvelope).not.toHaveBeenCalled();

    graph.patchNode("brigade-1", { status: "completed" });
    publishTerminalGroupDigests(workersFor);
    publishTerminalGroupDigests(workersFor);
    await Promise.resolve();

    expect(deliverEnvelope).toHaveBeenCalledTimes(1);
    const [parentSessionId, text] = deliverEnvelope.mock.calls[0] ?? [];
    expect(parentSessionId).toBe("plain-chat");
    expect(text).toContain("Release notes drafted");
  });

  it("waits for every leaf of the turn to finish", async () => {
    const graph = useConductorGraphStore.getState();
    graph.registerNode(node({ sessionId: "orch-1", anchorMessageId: "msg-1" }));
    graph.registerNode(
      node({
        sessionId: "w-1",
        role: "worker",
        parentSessionId: "orch-1",
        status: "running",
      }),
    );
    graph.attachReport(report("run-w-1", "half done"));

    publishTerminalGroupDigests(workersFor);
    await Promise.resolve();
    expect(deliverEnvelope).not.toHaveBeenCalled();

    graph.patchNode("w-1", { status: "completed" });
    publishTerminalGroupDigests(workersFor);
    await Promise.resolve();
    expect(deliverEnvelope).toHaveBeenCalledTimes(1);
  });

  it("distinguishes queued sibling reports from the same parent turn", async () => {
    const graph = useConductorGraphStore.getState();
    deliverEnvelope.mockResolvedValue({ status: "queued" });
    for (const id of ["a", "b"]) {
      graph.registerNode(
        node({
          sessionId: id,
          role: "worker",
          managedBy: "agent-cli",
          anchorMessageId: "same",
        }),
      );
      graph.attachReport(report(`run-${id}`, "Done"));
      scheduleChildCleanup(id);
    }
    publishTerminalGroupDigests(workersFor);
    await Promise.resolve();
    const [job] = Object.values(getCronJobs());
    const markers = job.cleanupTargets?.map(
      ({ handoff }) => handoff && handoff !== "delivered" && handoff.marker,
    );
    expect(markers).toEqual(
      deliverEnvelope.mock.calls.map(([, text]) => text.split("\n")[0]),
    );
    expect(new Set(markers).size).toBe(2);
  });

  it("ignores wave children — the wave publishes its own digest", async () => {
    const graph = useConductorGraphStore.getState();
    graph.registerNode(
      node({
        sessionId: "w-1",
        role: "worker",
        managedBy: "wave",
        waveId: "wave-1",
        stepIndex: 0,
        anchorMessageId: "plan-1",
      }),
    );
    graph.attachReport(report("run-w-1", "wave work"));

    publishTerminalGroupDigests(workersFor);
    await Promise.resolve();
    expect(deliverEnvelope).not.toHaveBeenCalled();
  });

  it("shows the digest in a notice when delivery fails outright", async () => {
    deliverEnvelope.mockResolvedValue({
      status: "failed" as const,
      detail: "No session.",
    });
    const graph = useConductorGraphStore.getState();
    graph.registerNode(node({ sessionId: "orch-1", anchorMessageId: "msg-1" }));
    graph.attachReport(report("run-orch-1", "Legacy work done"));

    publishTerminalGroupDigests(workersFor);
    await Promise.resolve();
    await Promise.resolve();

    const text = notices(PARENT).join("\n");
    expect(text).toContain("No session.");
    // The report is flagged published, so the notice is the only copy left.
    expect(text).toContain("Legacy work done");
  });
});
