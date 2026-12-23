import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { useChatStore } from "@/features/chat/stores/chatStore";
import { resetBackgroundWorkForTests } from "@/features/conductor/backgroundWork";
import { useConductorGraphStore } from "@/features/conductor/conductorGraphStore";
import { useMonitorJobStore } from "@/features/conductor/monitorJobStore";
import {
  resetTaskMemoryIoForTests,
  setTaskMemoryIoForTests,
  taskMemoryDocumentPath,
} from "@/features/conductor/taskMemory";
import {
  buildGroupDigest,
  digestMarker,
} from "@/features/conductor/waveDigest";
import {
  resetWaveTelemetryForTests,
  WAVE_TELEMETRY_STORAGE_KEY,
} from "@/features/conductor/waveTelemetryStore";
import {
  type RevalidateAutoArchive,
  useAutoArchiveSessions,
} from "@/features/sessions/hooks/useAutoArchiveSessions";
import { recordChildHandoff, scheduleChildCleanup } from "./childCleanup";
import {
  executeCronJob,
  handleSessionClosedForCron,
  pauseCronJob,
  resumeCronJob,
  restoreAndStartCronScheduler,
  stopCronJob,
  stopCronSchedulerForTests,
  tickCronJobs,
} from "./cronRuntime";
import {
  getCronJob,
  getCronJobs,
  parseCronJobsDocument,
  patchCronJob,
  resetCronStoreForTests,
} from "./cronStore";
import { STOPPED_CRON_RETENTION_MS } from "./cronTypes";

const mocks = vi.hoisted(() => ({
  info: vi.fn(),
  history: vi.fn(),
  terminals: new Set<string>(),
  runCommand: vi.fn(),
}));
vi.mock("./cronApi", () => ({ runCronCommand: mocks.runCommand }));
vi.mock("@/shared/api/acpApi", async (original) => ({
  ...(await original<typeof import("@/shared/api/acpApi")>()),
  readHistoryPage: mocks.history,
}));
vi.mock("@/shared/api/acp", async (original) => ({
  ...(await original<typeof import("@/shared/api/acp")>()),
  acpGetSessionInfo: mocks.info,
}));
vi.mock("@/features/terminal/lib/terminalSessionManager", () => ({
  getChatSessionIdsWithTerminals: () => mocks.terminals,
}));

const finishedAt = 1_700_000_000_000;
const stamp = new Date(finishedAt).toISOString();
const archive = vi.fn(
  async (_session: { id: string }, check: RevalidateAutoArchive) => ({
    ok: !!(await check()),
  }),
);
function session(id: string) {
  return {
    id,
    title: id,
    createdAt: stamp,
    updatedAt: stamp,
    messageCount: 1,
    archiveEventCursor: 1,
  };
}
function workerHistory(
  id: string,
  text = '```distill-report\n{"status":"completed","summary":"Done"}\n```',
) {
  return {
    olderCursor: null,
    events: [
      {
        sessionId: id,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text },
          _meta: { distill: { messageId: `report-${id}` } },
        },
      },
    ],
  };
}
function delegate(id: string, owner = "parent", enroll = true) {
  const graph = useConductorGraphStore.getState();
  const runId = `run-${id}`;
  graph.registerNode({
    sessionId: id,
    parentSessionId: owner,
    rootConductorId: owner,
    projectId: "p",
    role: "worker",
    managedBy: "agent-cli",
    runId,
    harnessId: "test",
    displayName: id,
    status: "completed",
    finishedAt,
  });
  graph.attachReport({
    runId,
    status: "completed",
    summary: "Done",
    artifacts: [],
    risks: [],
    decisions: [],
    needsOperator: false,
    nextSuggestedTask: null,
    publishedToParent: true,
  });
  if (enroll) scheduleChildCleanup(id);
  return { runId };
}

function job(owner = "parent") {
  const found = Object.values(getCronJobs()).find(
    (item) => item.ownerSessionId === owner,
  );
  if (!found) throw new Error("Expected a cleanup job");
  return found;
}

