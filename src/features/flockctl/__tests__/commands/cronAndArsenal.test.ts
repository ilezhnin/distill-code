import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  acpGetSessionInfo: vi.fn(),
  setComputerUse: vi.fn(),
  harnessModelRows: vi.fn(),
  reconcileSessionRunSettings: vi.fn(),
}));

vi.mock("@/shared/api/acp", () => ({
  acpGetSessionInfo: (...args: unknown[]) => mocks.acpGetSessionInfo(...args),
  acpListSessionsPage: vi.fn().mockResolvedValue({ sessions: [] }),
}));

vi.mock("@/shared/api/acpApi", () => ({
  setComputerUse: (...args: unknown[]) => mocks.setComputerUse(...args),
}));

vi.mock(
  "@/features/flockctl/commands/runtime/providers",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@/features/flockctl/commands/runtime/providers")
      >();
    return {
      ...actual,
      harnessModelRows: (...args: unknown[]) => mocks.harnessModelRows(...args),
    };
  },
);

vi.mock("@/features/chat/lib/runSettingsReconciler", () => ({
  reconcileSessionRunSettings: (...args: unknown[]) =>
    mocks.reconcileSessionRunSettings(...args),
}));

import { useChatGoalStore } from "@/features/chat-automation/goalStore";
import { useChatLoopStore } from "@/features/chat-automation/loopStore";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { useConductorGraphStore } from "@/features/conductor/conductorGraphStore";
import { resetCronStoreForTests } from "@/features/cron/cronStore";
import { stopCronSchedulerForTests } from "@/features/cron/cronRuntime";
import { dispatchCommand } from "@/features/flockctl/commands/registry";
import {
  __resetSessionTokenKeyForTests,
  sessionTokenFor,
} from "@/features/flockctl/sessionToken";
import { useMemoryStore } from "@/features/memory/stores/memoryStore";
import {
  emptyWaveEngineState,
  setWaveEngineState,
} from "@/features/conductor/waveStore";

function seedSession(
  id: string,
  harnessId = "codex-acp",
  modelId = "gpt-6.3-astra",
) {
  useChatSessionStore.setState((state) => ({
    sessions: [
      ...state.sessions.filter((s) => s.id !== id),
      {
        id,
        title: `Session ${id}`,
        workingDir: "C:/work",
        createdAt: new Date(0).toISOString(),
        updatedAt: new Date(0).toISOString(),
        messageCount: 0,
        executionTarget: {
          harnessId,
          modelProviderId: harnessId,
          modelId,
          modelName: modelId,
        },
      },
    ],
  }));
}

