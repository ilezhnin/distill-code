import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { useChatStore } from "@/features/chat/stores/chatStore";
import { useBackgroundTasksStore } from "@/features/chat/stores/backgroundTasksStore";
import { INITIAL_SESSION_CHAT_RUNTIME } from "@/shared/types/chat";
import type { ScratchAcceptance, ScratchMember } from "@/shared/api/hostTypes";
import { HostExt } from "@/shared/api/hostClient";
import { useConductorGraphStore } from "./conductorGraphStore";
import { resetMonitorJobStoreForTests } from "./monitorJobStore";
import { resetBackgroundWorkForTests } from "./backgroundWork";
import { bindSessionScratch } from "./sessionScratch";
import {
  archivedScratch,
  confirmArchivedScratch,
  startScratchRecovery,
} from "./scratchRecovery";
import * as waves from "./waveStore";

vi.mock("@/features/terminal/lib/terminalSessionManager", () => ({
  getChatSessionIdsWithTerminals: () => new Set(),
  subscribeTerminalSessionRegistry: () => () => {},
}));

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/shared/api/acpConnection", async (original) => ({
  ...(await original<typeof import("@/shared/api/acpConnection")>()),
  getClient: async () => ({ host: new HostExt({ extMethod: rpc } as never) }),
}));
vi.mock("./sessionScratch", async (original) => ({
  ...(await original<typeof import("./sessionScratch")>()),
  scratchAvailable: () => true,
}));

