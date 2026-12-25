import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIMIT_CONTINUATION_TEXT } from "@/features/chat/lib/limitContinuation";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { useChatStore } from "@/features/chat/stores/chatStore";
import { resetBackgroundWorkForTests } from "@/features/conductor/backgroundWork";
import { useConductorGraphStore } from "@/features/conductor/conductorGraphStore";
import { useMonitorJobStore } from "@/features/conductor/monitorJobStore";
import type { SessionNode, StructuredReport } from "@/features/conductor/types";
import {
  buildGroupDigest,
  digestMarker,
} from "@/features/conductor/waveDigest";
import {
  createWaveState,
  type WavePhase,
  withWavePhase,
  withWaveStepPhase,
} from "@/features/conductor/waveEngine";
import {
  emptyWaveEngineState,
  getWaveEngineState,
  setWaveEngineState,
  withWave,
} from "@/features/conductor/waveStore";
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

function setReport(id: string, patch: Partial<StructuredReport>) {
  const graph = useConductorGraphStore.getState();
  const report = graph.getReport(`run-${id}`);
  if (!report) throw new Error("Expected a child report");
  graph.attachReport({ ...report, ...patch });
}

function waveWorker(
  id: string,
  waveId: string,
  node: Partial<SessionNode> = {},
  enroll = true,
) {
  delegate(id, "parent", enroll);
  useConductorGraphStore
    .getState()
    .patchNode(id, { managedBy: "wave", waveId, ...node });
}

/**
 * A wave the engine still keeps, with `workers` as the sessions of its steps.
 * Accepted and revised ones leave its store.
 */
function keepWave(
  waveId: string,
  phase: WavePhase,
  workers: readonly string[] = [],
) {
  let wave = createWaveState({
    waveId,
    conductorSessionId: "parent",
    planMessageId: "request",
    createdAt: finishedAt,
    steps: workers.map((id) => ({ role: "scout", subtask: id, access: [] })),
  });
  workers.forEach((id, stepIndex) => {
    wave = withWaveStepPhase(wave, stepIndex, {
      phase: "spawned",
      sessionId: id,
      runId: `run-${id}`,
    });
  });
  setWaveEngineState(
    withWave(getWaveEngineState(), withWavePhase(wave, phase)),
  );
}

/** A worker whose stored report was read from the report block it sent. */
function reportedWorker(
  id: string,
  waveId: string,
  report: Partial<StructuredReport> = {},
  enroll = true,
) {
  waveWorker(id, waveId, {}, enroll);
  setReport(id, { fromReportBlock: true, ...report });
}

const archivedIds = () => archive.mock.calls.map(([candidate]) => candidate.id);
const targetIds = () => job().cleanupTargets?.map(({ sessionId }) => sessionId);
const later = new Date(finishedAt + 60_000).toISOString();

/** The host's row of a chat that got a message after its run had ended. */
function messagedLater(id: string) {
  return {
    ...session(id),
    sessionId: id,
    updatedAt: later,
    lastMessageAt: later,
  };
}

