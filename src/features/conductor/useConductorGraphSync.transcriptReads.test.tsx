import { renderHook } from "@testing-library/react";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";

import type { SessionNode, StructuredReport } from "./types";

vi.mock("@/shared/api/acp", () => ({
  acpGetSessionInfo: vi.fn(async () => {
    throw new Error("not available in tests");
  }),
}));

const nativeTask = vi.hoisted(() => vi.fn());
vi.mock("@/features/benchmarks/lib/executorSelection", () => ({
  executorSelection: { get: vi.fn(async () => null) },
}));
vi.mock("@/features/benchmarks/lib/ownedTaskExecution", () => ({
  ownedTaskExecution: {
    getMode: vi.fn(async () => null),
    get: nativeTask,
    status: vi.fn(async () => null),
  },
}));

const loadSessionMessages = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/features/chat/lib/sessionActivation", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/features/chat/lib/sessionActivation")
  >()),
  loadSessionMessages,
}));

const CONDUCTOR_ID = "conductor-1";

function stoppedStep(index: number): SessionNode {
  return {
    sessionId: `step-${index}`,
    projectId: "project",
    role: "worker",
    managedBy: "wave",
    parentSessionId: CONDUCTOR_ID,
    rootConductorId: CONDUCTOR_ID,
    runId: `run-${index}`,
    harnessId: "claude-acp",
    displayName: `Step ${index}`,
    status: "cancelled",
    waveId: "wave-1",
    stepIndex: index,
  };
}

function cancelledReport(runId: string): StructuredReport {
  return {
    runId,
    status: "cancelled",
    summary: "The agent was cancelled.",
    decisions: [],
    artifacts: [],
    risks: [],
    needsOperator: false,
    nextSuggestedTask: null,
    synthesized: true,
  };
}

async function loadModules() {
  vi.resetModules();
  const [
    { useConductorGraphSync },
    { useConductorGraphStore },
    { useChatStore },
    { useChatSessionStore },
  ] = await Promise.all([
    import("./useConductorGraphSync"),
    import("./conductorGraphStore"),
    import("@/features/chat/stores/chatStore"),
    import("@/features/chat/stores/chatSessionStore"),
  ]);
  useChatSessionStore.setState({ hasHydratedSessions: true });
  useChatStore.setState({
    hasHydratedMessageQueues: true,
    messagesBySession: {},
    sessionStateById: {},
  });
  useConductorGraphStore.setState({ nodesById: {}, reportsByRunId: {} });
  loadSessionMessages.mockClear();
  return {
    useConductorGraphSync,
    useConductorGraphStore,
    useChatStore,
    useChatSessionStore,
  };
}