const check: ScratchAcceptance = {
  conductorSessionId: "parent",
  rootRequestId: "request",
  acceptedWaveId: "revision",
  verdictMessageId: "answer",
  evidenceClear: true,
};
const members = ["first", "second"].map((sessionId) => ({
  sessionId,
  generation: crypto.randomUUID(),
}));
const receipt = { ...check, members };
const done = { status: "completed", reason: null, files: 2, bytes: 96 };
const settle = "_flock/scratch/settle";
const pending = "_flock/scratch/pending";
const tick = () => vi.advanceTimersByTimeAsync(16_100);
let stop: (() => void) | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  window.localStorage.clear();
  waves.resetWaveEngineStateCache();
  useChatSessionStore.setState({ hasHydratedSessions: true, sessions: [] });
  useChatStore.setState({
    hasHydratedMessageQueues: true,
    queuedMessageBySession: {},
    sessionStateById: {},
  });
  useConductorGraphStore.setState({ nodesById: {}, reportsByRunId: {} });
  for (const sessionId of ["parent", "first", "second", "child"]) {
    useConductorGraphStore.getState().registerNode({
      sessionId,
      projectId: "p",
      harnessId: "test",
      displayName: sessionId,
      runId: sessionId,
      parentSessionId:
        sessionId === "parent"
          ? null
          : sessionId === "child"
            ? "first"
            : "parent",
      rootConductorId: "parent",
      managedBy: sessionId === "parent" ? "ui" : "wave",
      status: "completed",
      role: sessionId === "parent" ? "conductor" : "worker",
    });
  }
  rpc.mockReset().mockImplementation(async (method, params) => {
    if (method === pending)
      return {
        members: params.rootRequestId
          ? members.map((m, i) => ({
              ...m,
              waveId: i ? "revision" : "initial",
              state: "ready",
            }))
          : [],
        consumerSessionIds: [],
      };
    if (method === settle) return done;
    throw new Error(`Unexpected method ${method}`);
  });
});
afterEach(() => {
  stop?.();
  resetMonitorJobStoreForTests();
  resetBackgroundWorkForTests();
  useBackgroundTasksStore.setState({ bySession: {} });
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function restart() {
  stop?.();
  waves.resetWaveEngineStateCache();
  stop = startScratchRecovery();
}

it("binds concurrent worker identities without passing paths or sharing generations", async () => {
  rpc.mockResolvedValue({});
  // Browser previews cannot bind. Exercise the real function with the platform seam.
  const platform = await import("@/shared/lib/platform");
  const runtime = await import("@/shared/api/flockStore");
  vi.spyOn(platform, "getPlatform").mockReturnValue("windows");
  vi.spyOn(runtime, "isDesktopRuntime").mockReturnValue(true);
  await Promise.all([
    bindSessionScratch("a", "parent", { waveId: "first", rootRequestId: "r" }),
    bindSessionScratch("b", "a"),
  ]);
  expect(rpc.mock.calls).toEqual([
    [
      "_flock/session/scratch/bind",
      {
        sessionId: "a",
        parentSessionId: "parent",
        conductorSessionId: "parent",
        waveId: "first",
        rootRequestId: "r",
      },
    ],
    ["_flock/session/scratch/bind", { sessionId: "b", parentSessionId: "a" }],
  ]);
});

it("commits exact group membership before settlement, replays deferred work once and acknowledges only success", async () => {
  waves.setWaveEngineState({
    ...waves.emptyWaveEngineState(),
    pendingScratchChecks: [check],
  });
  const flush = vi
    .spyOn(waves, "flushWaveEngineWrites")
    .mockRejectedValueOnce(new Error("locked"));
  restart();
  await tick();
  expect(flush).toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalledWith(settle, expect.anything());
  expect(waves.getWaveEngineState().pendingScratchReleases).toEqual([receipt]);
  rpc.mockResolvedValueOnce({ ...done, status: "deferred", reason: "locked" });
  await tick();
  expect(waves.getWaveEngineState().pendingScratchReleases).toEqual([receipt]);
  restart();
  await tick();
  await tick();
  expect(rpc.mock.calls.filter(([method]) => method === settle)).toEqual([
    [settle, { receipt, consumersIdle: true }],
    [settle, { receipt, consumersIdle: true }],
  ]);
  expect(waves.getWaveEngineState().pendingScratchReleases).toEqual([]);
});

it("waits for queue hydration, child work, monitor jobs, quota retries and autonomous continuations", async () => {
  waves.setWaveEngineState({
    ...waves.emptyWaveEngineState(),
    pendingScratchReleases: [receipt],
  });
  useChatStore.setState({ hasHydratedMessageQueues: false });
  restart();
  await tick();
  expect(rpc).not.toHaveBeenCalled();
  useChatStore.setState({
    hasHydratedMessageQueues: true,
    queuedMessageBySession: { child: [{} as never] },
  });
  await tick();
  useChatStore.setState({
    queuedMessageBySession: {},
    sessionStateById: {
      first: {
        ...INITIAL_SESSION_CHAT_RUNTIME,
        accountQuotaWaitUntil: Date.now() + 1,
      },
    },
  });
  await tick();
  useChatStore.setState({
    sessionStateById: {
      parent: { ...INITIAL_SESSION_CHAT_RUNTIME, activeRunId: "auto" },
    },
  });
  await tick();
  useChatStore.setState({ sessionStateById: {} });
  useConductorGraphStore.getState().patchNode("child", { status: "running" });
  await tick();
  useConductorGraphStore.getState().patchNode("child", { status: "completed" });
  resetMonitorJobStoreForTests({
    job: { state: "running", ownerSessionId: "child" } as never,
  });
  await tick();
  resetMonitorJobStoreForTests();
  useBackgroundTasksStore.setState({
    bySession: { second: [{ id: "a", state: "running" }] },
  });
  await tick();
  expect(rpc).not.toHaveBeenCalledWith(settle, expect.anything());
  useBackgroundTasksStore.setState({ bySession: {} });
  await tick();
  expect(rpc).toHaveBeenCalledWith(settle, { receipt, consumersIdle: true });
});

it("does not let a busy root stall an independent accepted request or release twice", async () => {
  const other = {
    ...receipt,
    rootRequestId: "parallel",
    acceptedWaveId: "parallel-wave",
    members: [members[1]],
  };
  const first = { ...receipt, members: [members[0]] };
  waves.setWaveEngineState({
    ...waves.emptyWaveEngineState(),
    pendingScratchReleases: [first, other],
  });
  useChatStore.setState({ queuedMessageBySession: { first: [{} as never] } });
  restart();
  await tick();
  expect(rpc.mock.calls.filter(([m]) => m === settle)).toEqual([
    [settle, { receipt: other, consumersIdle: true }],
  ]);
  expect(waves.getWaveEngineState().pendingScratchReleases).toEqual([first]);
  useChatStore.setState({ queuedMessageBySession: {} });
  await tick();
  expect(rpc.mock.calls.filter(([m]) => m === settle)).toHaveLength(2);
  expect(waves.getWaveEngineState().pendingScratchReleases).toEqual([]);
});

it("retains evidence cited after acceptance and refuses ambiguous persisted decisions", async () => {
  waves.setWaveEngineState({
    ...waves.emptyWaveEngineState(),
    pendingScratchReleases: [receipt],
  });
  useConductorGraphStore.getState().attachReport({
    runId: "child",
    summary: "opened trace",
    decisions: [],
    status: "completed",
    risks: [],
    needsOperator: false,
    nextSuggestedTask: null,
    artifacts: [
      {
        label: "trace",
        path: `scratch/sessions/${members[0].generation}/work/trace.log`,
      },
    ],
  });
  restart();
  await tick();
  expect(rpc).not.toHaveBeenCalledWith(settle, expect.anything());
  const saved = waves.getWaveEngineState();
  expect(
    waves.parseWaveEngineState({ ...saved, version: 3 }).pendingScratchReleases,
  ).toBeUndefined();
  expect(
    waves.parseWaveEngineState({ ...saved, waves: [null] })
      .pendingScratchReleases,
  ).toBeUndefined();
  expect(
    waves.parseWaveEngineState({
      ...saved,
      pendingScratchReleases: [{ ...receipt, evidenceClear: false }],
    }).pendingScratchReleases,
  ).toBeUndefined();
});

it("rechecks activity after flushing and bounds retries on persistent native failures", async () => {
  waves.setWaveEngineState({
    ...waves.emptyWaveEngineState(),
    pendingScratchReleases: [receipt],
  });
  vi.spyOn(waves, "flushWaveEngineWrites").mockImplementationOnce(async () => {
    useChatStore.setState({
      queuedMessageBySession: { second: [{} as never] },
    });
  });
  restart();
  await tick();
  expect(rpc).not.toHaveBeenCalledWith(settle, expect.anything());
  rpc.mockResolvedValue({ ...done, status: "deferred" });
  useChatStore.setState({ queuedMessageBySession: {} });
  await vi.advanceTimersByTimeAsync(200_000);
  expect(rpc.mock.calls.filter(([m]) => m === settle)).toHaveLength(3);
  expect(waves.getWaveEngineState().pendingScratchReleases).toEqual([receipt]);
});

it("only recovers positive native orphan candidates and never interprets archive as approval", async () => {
  const orphan: ScratchMember = {
    sessionId: "deleted",
    generation: crypto.randomUUID(),
  };
  const chat = { sessionId: "ordinary", generation: crypto.randomUUID() };
  useChatSessionStore.setState({
    sessions: [
      {
        id: chat.sessionId,
        archivedAt: "today",
        title: "Chat",
        createdAt: "now",
        updatedAt: "now",
        messageCount: 1,
      },
    ],
  });
  rpc.mockImplementation(async (method, params) =>
    method === pending
      ? {
          members: params.sessionId
            ? [{ ...chat, state: "ready", waveId: null }]
            : [orphan],
          consumerSessionIds: ["child"],
        }
      : done,
  );
  restart();
  await tick();
  expect(rpc).toHaveBeenCalledWith(settle, { ...orphan, consumersIdle: true });
  expect(await archivedScratch(chat.sessionId)).toEqual(chat);
  const confirm = "_flock/session/scratch/confirm_archived";
  await confirmArchivedScratch({ ...chat, generation: "stale" });
  expect(rpc).not.toHaveBeenCalledWith(confirm, expect.anything());
  await confirmArchivedScratch(chat);
  expect(rpc).toHaveBeenCalledWith(confirm, {
    ...chat,
    confirmed: true,
    consumersIdle: true,
  });
});

const confirmMethod = "_flock/session/scratch/confirm_archived";
const chat = { sessionId: "archived", generation: crypto.randomUUID() };
function lockedChat() {
  let state = "ready";
  useChatSessionStore.setState({
    sessions: [
      {
        id: chat.sessionId,
        archivedAt: "today",
        title: "Chat",
        createdAt: "now",
        updatedAt: "now",
        messageCount: 1,
      },
    ],
  });
  rpc.mockImplementation(async (method, params) => {
    if (method === pending)
      return {
        members:
          params.sessionId || state === "claimed"
            ? [{ ...chat, waveId: null, state }]
            : [],
        consumerSessionIds: [],
      };
    if (method === confirmMethod || method === settle) {
      state = "claimed";
      return { ...done, status: "deferred", reason: "locked" };
    }
    throw new Error(method);
  });
}

it("rediscovers the same claimed generation for manual retry without restart", async () => {
  lockedChat();
  expect((await confirmArchivedScratch(chat))?.status).toBe("deferred");
  expect(await archivedScratch(chat.sessionId)).toEqual(chat);
  await confirmArchivedScratch(chat);
  expect(rpc.mock.calls.filter(([m]) => m === confirmMethod)).toHaveLength(2);
});

it("retries a post-startup claim with a bounded delay and stops after three failures", async () => {
  lockedChat();
  restart();
  await tick();
  expect((await confirmArchivedScratch(chat))?.status).toBe("deferred");
  await vi.advanceTimersByTimeAsync(10_000);
  expect(rpc).not.toHaveBeenCalledWith(settle, expect.anything());
  await vi.advanceTimersByTimeAsync(200_000);
  expect(rpc.mock.calls.filter(([m]) => m === settle)).toEqual(
    Array(3).fill([settle, { ...chat, consumersIdle: true }]),
  );
});

it("does not settle the accepted wave while a provider is preparing or streaming", async () => {
  waves.setWaveEngineState({
    ...waves.emptyWaveEngineState(),
    pendingScratchReleases: [receipt],
  });
  const store = useChatStore.getState();
  store.setPendingAssistantProvider("first", "codex-acp");
  restart();
  await tick();
  store.setChatState("first", "streaming");
  store.setPendingAssistantProvider("first", null);
  await tick();
  expect(rpc).not.toHaveBeenCalledWith(settle, expect.anything());
  store.setChatState("first", "idle");
  await tick();
  expect(rpc).toHaveBeenCalledWith(settle, { receipt, consumersIdle: true });
});

it("continues past a busy startup page and never repeats the completed page", async () => {
  const blocked = members[0];
  const eligible = members[1];
  useChatStore.setState({ queuedMessageBySession: { first: [{} as never] } });
  rpc.mockImplementation(async (method, params) => {
    if (method === settle) return done;
    if (method !== pending) throw new Error(method);
    if (params.sessionId || params.afterGeneration === blocked.generation)
      return {
        members: [eligible],
        consumerSessionIds: [],
        nextGeneration: null,
      };
    return {
      members: [blocked],
      consumerSessionIds: [],
      nextGeneration: blocked.generation,
    };
  });
  restart();
  await tick();
  expect(rpc).not.toHaveBeenCalledWith(settle, expect.anything());
  await tick();
  await tick();
  expect(rpc).toHaveBeenCalledWith(pending, {
    afterGeneration: blocked.generation,
  });
  expect(rpc.mock.calls.filter(([m]) => m === settle)).toEqual([
    [settle, { ...eligible, consumersIdle: true }],
  ]);
});

it("recovers a lost confirmation reply without authorizing the replacement generation", async () => {
  lockedChat();
  restart();
  await tick();
  const replacement = {
    ...chat,
    generation: crypto.randomUUID(),
    state: "ready",
    waveId: null,
  };
  rpc
    .mockResolvedValueOnce({
      members: [{ ...chat, state: "ready", waveId: null }],
      consumerSessionIds: [],
    })
    .mockRejectedValueOnce(new Error("disconnected"));
  await expect(confirmArchivedScratch(chat)).rejects.toThrow("disconnected");
  rpc.mockImplementation(async (method) =>
    method === pending
      ? { members: [replacement], consumerSessionIds: [] }
      : done,
  );
  await confirmArchivedScratch(chat);
  await tick();
  await tick();
  expect(rpc.mock.calls.filter(([m]) => m === confirmMethod)).toHaveLength(1);
  expect(rpc.mock.calls.filter(([m]) => m === settle)).toEqual([
    [settle, { ...chat, consumersIdle: true }],
  ]);
});