function lateMessage(id: string, text: string, origin?: string) {
  const { events } = workerHistory(id);
  return {
    olderCursor: null,
    events: [
      ...events,
      {
        sessionId: id,
        update: {
          sessionUpdate: "user_message_chunk",
          content: { type: "text", text },
          _meta: {
            distill: { messageId: `late-${id}`, created: later, origin },
          },
        },
      },
    ],
  };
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
    setWaveEngineState(emptyWaveEngineState());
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

  it("archives every worker of a closed wave, whatever its verdict or their reports", async () => {
    waveWorker("accepted", "accepted-wave");
    setReport("accepted", { status: "failed", needsOperator: true });
    waveWorker("rejected", "revised-wave");
    waveWorker("crashed", "revised-wave", { status: "failed" });
    waveWorker("blocked", "revised-wave");
    setReport("blocked", { status: "blocked", needsOperator: true });
    keepWave("parked-wave", "needsOperator");
    waveWorker("stopped", "parked-wave", { status: "stopped" });
    waveWorker("silent", "parked-wave", { runId: "run-without-report" });
    scheduleChildCleanup("silent");
    // The revision of the same request still runs and needs its workers.
    keepWave("revision", "running");
    waveWorker("one", "revision");
    waveWorker("two", "revision", { status: "failed" });

    await executeCronJob(job().id);
    expect(archivedIds()).toEqual([
      "accepted",
      "rejected",
      "crashed",
      "blocked",
      "stopped",
      "silent",
    ]);
    expect(job()).toMatchObject({
      status: "active",
      cleanupTargets: [{ sessionId: "one" }, { sessionId: "two" }],
    });

    keepWave("revision", "needsOperator");
    archive.mockClear();
    await executeCronJob(job().id);
    expect(archivedIds()).toEqual(["one", "two"]);
    expect(job().status).toBe("completed");
  });

  it("archives a worker of a live wave on the report block it sent, and no other before the wave closes", async () => {
    const workers = ["one", "two", "silent", "spoken", "standIn"];
    keepWave("live", "running", workers);
    reportedWorker("one", "live");
    waveWorker("two", "live", { status: "running" });
    // Its run ended, and no report is stored for it.
    waveWorker("silent", "live", { runId: "run-without-report" });
    scheduleChildCleanup("silent");
    // Its last words are stored as its report. A report that was stored
    // before the app recorded report blocks reads the same.
    waveWorker("spoken", "live");
    // The app wrote this one's report, and a block is quoted in it.
    reportedWorker("standIn", "live", { synthesized: true });

    await executeCronJob(job().id);
    expect(archivedIds()).toEqual(["one"]);
    expect(targetIds()).toEqual(["two", "silent", "spoken", "standIn"]);

    // It was woken after all, and sent its report block.
    setReport("spoken", { summary: "Green", fromReportBlock: true });
    archive.mockClear();
    await executeCronJob(job().id);
    expect(archivedIds()).toEqual(["spoken"]);
    expect(targetIds()).toEqual(["two", "silent", "standIn"]);

    keepWave("live", "needsOperator", workers);
    archive.mockClear();
    await executeCronJob(job().id);
    expect(archivedIds()).toEqual(["silent", "standIn"]);
    expect(job()).toMatchObject({
      status: "active",
      cleanupTargets: [{ sessionId: "two" }],
    });
  });

  it("keeps a worker whose report is blocked or asks for the operator until its wave closes", async () => {
    const workers = ["blocked", "asking", "one"];
    keepWave("live", "awaitingVerdict", workers);
    reportedWorker("blocked", "live", {
      status: "blocked",
      needsOperator: true,
    });
    reportedWorker("asking", "live", { needsOperator: true });
    reportedWorker("one", "live");

    await executeCronJob(job().id);
    expect(archivedIds()).toEqual(["one"]);
    expect(job().status).toBe("active");
    expect(targetIds()).toEqual(["blocked", "asking"]);

    keepWave("live", "needsOperator", workers);
    archive.mockClear();
    await executeCronJob(job().id);
    expect(archivedIds()).toEqual(["blocked", "asking"]);
    expect(job().status).toBe("completed");
  });

  it("keeps a reported worker of a live wave that has work in the background", async () => {
    keepWave("live", "running", ["monitored", "one"]);
    // A monitor job it owns will wake it again.
    reportedWorker("monitored", "live");
    useMonitorJobStore.setState({ liveOwnerIds: new Set(["monitored"]) });
    reportedWorker("one", "live");

    await executeCronJob(job().id);
    expect(archivedIds()).toEqual(["one"]);
    expect(job().status).toBe("active");
    expect(targetIds()).toEqual(["monitored"]);
  });

  it("leaves a reported worker of a live wave the operator came back to", async () => {
    keepWave("live", "running", ["answered", "one"]);
    reportedWorker("answered", "live");
    reportedWorker("one", "live");
    mocks.info.mockImplementation((id: string) =>
      id === "answered" ? messagedLater(id) : { ...session(id), sessionId: id },
    );
    mocks.history.mockImplementation(async (id: string) =>
      lateMessage(id, "Please try the other approach"),
    );

    await executeCronJob(job().id);
    expect(archivedIds()).toEqual(["one"]);
    // Left for good: the chat is no longer a target of the job.
    expect(job()).toMatchObject({ status: "completed", cleanupTargets: [] });
  });

  it("enrols the workers of a live wave from history by the same rule", async () => {
    const workers = ["one", "asking", "silent", "spoken", "working"];
    keepWave("live", "running", workers);
    reportedWorker("one", "live", {}, false);
    reportedWorker("asking", "live", { needsOperator: true }, false);
    waveWorker("silent", "live", { runId: "run-without-report" }, false);
    waveWorker("spoken", "live", {}, false);
    waveWorker("working", "live", { status: "running" }, false);

    await restoreAndStartCronScheduler();
    await vi.waitFor(() =>
      expect(Object.values(getCronJobs())).toHaveLength(1),
    );
    // Let the scan finish with every other candidate it may have found.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(targetIds()).toEqual(["one"]);

    // The wave closes: the next scan releases the rest that have ended.
    keepWave("live", "needsOperator", workers);
    stopCronSchedulerForTests();
    await restoreAndStartCronScheduler();
    await vi.waitFor(() =>
      expect(targetIds()).toEqual(["one", "asking", "silent", "spoken"]),
    );
    await executeCronJob(job().id);
    expect(archivedIds()).toEqual(["one", "asking", "silent", "spoken"]);
  });

  it("keeps a worker the operator came back to, not one the app woke", async () => {
    for (const id of ["restored", "answered", "monitored", "continued"])
      waveWorker(id, "revised-wave");
    mocks.info.mockImplementation((id: string) =>
      id === "restored"
        ? {
            ...session(id),
            sessionId: id,
            updatedAt: later,
            lastMessageAt: stamp,
          }
        : messagedLater(id),
    );
    const text: Record<string, [string, string?]> = {
      answered: ["Please try the other approach"],
      monitored: ["Build finished", "distillctl_cross_session"],
      continued: [LIMIT_CONTINUATION_TEXT],
    };
    mocks.history.mockImplementation(async (id: string) =>
      lateMessage(id, ...text[id]),
    );

    await executeCronJob(job().id);
    expect(archivedIds()).toEqual(["monitored", "continued"]);
    expect(job().status).toBe("completed");
  });

  it("finds the operator's message behind a page of later monitor events", async () => {
    waveWorker("one", "revised-wave");
    mocks.info.mockImplementation(messagedLater);
    mocks.history.mockImplementation(async (id: string, before: number) =>
      before === 50
        ? lateMessage(id, "Please try the other approach")
        : {
            events: lateMessage(
              id,
              "Build",
              "distillctl_cross_session",
            ).events.slice(1),
            olderCursor: 50,
          },
    );
    await executeCronJob(job().id);
    expect(archive).not.toHaveBeenCalled();
    expect(job().status).toBe("completed");
  });

  it("revives a completed queue after hydration for workers of waves that closed earlier", async () => {
    delegate("one");
    recordChildHandoff("parent", [{ runId: "run-one" }], "failed");
    const id = job().id;
    await executeCronJob(id);
    expect(job().status).toBe("completed");
    const snapshots = Object.values(getCronJobs());
    resetCronStoreForTests(
      parseCronJobsDocument({ version: 1, jobs: snapshots }),
    );

    keepWave("live-wave", "awaitingVerdict");
    keepWave("parked-wave", "needsOperator");
    waveWorker("one", "revised-wave", { status: "failed" }, false);
    waveWorker("two", "accepted-wave", {}, false);
    setReport("two", { status: "failed", needsOperator: true });
    waveWorker("stopped", "parked-wave", { status: "stopped" }, false);
    waveWorker("live", "live-wave", {}, false);
    waveWorker("working", "revised-wave", { status: "running" }, false);
    waveWorker("archived", "revised-wave", {}, false);
    waveWorker("answered", "revised-wave", {}, false);
    mocks.info.mockImplementation((id: string) => {
      if (id === "answered") return messagedLater(id);
      return {
        ...session(id),
        sessionId: id,
        ...(id === "archived" ? { archivedAt: stamp } : {}),
      };
    });
    mocks.history.mockImplementation(async (id: string) =>
      lateMessage(id, "Please try the other approach"),
    );
    useChatSessionStore.setState({ hasHydratedSessions: false });
    await restoreAndStartCronScheduler();
    expect(job().status).toBe("completed");
    useChatSessionStore.setState({ hasHydratedSessions: true });
    await vi.waitFor(() =>
      expect(mocks.history).toHaveBeenCalledWith(
        "answered",
        Number.MAX_SAFE_INTEGER,
      ),
    );
    expect(job()).toMatchObject({ id, status: "active" });
    expect(job().cleanupTargets?.map(({ sessionId }) => sessionId)).toEqual([
      "one",
      "two",
      "stopped",
    ]);
    await executeCronJob(id);
    expect(archivedIds()).toEqual(["one", "two", "stopped"]);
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

  it("archives a standalone child whose failure was delivered, not one that waits for an answer", async () => {
    recordChildHandoff(
      "parent",
      [
        delegate("one"),
        delegate("failed"),
        delegate("blocked"),
        delegate("asking"),
      ],
      "delivered",
    );
    const graph = useConductorGraphStore.getState();
    graph.patchNode("one", { parentSessionId: "different" });
    graph.patchNode("failed", { status: "failed" });
    setReport("failed", {
      status: "failed",
      needsOperator: true,
      synthesized: true,
    });
    setReport("blocked", { status: "blocked", needsOperator: true });
    setReport("asking", { needsOperator: true });
    recordChildHandoff("parent", [delegate("undelivered")], "failed");
    await executeCronJob(job().id);
    expect(archivedIds()).toEqual(["failed"]);
    expect(job().status).toBe("completed");
  });

  it("rechecks ownership and activity inside the archive queue and keeps new delegations", async () => {
    recordChildHandoff("parent", [delegate("one")], "delivered");
    archive.mockImplementationOnce(async (_, check) => {
      delegate("two");
      mocks.info.mockImplementation(messagedLater);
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