describe("built-in child cleanup", () => {
  beforeEach(() => {
    localStorage.clear();
    resetCronStoreForTests();
    resetBackgroundWorkForTests();
    resetWaveTelemetryForTests();
    useChatSessionStore.setState({
      sessions: [session("parent"), session("one"), session("two")],
      activeSessionId: "parent",
      hasHydratedSessions: true,
      archiveMutationBySessionId: {},
    });
    useChatStore.setState({
      sessionStateById: {},
      queuedMessageBySession: {},
      messagesBySession: {},
      nonEmptyDraftSessionIds: new Set(),
      hasHydratedMessageQueues: true,
    });
    useMonitorJobStore.setState({ liveOwnerIds: new Set() });
    useConductorGraphStore.setState({ nodesById: {}, reportsByRunId: {} });
    mocks.terminals.clear();
    mocks.history.mockImplementation(async (id: string) =>
      id === "parent" ? { events: [], olderCursor: null } : workerHistory(id),
    );
    mocks.info.mockImplementation((id: string) => ({
      ...session(id),
      sessionId: id,
    }));
    renderHook(() => useAutoArchiveSessions(archive));
  });
  afterEach(() => {
    stopCronSchedulerForTests();
    resetTaskMemoryIoForTests();
    cleanup();
    expect(mocks.runCommand).not.toHaveBeenCalled();
    vi.clearAllMocks();
  });

  it("discovers a historically delivered standalone report on startup", async () => {
    const { runId } = delegate("one", "parent", false);
    delegate("two", "parent", false);
    const graph = useConductorGraphStore.getState();
    const node = graph.getNode("one");
    const original = graph.getReport(runId);
    if (!node || !original) throw new Error("Expected a worker and its report");
    const report = { ...original, publishedToParent: false };
    graph.attachReport(report);
    const text = buildGroupDigest({
      digestId: `parent::${runId}`,
      entries: [{ node, report }],
    });
    mocks.history.mockResolvedValueOnce({ events: [], olderCursor: 50 });
    mocks.history.mockResolvedValueOnce({
      olderCursor: null,
      events: [
        {
          sessionId: "parent",
          update: {
            sessionUpdate: "user_message_chunk",
            content: { type: "text", text },
            _meta: { distill: { messageId: "delivered-digest" } },
          },
        },
      ],
    });
    await restoreAndStartCronScheduler();
    await vi.waitFor(() =>
      expect(Object.values(getCronJobs())).toHaveLength(1),
    );
    await executeCronJob(job().id);
    expect(archive.mock.calls.map(([candidate]) => candidate.id)).toEqual([
      "one",
    ]);
    expect(mocks.history).toHaveBeenCalledWith("parent", 50);
    expect(useChatStore.getState().messagesBySession).toEqual({});
  });

  it("revives a completed queue after hydration for successful workers of an accepted request", async () => {
    delegate("one");
    recordChildHandoff("parent", [{ runId: "run-one" }], "failed");
    const id = job().id;
    await executeCronJob(id);
    expect(job().status).toBe("completed");
    const snapshots = Object.values(getCronJobs());
    resetCronStoreForTests(
      parseCronJobsDocument({ version: 1, jobs: snapshots }),
    );

    const graph = useConductorGraphStore.getState();
    function historical(id: string, waveId: string, taskId: string) {
      delegate(id, "parent", false);
      graph.patchNode(id, { managedBy: "wave", waveId, taskId });
    }
    historical("one", "superseded", "request");
    historical("two", "accepted", "request");
    historical("failed", "superseded", "request");
    graph.patchNode("failed", { status: "failed" });
    historical("blocked", "superseded", "request");
    const blocked = graph.getReport("run-blocked");
    if (!blocked) throw new Error("Expected a blocked worker report");
    graph.attachReport({
      ...blocked,
      status: "blocked",
    });
    historical("cancelled", "superseded", "request");
    graph.patchNode("cancelled", { status: "cancelled" });
    historical("unresolved", "other", "other-request");
    historical("prose", "accepted", "request");
    historical("pruned", "pruned", "request");
    mocks.history.mockImplementation(async (id: string) =>
      id === "prose" ? workerHistory(id, "Done") : workerHistory(id),
    );
    useChatSessionStore.setState({ hasHydratedSessions: false });
    await restoreAndStartCronScheduler();
    expect(job().status).toBe("completed");
    resetWaveTelemetryForTests();
    localStorage.setItem(
      WAVE_TELEMETRY_STORAGE_KEY,
      JSON.stringify({
        records: [
          { waveId: "pruned", outcome: "pruned", revisionIndex: 0 },
          { waveId: "superseded", outcome: "revised", revisionIndex: 1 },
          { waveId: "accepted", outcome: "accepted", revisionIndex: 2 },
        ].map((record) => ({
          ...record,
          conductorSessionId: "parent",
          rootRequestId: "request",
          closedAt: finishedAt + 10 + record.revisionIndex,
        })),
      }),
    );
    useChatSessionStore.setState({ hasHydratedSessions: true });
    await vi.waitFor(() =>
      expect(job().cleanupTargets?.map(({ sessionId }) => sessionId)).toEqual([
        "one",
        "two",
      ]),
    );
    expect(job()).toMatchObject({ id, status: "active" });
    // The backend records a restore in updatedAt while retaining lastMessageAt.
    mocks.info.mockImplementation((sessionId: string) => ({
      ...session(sessionId),
      sessionId,
      lastMessageAt: stamp,
      ...(sessionId === "two"
        ? { updatedAt: new Date(finishedAt + 1).toISOString() }
        : {}),
    }));
    await executeCronJob(id);
    expect(archive.mock.calls.map(([candidate]) => candidate.id)).toEqual([
      "one",
    ]);
  });

  it("persists one half-hour schedule per parent, with no archive before handoff or before the first tick", async () => {
    const first = delegate("one");
    delegate("two");
    scheduleChildCleanup("one");
    delegate("other", "different");
    const jobs = Object.values(getCronJobs());
    expect(jobs).toHaveLength(2);
    const original = job();
    expect(original).toMatchObject({
      mode: "cleanup",
      intervalMs: 1_800_000,
      notifyOn: "never",
    });
    expect(original.cleanupTargets).toHaveLength(2);
    resetCronStoreForTests(parseCronJobsDocument({ version: 1, jobs }));
    recordChildHandoff("parent", [first], "delivered");
    tickCronJobs(original.createdAt + 1_799_999);
    expect(archive).not.toHaveBeenCalled();
    tickCronJobs(original.createdAt + 1_800_000);
    await vi.waitFor(() => expect(job().runCount).toBe(1));
    expect(job().runs[0].state).toBe("completed");
    expect(archive.mock.calls.map(([candidate]) => candidate.id)).toEqual([
      "one",
    ]);
    expect(job().cleanupTargets).toEqual([
      { sessionId: "two", runId: "run-two" },
    ]);
    expect(useChatStore.getState().queuedMessageBySession).toEqual({});
  });

  it("retries a handoff absent from a partially hydrated transcript", async () => {
    const marker = digestMarker("one");
    recordChildHandoff("parent", [delegate("one")], { marker });
    recordChildHandoff("parent", [delegate("two")], {
      marker: digestMarker("two"),
    });
    useChatStore.setState({
      messagesBySession: {
        parent: [
          {
            id: "digest",
            created: finishedAt + 10,
            role: "user",
            content: [{ type: "text", text: `${marker}\nDone` }],
          },
        ],
      },
    });
    await executeCronJob(job().id);
    expect(archive.mock.calls.map(([candidate]) => candidate.id)).toEqual([
      "one",
    ]);
    expect(job().cleanupTargets?.map(({ sessionId }) => sessionId)).toEqual([
      "two",
    ]);
    useChatStore.setState({
      messagesBySession: {
        parent: [
          {
            id: "late-digest",
            created: finishedAt + 20,
            role: "user",
            content: [{ type: "text", text: `${digestMarker("two")}\nDone` }],
          },
        ],
      },
    });
    await executeCronJob(job().id);
    expect(archive.mock.calls.map(([candidate]) => candidate.id)).toEqual([
      "one",
      "two",
    ]);
    expect(job().status).toBe("completed");
  });

  it("uses project task memory when the accepted wave aged out of telemetry", async () => {
    const graph = useConductorGraphStore.getState();
    delegate("one", "parent", false);
    delegate("two", "parent", false);
    graph.patchNode("one", {
      managedBy: "wave",
      waveId: "revision-one",
      taskId: "root",
    });
    graph.patchNode("two", {
      managedBy: "wave",
      waveId: "unlisted",
      taskId: "root",
    });
    setTaskMemoryIoForTests({
      projectRootFor: () => "test-project",
      read: async (_, path) =>
        path === taskMemoryDocumentPath("root")
          ? JSON.stringify({
              waves: [
                {
                  waveId: "revision-one",
                  attempt: 1,
                  verdict: "revise",
                  steps: [],
                },
                {
                  waveId: "revision-two",
                  attempt: 2,
                  verdict: "accept",
                  steps: [],
                },
              ],
            })
          : null,
    });
    await restoreAndStartCronScheduler();
    await vi.waitFor(() =>
      expect(job().cleanupTargets).toEqual([
        { sessionId: "one", runId: "run-one", handoff: "delivered" },
      ]),
    );
    await executeCronJob(job().id);
    expect(archive.mock.calls.map(([candidate]) => candidate.id)).toEqual([
      "one",
    ]);
  });

  it("leaves blocked, failed, retired, reparented and manually resumed children alone", async () => {
    const graph = useConductorGraphStore.getState();
    recordChildHandoff(
      "parent",
      [delegate("one"), delegate("two"), delegate("blocked")],
      "delivered",
    );
    graph.patchNode("one", { parentSessionId: "different" });
    const blocked = graph.getReport("run-blocked");
    if (!blocked) throw new Error("Expected a child report");
    graph.attachReport({
      ...blocked,
      status: "blocked",
    });
    delegate("retired");
    graph.patchNode("retired", { managedBy: "wave", waveId: "revised" });
    recordChildHandoff("parent", [delegate("failed")], "failed");
    mocks.info.mockResolvedValueOnce({
      ...session("two"),
      sessionId: "two",
      lastMessageAt: new Date(finishedAt + 1).toISOString(),
    });
    await executeCronJob(job().id);
    expect(archive).not.toHaveBeenCalled();
    expect(job().status).toBe("completed");
  });

  it("rechecks ownership and activity inside the archive queue and keeps new delegations", async () => {
    recordChildHandoff("parent", [delegate("one")], "delivered");
    archive.mockImplementationOnce(async (_, check) => {
      delegate("two");
      useChatSessionStore.getState().patchSession("one", {
        lastMessageAt: new Date(finishedAt + 10).toISOString(),
      });
      expect(await check()).toBe(false);
      return { ok: false };
    });
    await executeCronJob(job().id);
    expect(archive).toHaveBeenCalledOnce();
    expect(job().cleanupTargets).toContainEqual({
      sessionId: "two",
      runId: "run-two",
    });
  });

  it("retries an unavailable child and honors stop during the next archive attempt", async () => {
    recordChildHandoff("parent", [delegate("one")], "delivered");
    const { id } = job();
    mocks.info.mockResolvedValueOnce(null);
    await executeCronJob(id);
    expect(archive).not.toHaveBeenCalled();
    expect(job().cleanupTargets).toHaveLength(1);

    archive.mockImplementationOnce(async (_, check) => {
      await stopCronJob(id);
      expect(await check()).toBe(false);
      return { ok: false };
    });
    await executeCronJob(id);
    expect(job().status).toBe("stopped");
    expect(job().cleanupTargets).toHaveLength(1);
    expect(job().runs.at(-1)).toMatchObject({
      state: "stopped",
      summary: "Archived 0 finished child chats.",
    });
  });

  it("protects drafts, open chats, terminals, background jobs and active descendants", async () => {
    recordChildHandoff("parent", [delegate("one")], "delivered");
    const run = () => executeCronJob(job().id);
    useChatStore.setState({ nonEmptyDraftSessionIds: new Set(["one"]) });
    await run();
    useChatStore.setState({ nonEmptyDraftSessionIds: new Set() });
    useChatSessionStore.setState({ activeSessionId: "one" });
    await run();
    useChatSessionStore.setState({ activeSessionId: "parent" });
    mocks.terminals.add("one");
    await run();
    mocks.terminals.clear();
    delegate("nested", "one");
    await run();
    delegate("grandchild", "nested", false);
    useChatSessionStore.setState((state) => ({
      sessions: [
        ...state.sessions,
        { ...session("nested"), archivedAt: stamp },
      ],
    }));
    await run();
    useMonitorJobStore.setState({ liveOwnerIds: new Set(["one"]) });
    await run();
    expect(job().status).toBe("active");
    expect(archive).not.toHaveBeenCalled();
  });

  it("respects pause and stop and never transfers cleanup to an ancestor", async () => {
    delegate("one");
    const { id } = job();
    pauseCronJob(id);
    delegate("two");
    expect(job().status).toBe("paused");
    resumeCronJob(id);
    await stopCronJob(id);
    delegate("three");
    expect(Object.values(getCronJobs())).toHaveLength(1);
    expect(job().status).toBe("stopped");
    delegate("nested", "one");
    const nested = job("one");
    handleSessionClosedForCron("one", "archived");
    expect(getCronJob(nested.id)).toMatchObject({
      status: "stopped",
      ownerSessionId: "one",
    });
  });

  it("keeps an old explicit stop across restart", async () => {
    delegate("one");
    const stopped = await stopCronJob(job().id);
    if (!stopped) throw new Error("Expected a stopped cleanup job");
    const persisted = {
      ...stopped,
      updatedAt: Date.now() - STOPPED_CRON_RETENTION_MS - 1,
    };
    resetCronStoreForTests(
      parseCronJobsDocument({ version: 1, jobs: [persisted] }),
    );
    await restoreAndStartCronScheduler();
    expect(job()).toMatchObject({ id: stopped.id, status: "stopped" });
    scheduleChildCleanup("one");
    expect(job()).toMatchObject({ id: stopped.id, status: "stopped" });
    expect(archive).not.toHaveBeenCalled();
  });

  it("retries an interrupted cleanup run after startup", async () => {
    recordChildHandoff("parent", [delegate("one")], "delivered");
    const { id } = job();
    patchCronJob(id, {
      runs: [{ runId: "interrupted", startedAt: Date.now(), state: "running" }],
    });
    await restoreAndStartCronScheduler();
    await vi.waitFor(() =>
      expect(job()).toMatchObject({
        status: "completed",
        runs: [
          { state: "interrupted" },
          { state: "completed", summary: "Archived 1 finished child chats." },
        ],
        cleanupTargets: [],
      }),
    );
    expect(archive).toHaveBeenCalledOnce();
  });
});
