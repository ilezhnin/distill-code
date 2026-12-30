import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  runCronCommand: vi.fn(),
  cancelCronCommand: vi.fn(),
}));

vi.mock("./cronApi", async (original) => ({
  ...(await original<typeof import("./cronApi")>()),
  approveCronCommand: vi.fn().mockResolvedValue(undefined),
  cronCommandApproved: vi.fn().mockResolvedValue(true),
  runCronCommand: (...args: unknown[]) => mocks.runCronCommand(...args),
  cancelCronCommand: (...args: unknown[]) => mocks.cancelCronCommand(...args),
}));

import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { useChatStore } from "@/features/chat/stores/chatStore";
import { useConductorGraphStore } from "@/features/conductor/conductorGraphStore";
import {
  createCronJob,
  executeCronJob,
  handleSessionClosedForCron,
  pauseCronJob,
  restoreAndStartCronScheduler,
  resumeCronJob,
  stopCronJob,
  stopCronSchedulerForTests,
} from "./cronRuntime";
import { getCronJob, resetCronStoreForTests } from "./cronStore";
import {
  CRON_CONSECUTIVE_FAILURE_PAUSE,
  DEFAULT_CRON_TIMEOUT_SECONDS,
} from "./cronTypes";

function seedSession(id: string) {
  useChatSessionStore.setState((state) => ({
    sessions: [
      ...state.sessions.filter((s) => s.id !== id),
      {
        id,
        title: `Chat ${id}`,
        workingDir: "C:/work",
        createdAt: new Date(0).toISOString(),
        updatedAt: new Date(0).toISOString(),
        messageCount: 0,
      },
    ],
  }));
}