describe("flockctl built-in cron, loop, goal, session configure, and subtree auth", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetSessionTokenKeyForTests();
    stopCronSchedulerForTests();
    resetCronStoreForTests();
    useChatLoopStore.setState({ loops: {} });
    useChatGoalStore.setState({ goals: {} });
    useChatSessionStore.setState({ sessions: [] });
    useMemoryStore.setState({ hydrated: true, waveExecutorSessionIds: [] });
    setWaveEngineState(emptyWaveEngineState());

    seedSession("conductor");
    seedSession("worker-a");
    seedSession("worker-b");
    seedSession("other-chat");

    useConductorGraphStore.setState({
      nodesById: {
        conductor: {
          sessionId: "conductor",
          projectId: "p1",
          role: "conductor",
          managedBy: "agent-cli",
          parentSessionId: null,
          rootConductorId: "conductor",
          runId: "r-c",
          harnessId: "codex-acp",
          displayName: "Producer",
          status: "running",
          createdAt: 1,
        },
        "worker-a": {
          sessionId: "worker-a",
          projectId: "p1",
          role: "worker",
          managedBy: "agent-cli",
          parentSessionId: "conductor",
          rootConductorId: "conductor",
          runId: "r-a",
          harnessId: "codex-acp",
          displayName: "Worker A",
          status: "running",
          createdAt: 2,
        },
        "worker-b": {
          sessionId: "worker-b",
          projectId: "p1",
          role: "worker",
          managedBy: "agent-cli",
          parentSessionId: "conductor",
          rootConductorId: "conductor",
          runId: "r-b",
          harnessId: "codex-acp",
          displayName: "Worker B",
          status: "running",
          createdAt: 3,
        },
      },
    });

    mocks.acpGetSessionInfo.mockImplementation(async (sessionId: string) => ({
      sessionId,
      title: `Session ${sessionId}`,
      workingDir: "C:/work",
      harnessId: "codex-acp",
      modelId: "gpt-6.3-astra",
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(),
      messageCount: 0,
    }));
    mocks.setComputerUse.mockImplementation(
      async (_sessionId: string, enabled: boolean) => ({ enabled }),
    );
    mocks.harnessModelRows.mockResolvedValue([
      {
        id: "gpt-6.3-astra",
        name: "GPT-6.3 Astra",
        group: "main",
        efforts: ["low", "high", "persistent"].map((id) => ({ id, name: id })),
        defaultEffort: "high",
        supportsFast: true,
      },
    ]);
    mocks.reconcileSessionRunSettings.mockResolvedValue({
      write: {},
      notice: null,
    });
  });

  it("lets an orchestrator configure computer use, loop, goal, and cron down its subtree", async () => {
    const conductorToken = (await sessionTokenFor("conductor")) ?? "";
    const agentCtx = { viaBroker: true, fromAgent: true };

    // Enable computer use + persistent effort on child worker-a
    const configured = (await dispatchCommand(
      "sessions",
      {
        action: "configure",
        session_id: "worker-a",
        computer_use: "on",
        effort: "persistent",
        session_token: conductorToken,
      },
      agentCtx,
    )) as Record<string, unknown>;
    expect(mocks.setComputerUse).toHaveBeenCalledWith("worker-a", true);
    expect(configured.computer_use).toBe(true);
    expect(configured.effort).toBe("persistent");

    // Set a loop on child worker-a
    const loop = (await dispatchCommand(
      "loops",
      {
        action: "create",
        session_id: "worker-a",
        prompt: "Check build status",
        interval: "10m",
        session_token: conductorToken,
      },
      agentCtx,
    )) as Record<string, unknown>;
    expect(loop.session_id).toBe("worker-a");
    expect(loop.number).toBe(1);

    // Create, pause, resume, and stop a cron job owned by worker-a
    const cron = (await dispatchCommand(
      "cron",
      {
        action: "create",
        session_id: "worker-a",
        name: "Session archiver",
        schedule: "*/30 * * * *",
        command: "pwsh -File archive.ps1",
        session_token: conductorToken,
      },
      agentCtx,
    )) as Record<string, unknown>;
    expect(cron.owner_session_id).toBe("worker-a");
    expect(cron.mode).toBe("command");
    expect(cron.status).toBe("active");

    const paused = (await dispatchCommand(
      "cron",
      { action: "pause", job_id: cron.job_id, session_token: conductorToken },
      agentCtx,
    )) as Record<string, unknown>;
    expect(paused.status).toBe("paused");

    const resumed = (await dispatchCommand(
      "cron",
      { action: "resume", job_id: cron.job_id, session_token: conductorToken },
      agentCtx,
    )) as Record<string, unknown>;
    expect(resumed.status).toBe("active");

    const stopped = (await dispatchCommand(
      "cron",
      { action: "stop", job_id: cron.job_id, session_token: conductorToken },
      agentCtx,
    )) as Record<string, unknown>;
    expect(stopped.status).toBe("stopped");
  });

  it("allows a worker to manage itself, while refusing parent, sibling, and unrelated chats with escalation guidance", async () => {
    const workerToken = (await sessionTokenFor("worker-a")) ?? "";
    const agentCtx = { viaBroker: true, fromAgent: true };

    // Self-management succeeds
    const ownGoal = (await dispatchCommand(
      "goals",
      {
        action: "set",
        objective: "Finish module cleanup",
        max_turns: 8,
        session_token: workerToken,
      },
      agentCtx,
    )) as Record<string, unknown>;
    expect(ownGoal.session_id).toBe("worker-a");
    expect(ownGoal.objective).toBe("Finish module cleanup");

    const ownCron = (await dispatchCommand(
      "cron",
      {
        action: "create",
        schedule: "30m",
        command: "echo tick",
        session_token: workerToken,
      },
      agentCtx,
    )) as Record<string, unknown>;
    expect(ownCron.owner_session_id).toBe("worker-a");

    // In-chat prompt cron on self succeeds for a worker
    const ownSessionPromptCron = (await dispatchCommand(
      "cron",
      {
        action: "create",
        schedule: "30m",
        prompt: "Check progress",
        target: "session",
        session_token: workerToken,
      },
      agentCtx,
    )) as Record<string, unknown>;
    expect(ownSessionPromptCron.owner_session_id).toBe("worker-a");
    expect(ownSessionPromptCron.target).toBe("session");

    // Isolated prompt cron is refused for a non-spawning worker (enforces spawn ACL)
    await expect(
      dispatchCommand(
        "cron",
        {
          action: "create",
          schedule: "30m",
          prompt: "Spawn a child session",
          target: "isolated",
          session_token: workerToken,
        },
        agentCtx,
      ),
    ).rejects.toThrow(/spawn ACL/i);

    // Mutating parent conductor is refused and instructs `flockctl session send`
    await expect(
      dispatchCommand(
        "sessions",
        {
          action: "configure",
          session_id: "conductor",
          computer_use: "on",
          session_token: workerToken,
        },
        agentCtx,
      ),
    ).rejects.toThrow(/flockctl session send/);

    // Mutating sibling worker-b is refused
    await expect(
      dispatchCommand(
        "loops",
        {
          action: "create",
          session_id: "worker-b",
          prompt: "Take over sibling",
          session_token: workerToken,
        },
        agentCtx,
      ),
    ).rejects.toThrow(/flockctl session send/);

    // Mutating unrelated chat is refused
    await expect(
      dispatchCommand(
        "cron",
        {
          action: "create",
          session_id: "other-chat",
          schedule: "30m",
          command: "echo nope",
          session_token: workerToken,
        },
        agentCtx,
      ),
    ).rejects.toThrow(/flockctl session send/);
  });
});