describe("useConductorGraphSync transcript reads", () => {
  it("does not rescan settled workers for another chat's streamed text", async () => {
    const {
      useConductorGraphSync,
      useConductorGraphStore,
      useChatStore,
      useChatSessionStore,
    } = await loadModules();
    const runStatus = await import("./runStatus");
    const waveRunner = await import("./waveRunner");
    const digestPublisher = await import("./digestPublisher");
    const nodesById: Record<string, SessionNode> = {};
    const reportsByRunId: Record<string, StructuredReport> = {};
    for (let index = 0; index < 500; index++) {
      const node = stoppedStep(index);
      if (index < 5) node.status = "running";
      nodesById[node.sessionId] = node;
      const runId = `run-${index}`;
      reportsByRunId[runId] = cancelledReport(runId);
    }
    useConductorGraphStore.setState({ nodesById, reportsByRunId });
    useChatSessionStore.setState({
      sessions: Array.from({ length: 1_800 }, (_, i) => ({
        id: i < 50 ? `step-${i}` : `chat-${i}`,
        title: `Step ${i}`,
        createdAt: "2026-09-30",
        updatedAt: "2026-09-30",
        messageCount: 1,
      })),
    });
    useChatStore.setState({
      activeSessionId: "chat-999",
      isViewingActiveSession: true,
      messagesBySession: {
        "chat-999": [
          { id: "answer", role: "assistant", created: 1, content: [] },
        ],
      },
    });
    const chat = useChatStore.getState();
    for (let i = 0; i < 5; i++) chat.setChatState(`step-${i}`, "streaming");
    chat.setStreamingMessageId("chat-999", "answer");
    const tick = vi.spyOn(waveRunner, "runWaveEngineTick");
    const publish = vi.spyOn(digestPublisher, "publishTerminalGroupDigests");
    let nested = false;
    const unsubscribe = useChatStore.subscribe(() => {
      if (!nested) return;
      nested = false;
      chat.updateStreamingText("chat-999", "second");
    });
    const { unmount } = renderHook(() => useConductorGraphSync());
    const summaries = vi.spyOn(runStatus, "lastCompletedAssistantSummary");
    const reports = vi.spyOn(useConductorGraphStore.getState(), "getReport");
    tick.mockClear();
    publish.mockClear();
    act(() => {
      for (let token = 0; token < 10; token++)
        chat.updateStreamingText("chat-999", "x");
    });
    expect(tick).toHaveBeenCalledTimes(10);
    expect(publish).toHaveBeenCalledTimes(10);
    expect({
      summaries: summaries.mock.calls.length,
      reports: reports.mock.calls.length,
    }).toEqual({ summaries: 50, reports: 0 });

    // An earlier listener writes another chunk before this subscription runs.
    // The latest transcript should still trigger exactly one tick.
    nested = true;
    act(() => chat.updateStreamingText("chat-999", "first"));
    unsubscribe();
    expect(tick).toHaveBeenCalledTimes(11);

    // A live child still settles on its own change, with the real report.
    act(() => {
      chat.addMessage("step-0", {
        id: "worker-reply",
        role: "assistant",
        created: 2,
        content: [{ type: "text", text: "The work is done." }],
      });
      chat.setChatState("step-0", "idle");
    });
    expect(useConductorGraphStore.getState().getNode("step-0")?.status).toBe(
      "completed",
    );
    expect(useConductorGraphStore.getState().getReport("run-0")?.summary).toBe(
      "The work is done.",
    );

    unmount();
    waveRunner.resetWaveRunnerForTests();
  });

  it("rechecks a native worker whose owner arrives before its session row", async () => {
    const { useConductorGraphSync, useConductorGraphStore, useChatStore } =
      await loadModules();
    const { observeExecutionOwner } = await import(
      "@/features/chat/lib/executionOwnership"
    );
    const requestKey = "owned-task:late";
    const node = { ...stoppedStep(1), runId: requestKey };
    const { sessionId } = node;
    nativeTask.mockResolvedValue({
      session: { owned: { sessionId, ownerId: "task:late" } },
      binding: {
        request: {
          requestKey,
          surface: "wave",
          contextId: `${CONDUCTOR_ID}:wave:test`,
          waveMode: { contextId: CONDUCTOR_ID },
        },
      },
    });
    useConductorGraphStore.setState({
      nodesById: { [sessionId]: node },
      reportsByRunId: { [requestKey]: cancelledReport(requestKey) },
    });
    const chat = useChatStore.getState();
    chat.addMessage("ordinary", {
      id: "answer",
      role: "assistant",
      created: 1,
      content: [],
    });
    chat.setStreamingMessageId("ordinary", "answer");
    const { unmount } = renderHook(() => useConductorGraphSync());
    observeExecutionOwner(sessionId, { kind: "task", id: "task:late" });
    await act(async () => chat.updateStreamingText("ordinary", "again"));
    expect(nativeTask).toHaveBeenCalledWith("late");
    unmount();
  });

  it("does not read a reported step's transcript again once the cache dropped it", async () => {
    const { useConductorGraphSync, useConductorGraphStore, useChatStore } =
      await loadModules();
    // Nothing of the steps is in the message cache: a long conductor has more
    // stopped steps than the cache has room for.
    const graph = useConductorGraphStore.getState();
    for (let index = 0; index < 3; index += 1) {
      graph.registerNode(stoppedStep(index));
      // The report the sync wrote back when the transcript was in the cache.
      graph.attachReport(cancelledReport(`run-${index}`));
    }

    renderHook(() => useConductorGraphSync());
    // Every streamed token of any chat runs the pass again.
    for (let token = 0; token < 5; token += 1) {
      await act(async () => {
        useChatStore.getState().addMessage("someone-else", {
          id: `token-${token}`,
          role: "assistant",
          created: token,
          content: [{ type: "text", text: "…" }],
        });
      });
    }

    expect(loadSessionMessages).not.toHaveBeenCalled();
    expect(useConductorGraphStore.getState().reportsByRunId["run-0"]).toEqual(
      expect.objectContaining({ summary: "The agent was cancelled." }),
    );
  });

  it("does not rescan settled workers or unchanged conductor transcripts when running wave workers stream and update subtitles", async () => {
    const {
      useConductorGraphSync,
      useConductorGraphStore,
      useChatStore,
      useChatSessionStore,
    } = await loadModules();
    const runStatus = await import("./runStatus");
    const waveDetection = await import("./waveDetection");
    const nodesById: Record<string, SessionNode> = {
      [CONDUCTOR_ID]: {
        sessionId: CONDUCTOR_ID,
        projectId: "project",
        role: "conductor",
        managedBy: "ui",
        parentSessionId: null,
        rootConductorId: CONDUCTOR_ID,
        runId: null,
        harnessId: "claude-acp",
        displayName: "Conductor",
        status: "completed",
      },
    };
    const reportsByRunId: Record<string, StructuredReport> = {};
    for (let index = 0; index < 500; index += 1) {
      const node = stoppedStep(index);
      if (index < 5) node.status = "running";
      nodesById[node.sessionId] = node;
      if (index >= 5) {
        reportsByRunId[`run-${index}`] = cancelledReport(`run-${index}`);
      }
    }
    useConductorGraphStore.setState({ nodesById, reportsByRunId });
    useChatSessionStore.setState({
      sessions: [
        {
          id: CONDUCTOR_ID,
          title: "Conductor",
          createdAt: "2026-09-30T00:00:00.000Z",
          updatedAt: "2026-09-30T00:00:00.000Z",
          messageCount: 100,
        },
        ...Array.from({ length: 500 }, (_, i) => ({
          id: `step-${i}`,
          title: `Step ${i}`,
          createdAt: "2026-09-30T00:00:00.000Z",
          updatedAt: "2026-09-30T00:00:00.000Z",
          messageCount: 1,
        })),
      ],
    });
    useChatStore.setState({
      activeSessionId: CONDUCTOR_ID,
      isViewingActiveSession: true,
      messagesBySession: {
        [CONDUCTOR_ID]: Array.from({ length: 100 }, (_, i) => ({
          id: `c-msg-${i}`,
          role: "assistant" as const,
          created: i + 1,
          content: [{ type: "text" as const, text: `Prose turn ${i}` }],
          metadata: { completionStatus: "completed" as const },
        })),
        "step-0": [
          {
            id: "w-stream-0",
            role: "assistant",
            created: 1,
            content: [{ type: "text", text: "working" }],
            metadata: { completionStatus: "inProgress" },
          },
        ],
      },
    });
    const chat = useChatStore.getState();
    for (let i = 0; i < 5; i += 1) {
      chat.setChatState(`step-${i}`, "streaming");
    }
    chat.setStreamingMessageId("step-0", "w-stream-0");

    const { unmount } = renderHook(() => useConductorGraphSync());
    const summaries = vi.spyOn(runStatus, "lastCompletedAssistantSummary");
    const detectPlans = vi.spyOn(waveDetection, "detectWavePlanCandidates");
    const reports = vi.spyOn(useConductorGraphStore.getState(), "getReport");

    act(() => {
      for (let i = 0; i < 10; i += 1) {
        useChatSessionStore
          .getState()
          .patchSession("step-0", { subtitle: `chunk ${i}` });
        chat.updateStreamingText("step-0", "x");
      }
    });

    expect(summaries.mock.calls.length).toBe(50);
    expect(reports.mock.calls.length).toBe(0);
    expect(detectPlans).not.toHaveBeenCalled();
    unmount();
  });
});