describe("cronRuntime", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stopCronSchedulerForTests();
    resetCronStoreForTests();
    useChatSessionStore.setState({ sessions: [] });
    useChatStore.setState({
      queuedMessageBySession: {},
      messagesBySession: {},
    });
    useConductorGraphStore.setState({ nodesById: {} });
    seedSession("owner-1");
  });

  afterEach(() => {
    stopCronSchedulerForTests();
  });

  it("audit_f1_regression pauses an unapproved command before running or notifying", async () => {
    const { cronCommandApproved } = await import("./cronApi");
    vi.mocked(cronCommandApproved).mockResolvedValueOnce(false);
    const job = await createCronJob({
      ownerSessionId: "owner-1",
      schedule: "30m",
      mode: "command",
      command: "echo synthetic",
    });
    await executeCronJob(job.id);
    expect(getCronJob(job.id)).toMatchObject({ status: "paused", runCount: 0 });
    expect(mocks.runCronCommand).not.toHaveBeenCalled();
    expect(useChatStore.getState().queuedMessageBySession).toEqual({});
  });

  it("audit_f1_control runs an approved command once and reports its approved timeout", async () => {
    mocks.runCronCommand.mockResolvedValueOnce({
      exitCode: null,
      timedOut: true,
      cancelled: false,
      logPath: "C:/logs/timeout.log",
      outputTail: "",
      durationMs: DEFAULT_CRON_TIMEOUT_SECONDS * 1000,
    });
    const job = await createCronJob({
      ownerSessionId: "owner-1",
      schedule: "30m",
      mode: "command",
      command: "echo synthetic",
    });
    await executeCronJob(job.id);
    expect(mocks.runCronCommand).toHaveBeenCalledTimes(1);
    const { approval } = mocks.runCronCommand.mock.calls[0][0];
    expect(approval.timeoutSeconds).toBe(DEFAULT_CRON_TIMEOUT_SECONDS);
    expect(getCronJob(job.id)?.runs[0]).toMatchObject({
      state: "failed",
      summary: `Timed out after ${approval.timeoutSeconds}s.`,
    });
  });

  it("executes command-mode cron, respects notifyOn=error vs notifyOn=always, and supports pause/resume/stop", async () => {
    mocks.runCronCommand.mockResolvedValue({
      exitCode: 0,
      timedOut: false,
      cancelled: false,
      logPath: "C:/logs/run1.log",
      outputTail: "Archived 3 sessions",
      durationMs: 42,
    });

    const job = await createCronJob({
      name: "Session archiver",
      ownerSessionId: "owner-1",
      schedule: "30m",
      mode: "command",
      command: "pwsh -File archive.ps1",
      notifyOn: "error",
    });

    await executeCronJob(job.id, { manual: true });
    const afterOk = getCronJob(job.id);
    expect(afterOk?.runCount).toBe(1);
    expect(afterOk?.runs[0].state).toBe("completed");
    expect(afterOk?.runs[0].logPath).toBe("C:/logs/run1.log");
    // notifyOn=error stays quiet on exit 0
    expect(
      useChatStore.getState().queuedMessageBySession["owner-1"] ?? [],
    ).toHaveLength(0);

    // Pause keeps job visible with nextRunAt=null; resume restores nextRunAt
    const paused = pauseCronJob(job.id, "Maintenance");
    expect(paused?.status).toBe("paused");
    expect(paused?.nextRunAt).toBeNull();
    const resumed = await resumeCronJob(job.id);
    expect(resumed?.status).toBe("active");
    expect(resumed?.nextRunAt).not.toBeNull();

    // Failing run triggers owner notification
    mocks.runCronCommand.mockResolvedValueOnce({
      exitCode: 1,
      timedOut: false,
      cancelled: false,
      logPath: "C:/logs/run2.log",
      outputTail: "Permission denied",
      durationMs: 12,
    });
    await executeCronJob(job.id, { manual: true });
    expect(
      useChatStore.getState().queuedMessageBySession["owner-1"],
    ).toHaveLength(1);

    // Stop cancels job
    const stopped = await stopCronJob(job.id, "Done");
    expect(stopped?.status).toBe("stopped");
    expect(stopped?.nextRunAt).toBeNull();
  });

  it("auto-pauses after consecutive failures and stops live runs on stopCronJob", async () => {
    mocks.runCronCommand.mockResolvedValue({
      exitCode: 2,
      timedOut: false,
      cancelled: false,
      logPath: "C:/logs/fail.log",
      outputTail: "boom",
      durationMs: 5,
    });
    const job = await createCronJob({
      name: "Flaky script",
      ownerSessionId: "owner-1",
      schedule: "5m",
      mode: "command",
      command: "exit 2",
      notifyOn: "never",
    });

    for (let i = 0; i < CRON_CONSECUTIVE_FAILURE_PAUSE; i += 1) {
      await executeCronJob(job.id, { manual: false });
    }
    const paused = getCronJob(job.id);
    expect(paused?.status).toBe("paused");
    expect(paused?.pausedReason).toContain("consecutive failures");

    // Live command cancellation on stopCronJob
    let finishRun!: (val: unknown) => void;
    mocks.runCronCommand.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishRun = resolve;
        }),
    );
    mocks.cancelCronCommand.mockResolvedValue(true);
    const live = await createCronJob({
      name: "Long script",
      ownerSessionId: "owner-1",
      schedule: "10m",
      mode: "command",
      command: "Start-Sleep 60",
      notifyOn: "never",
    });
    const runPromise = executeCronJob(live.id, { manual: true });
    await vi.waitFor(() => expect(finishRun).toBeDefined());
    const stopped = await stopCronJob(live.id, "Cancelled by user");
    expect(mocks.cancelCronCommand).toHaveBeenCalledTimes(1);
    expect(stopped?.status).toBe("stopped");
    finishRun({
      exitCode: null,
      timedOut: false,
      cancelled: true,
      logPath: "C:/logs/cancelled.log",
      outputTail: "",
      durationMs: 100,
    });
    await runPromise;
  });

  it("recovers interrupted runs on startup and transfers child crons on archive", async () => {
    seedSession("conductor-1");
    seedSession("worker-1");
    useConductorGraphStore.setState({
      nodesById: {
        "worker-1": {
          sessionId: "worker-1",
          projectId: "p1",
          role: "worker",
          managedBy: "agent-cli",
          parentSessionId: "conductor-1",
          rootConductorId: "conductor-1",
          runId: "r1",
          harnessId: "codex-acp",
          displayName: "Worker 1",
          status: "completed",
          createdAt: 1,
        },
      },
    });

    const job = await createCronJob({
      name: "Worker cron",
      ownerSessionId: "worker-1",
      schedule: "30m",
      mode: "command",
      command: "echo ok",
      notifyOn: "never",
    });

    // Archiving a finished worker transfers standing cron up to live conductor
    handleSessionClosedForCron("worker-1", "archived");
    expect(getCronJob(job.id)?.ownerSessionId).toBe("conductor-1");
    expect(getCronJob(job.id)?.status).toBe("paused");

    // Simulate interrupted run persisted before crash
    const transferred = getCronJob(job.id);
    expect(transferred).toBeDefined();
    if (transferred) {
      resetCronStoreForTests({
        [job.id]: {
          ...transferred,
          nextRunAt: Date.now() + 600_000,
          runs: [
            {
              runId: "crashed-run",
              startedAt: Date.now() - 5000,
              state: "running",
            },
          ],
        },
      });
    }
    await restoreAndStartCronScheduler();
    expect(getCronJob(job.id)?.runs[0].state).toBe("interrupted");
  });
});
