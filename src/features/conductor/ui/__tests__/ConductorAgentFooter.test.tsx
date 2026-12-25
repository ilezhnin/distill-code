import { act, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useChatStore } from "@/features/chat/stores/chatStore";
import { INITIAL_SESSION_CHAT_RUNTIME } from "@/shared/types/chat";
import type { Message } from "@/shared/types/messages";

import { CHIP_SUMMARY_THROTTLE_MS } from "../../brigadeChipSummary";
import type { SessionNode, StructuredReport } from "../../types";
import { ConductorAgentFooter } from "../ConductorAgentFooter";
import { useBrigadeChipSummary } from "../useBrigadeChipSummary";

function node(overrides: Partial<SessionNode> = {}): SessionNode {
  return {
    sessionId: "worker-1",
    projectId: "project",
    role: "worker",
    managedBy: "wave",
    parentSessionId: "conductor-1",
    rootConductorId: "conductor-1",
    runId: "run-1",
    harnessId: "claude-acp",
    displayName: "Scout · waveEngine",
    status: "running",
    createdAt: 1_000,
    ...overrides,
  };
}

function reading(file: string, status: "completed" | "in_progress"): Message {
  return {
    id: `a-${file}`,
    role: "assistant",
    created: 2,
    content: [
      {
        type: "toolRequest",
        id: `t-${file}`,
        name: `Read ${file}`,
        toolName: "Read",
        toolKind: "read",
        arguments: { file_path: file },
        status,
        locations: [{ path: file }],
      },
    ],
  };
}

function seedWorker(
  sessionId: string,
  messages: Message[],
  runtime: Partial<typeof INITIAL_SESSION_CHAT_RUNTIME>,
) {
  useChatStore.setState((state) => ({
    messagesBySession: { ...state.messagesBySession, [sessionId]: messages },
    sessionStateById: {
      ...state.sessionStateById,
      [sessionId]: { ...INITIAL_SESSION_CHAT_RUNTIME, ...runtime },
    },
  }));
}

const NO_REPORTS: Record<string, StructuredReport> = {};

