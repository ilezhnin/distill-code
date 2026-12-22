import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { useChatStore } from "@/features/chat/stores/chatStore";
import { useConductorGraphStore } from "@/features/conductor/conductorGraphStore";
import { useMonitorJobStore } from "@/features/conductor/monitorJobStore";
import { digestMarker } from "@/features/conductor/waveDigest";
import { useAutoArchiveSessions } from "@/features/sessions/hooks/useAutoArchiveSessions";
import { recordChildHandoff, scheduleChildCleanup } from "./childCleanup";
import {
  executeCronJob,
  handleSessionClosedForCron,
  pauseCronJob,
  resumeCronJob,
  stopCronJob,
  tickCronJobs,
} from "./cronRuntime";
import {
  getCronJob,
  getCronJobs,
  parseCronJobsDocument,
  resetCronStoreForTests,
} from "./cronStore";

const mocks = vi.hoisted(() => ({
  info: vi.fn(),
  terminals: new Set<string>(),
  runCommand: vi.fn(),
}));
vi.mock("./cronApi", () => ({ runCronCommand: mocks.runCommand }));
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
  async (_session: { id: string }, check: () => Promise<boolean>) => ({
    ok: await check(),
  }),
);
function session(id: string) {
  return { id, title: id, createdAt: stamp, updatedAt: stamp, messageCount: 1 };
}
function delegate(id: string, owner = "parent") {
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
  scheduleChildCleanup(id);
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
    mocks.info.mockImplementation((id: string) => ({
      ...session(id),
      sessionId: id,
    }));
    renderHook(() => useAutoArchiveSessions(archive));
  });
  afterEach(() => {
    cleanup();
    expect(mocks.runCommand).not.toHaveBeenCalled();
    vi.clearAllMocks();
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

  it("never treats a dismissed queued report as delivered", async () => {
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
    expect(job().status).toBe("completed");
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
});