describe("ConductorAgentFooter chips", () => {
  beforeEach(() => {
    useChatStore.setState({ messagesBySession: {}, sessionStateById: {} });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("says what a working worker is doing, with its spend and tool count", () => {
    seedWorker("worker-1", [reading("src/waveEngine.ts", "in_progress")], {
      chatState: "streaming",
      streamingMessageId: "a-src/waveEngine.ts",
      tokenState: {
        ...INITIAL_SESSION_CHAT_RUNTIME.tokenState,
        accumulatedTotal: 9_800,
      },
    });
    render(
      <ConductorAgentFooter
        nodes={[node()]}
        reportsByRunId={NO_REPORTS}
        onOpen={vi.fn()}
      />,
    );
    const chip = screen.getByTestId("brigade-chip");
    expect(chip).toHaveAttribute("data-status", "running");
    const summary = screen.getByTestId("brigade-chip-summary");
    expect(summary).toHaveTextContent("9.8k");
    expect(summary).toHaveTextContent("1 tool");
    expect(summary).toHaveTextContent("waveEngine.ts");
    expect(screen.queryByTestId("brigade-chip-reason")).not.toBeInTheDocument();
  });

  it("repeats every word a narrow chip may cut in its tooltip, each once", () => {
    const step = {
      role: "scout",
      subtask: "Read the wave engine and report.",
      access: "all",
      model: "claude-opus-5-6",
      effort: "high",
    } as const;
    const { rerender } = render(
      <ConductorAgentFooter
        nodes={[node({ stepIndex: 0, task: step.subtask })]}
        reportsByRunId={NO_REPORTS}
        planSteps={[step]}
      />,
    );
    const chip = screen.getByTestId("conductor-agent-chip");
    expect(chip.title.split("\n")).toEqual([
      "Scout · waveEngine",
      "sees earlier reports · claude-opus-5-6 · high",
      "Read the wave engine and report.",
    ]);

    rerender(
      <ConductorAgentFooter
        nodes={[node({ task: "Scout · waveEngine" })]}
        reportsByRunId={NO_REPORTS}
      />,
    );
    expect(chip.title).toBe("Scout · waveEngine");
  });

  it("holds the live words still between updates, and never the status", () => {
    vi.useFakeTimers();
    seedWorker("worker-1", [reading("src/a.ts", "in_progress")], {
      chatState: "streaming",
      streamingMessageId: "a-src/a.ts",
    });
    render(
      <ConductorAgentFooter
        nodes={[node()]}
        reportsByRunId={NO_REPORTS}
        onOpen={vi.fn()}
      />,
    );
    expect(screen.getByTestId("brigade-chip-summary")).toHaveTextContent(
      "a.ts",
    );

    act(() => {
      seedWorker(
        "worker-1",
        [reading("src/a.ts", "completed"), reading("src/b.ts", "in_progress")],
        { chatState: "streaming", streamingMessageId: "a-src/b.ts" },
      );
    });
    // Too soon: the chip still shows the previous step.
    expect(screen.getByTestId("brigade-chip-summary")).toHaveTextContent(
      "a.ts",
    );
    act(() => {
      vi.advanceTimersByTime(CHIP_SUMMARY_THROTTLE_MS);
    });
    expect(screen.getByTestId("brigade-chip-summary")).toHaveTextContent(
      "b.ts",
    );
    expect(screen.getByTestId("brigade-chip-summary")).toHaveTextContent(
      "2 tools",
    );
  });

  it("skips live renders between summaries but publishes errors and final counts immediately", () => {
    vi.useFakeTimers();
    const worker = node();
    const update = (i: number) => {
      const message = reading(`src/${i}.ts`, "in_progress");
      seedWorker(worker.sessionId, [message], {
        chatState: "streaming",
        streamingMessageId: message.id,
        tokenState: {
          ...INITIAL_SESSION_CHAT_RUNTIME.tokenState,
          accumulatedTotal: i,
        },
      });
    };
    update(1);
    let renders = 0;
    const { result } = renderHook(() => {
      renders++;
      return useBrigadeChipSummary(worker, undefined);
    });
    const initial = renders;
    for (let i = 2; i <= 100; i++) act(() => update(i));
    expect(renders).toBe(initial);
    act(() => {
      vi.advanceTimersByTime(CHIP_SUMMARY_THROTTLE_MS);
    });
    expect(result.current.summaryLabel).toContain("100.ts");
    act(() => update(101));
    act(() => {
      seedWorker(
        worker.sessionId,
        [
          reading("src/101.ts", "completed"),
          reading("src/102.ts", "completed"),
        ],
        { chatState: "error", error: "Bridge lost" },
      );
    });
    expect(result.current.status).toBe("failed");
    expect(result.current.reasonLabel).toBe("Bridge lost");
    expect(result.current.summaryLabel).toContain("2 tools");
    const failed = renders;
    act(() => {
      vi.advanceTimersByTime(CHIP_SUMMARY_THROTTLE_MS);
    });
    expect(renders).toBe(failed);
  });

  it("reads the latest worker transcript as soon as the graph settles", () => {
    vi.useFakeTimers();
    const worker = node();
    const runtime = {
      chatState: "streaming",
      streamingMessageId: "a-src/a.ts",
    } as const;
    const first = reading("src/a.ts", "in_progress");
    seedWorker(worker.sessionId, [first], runtime);
    const { result, rerender } = renderHook(
      (value) => useBrigadeChipSummary(value, undefined),
      { initialProps: worker },
    );
    act(() => {
      seedWorker(
        worker.sessionId,
        [first, reading("src/b.ts", "completed")],
        runtime,
      );
    });
    expect(result.current.summaryLabel).toContain("1 tool");
    rerender({ ...worker, status: "completed", finishedAt: 13_000 });
    expect(result.current.status).toBe("completed");
    expect(result.current.summaryLabel).toContain("2 tools");
    expect(result.current.summaryLabel).toContain("12s");
  });

  it("never leaves a chip at working after the worker's bridge died", () => {
    seedWorker(
      "worker-1",
      [
        {
          id: "a-last",
          role: "assistant",
          created: 3,
          content: [{ type: "text", text: "Reading the engine next." }],
          metadata: {
            completionStatus: "error",
            failureReason: "Agent process exited unexpectedly (exit code 1).",
          },
        },
      ],
      {
        chatState: "error",
        error: "Agent process exited unexpectedly (exit code 1).",
      },
    );
    render(
      <ConductorAgentFooter
        nodes={[node({ status: "running" })]}
        reportsByRunId={NO_REPORTS}
        onOpen={vi.fn()}
        onStop={vi.fn()}
      />,
    );
    const chip = screen.getByTestId("brigade-chip");
    expect(chip).toHaveAttribute("data-status", "failed");
    expect(screen.getByTestId("brigade-chip-reason")).toHaveTextContent(
      "Agent process exited unexpectedly (exit code 1).",
    );
    // A run that is gone offers nothing to stop.
    expect(
      screen.queryByTestId("conductor-agent-stop"),
    ).not.toBeInTheDocument();
  });

  it("gives a finished worker its duration and a blocked one its reason", () => {
    seedWorker("worker-1", [reading("src/a.ts", "completed")], {
      chatState: "idle",
    });
    seedWorker("worker-2", [], { chatState: "idle" });
    const reports: Record<string, StructuredReport> = {
      "run-2": {
        runId: "run-2",
        status: "blocked",
        reason: "The brief names a file that does not exist.",
        summary: "",
        decisions: [],
        artifacts: [],
        risks: [],
        needsOperator: true,
        nextSuggestedTask: null,
      },
    };
    render(
      <ConductorAgentFooter
        nodes={[
          node({ status: "completed", finishedAt: 1_000 + 130_000 }),
          node({
            sessionId: "worker-2",
            runId: "run-2",
            displayName: "Builder",
            status: "completed",
          }),
        ]}
        reportsByRunId={reports}
        onOpen={vi.fn()}
      />,
    );
    const chips = screen.getAllByTestId("brigade-chip");
    expect(chips[0]).toHaveAttribute("data-status", "completed");
    expect(chips[0]).toHaveTextContent("1 tool · 2m 10s");
    expect(chips[1]).toHaveAttribute("data-status", "blocked");
    expect(chips[1]).toHaveTextContent(
      "The brief names a file that does not exist.",
    );
  });
});

describe("chips of agents a harness runs inside the chat", () => {
  const agent = (overrides: Partial<SessionNode>) =>
    node({ managedBy: "harness", runId: null, ...overrides });

  it("open the agent's chat, and offer no Stop that would do nothing", () => {
    const onOpen = vi.fn();
    render(
      <ConductorAgentFooter
        nodes={[agent({ displayName: "Snow ideas" })]}
        reportsByRunId={NO_REPORTS}
        onOpen={onOpen}
        onStop={vi.fn()}
      />,
    );
    screen.getByTestId("conductor-agent-chip").click();
    expect(onOpen).toHaveBeenCalledWith("worker-1", "openInTab");
    expect(
      screen.queryByTestId("conductor-agent-stop"),
    ).not.toBeInTheDocument();
  });

  it("say why an agent is gone, though its own chat was never opened", () => {
    render(
      <ConductorAgentFooter
        nodes={[
          agent({ sessionId: "stopped", status: "stopped" }),
          agent({ sessionId: "interrupted", status: "cancelled" }),
          agent({
            sessionId: "refused",
            status: "failed",
            stopReason: "The model is not available.",
          }),
        ]}
        reportsByRunId={NO_REPORTS}
        onOpen={vi.fn()}
      />,
    );
    expect(
      screen
        .getAllByTestId("brigade-chip-reason")
        .map((reason) => reason.textContent),
    ).toEqual([
      "· Stopped from the chat it worked in",
      "· The session it worked in ended first",
      "· The model is not available.",
    ]);
  });
});

describe("ConductorAgentFooter wave folding", () => {
  beforeEach(() => {
    useChatStore.setState({ messagesBySession: {}, sessionStateById: {} });
  });

  function waveNodes(
    wave: number,
    status: SessionNode["status"],
  ): SessionNode[] {
    return [0, 1].map((step) =>
      node({
        sessionId: `w${wave}-s${step}`,
        runId: `run-${wave}-${step}`,
        waveId: `wave-${wave}`,
        stepIndex: step,
        displayName: `Wave ${wave} step ${step}`,
        status: step === 1 && status === "completed" ? "cancelled" : status,
        createdAt: 1_000 + wave * 10 + step,
      }),
    );
  }

  const waveIds = () =>
    screen
      .getAllByTestId("conductor-agent-footer-wave")
      .map((wave) => wave.getAttribute("data-wave-id"));

  it("draws three waves in full without a fold", () => {
    render(
      <ConductorAgentFooter
        nodes={[0, 1, 2].flatMap((wave) => waveNodes(wave, "completed"))}
        reportsByRunId={NO_REPORTS}
      />,
    );
    expect(waveIds()).toEqual(["wave-0", "wave-1", "wave-2"]);
    expect(
      screen.queryByTestId("conductor-earlier-waves"),
    ).not.toBeInTheDocument();
  });

  it("folds older finished waves into one line and keeps working ones out", () => {
    render(
      <ConductorAgentFooter
        nodes={[
          ...waveNodes(0, "completed"),
          ...waveNodes(1, "running"),
          ...waveNodes(2, "completed"),
          ...waveNodes(3, "completed"),
          ...waveNodes(4, "completed"),
          ...waveNodes(5, "completed"),
        ]}
        reportsByRunId={NO_REPORTS}
      />,
    );
    // Waves 0 and 2 are finished and older than the newest three; wave 1 is
    // still working, so it stays drawn even though it is old.
    expect(waveIds()).toEqual(["wave-1", "wave-3", "wave-4", "wave-5"]);
    const fold = screen.getByTestId("conductor-earlier-waves");
    expect(fold).toHaveTextContent("2 earlier waves");
    expect(fold).toHaveTextContent("2 done");
    expect(fold).toHaveTextContent("2 stopped or failed");

    act(() => {
      fold.click();
    });
    expect(waveIds()).toEqual([
      "wave-0",
      "wave-2",
      "wave-1",
      "wave-3",
      "wave-4",
      "wave-5",
    ]);
  });

  it("folds a plain chat's older finished agents, never its working ones", () => {
    const agents = [0, 1, 2, 3, 4, 5].map((index) =>
      node({
        sessionId: `agent-${index}`,
        runId: `agent-run-${index}`,
        managedBy: "ui",
        displayName: `Agent ${index}`,
        status: index === 1 ? "failed" : "completed",
        createdAt: 1_000 + index,
      }),
    );
    agents.push(
      node({
        sessionId: "agent-busy",
        runId: "agent-run-busy",
        managedBy: "ui",
        displayName: "Agent busy",
        status: "running",
        createdAt: 900,
      }),
    );
    render(<ConductorAgentFooter nodes={agents} reportsByRunId={NO_REPORTS} />);
    const fold = screen.getByTestId("conductor-earlier-agents");
    expect(fold).toHaveTextContent("3 earlier agents");
    expect(fold).toHaveTextContent("2 done");
    expect(fold).toHaveTextContent("1 stopped or failed");
    // The three newest finished agents and the working one stay drawn.
    expect(screen.getAllByTestId("brigade-chip")).toHaveLength(4);

    act(() => {
      fold.click();
    });
    expect(screen.getAllByTestId("brigade-chip")).toHaveLength(7);
  });

  it("leaves working agents to the list above the composer while it shows them", () => {
    const nodes = [
      node({ sessionId: "done", displayName: "Done", status: "completed" }),
      node({ sessionId: "busy-1", displayName: "Busy one", status: "running" }),
      node({ sessionId: "busy-2", displayName: "Busy two", status: "waiting" }),
    ];
    const { rerender } = render(
      <ConductorAgentFooter
        nodes={nodes}
        reportsByRunId={NO_REPORTS}
        workingListedBelow
      />,
    );
    expect(screen.getAllByTestId("brigade-chip")).toHaveLength(1);
    expect(
      screen.getByTestId("conductor-working-listed-below"),
    ).toHaveTextContent("2 more working");
    // The totals still count everyone.
    expect(screen.getByTestId("conductor-stats")).toHaveTextContent(
      "2 working",
    );

    // With nobody finished, the line does not count the same agents again.
    rerender(
      <ConductorAgentFooter
        nodes={nodes.slice(1)}
        reportsByRunId={NO_REPORTS}
        workingListedBelow
      />,
    );
    expect(screen.queryByTestId("brigade-chip")).not.toBeInTheDocument();
    expect(
      screen.getByTestId("conductor-working-listed-below"),
    ).toHaveTextContent(/^Listed above the message box$/);

    rerender(
      <ConductorAgentFooter nodes={nodes} reportsByRunId={NO_REPORTS} />,
    );
    expect(screen.getAllByTestId("brigade-chip")).toHaveLength(3);
    expect(
      screen.queryByTestId("conductor-working-listed-below"),
    ).not.toBeInTheDocument();
  });
});
