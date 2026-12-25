/**
 * The cleanup job against a wave that is still live, with the real sync pass
 * and the real wave engine: a step that sent its report block is archived on
 * the next run, and the wave goes on from its graph record. A step that ended
 * without one keeps its chat until the wave closes.
 */
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  type ChatSession,
  useChatSessionStore,
} from "@/features/chat/stores/chatSessionStore";
import { useChatStore } from "@/features/chat/stores/chatStore";
import { resetBackgroundWorkForTests } from "@/features/conductor/backgroundWork";
import { useConductorGraphStore } from "@/features/conductor/conductorGraphStore";
import { useMonitorJobStore } from "@/features/conductor/monitorJobStore";
import type { StructuredReport } from "@/features/conductor/types";
import { useConductorGraphSync } from "@/features/conductor/useConductorGraphSync";
import { waveDigestMarker } from "@/features/conductor/waveDigest";
import { RESTARTED_STEP_NOTE } from "@/features/conductor/waveEngine";
import { WAVE_REPORT_NUDGE_PROMPT } from "@/features/conductor/wavePrompts";
import { resetWaveRunnerForTests } from "@/features/conductor/waveRunner";
import {
  getWaveEngineState,
  resetWaveEngineStateCache,
} from "@/features/conductor/waveStore";
import {
  restartWaveStep,
  waveToWire,
} from "@/features/flockctl/commands/runtime/waves";
import {
  type RevalidateAutoArchive,
  useAutoArchiveSessions,
} from "@/features/sessions/hooks/useAutoArchiveSessions";
import type { Message } from "@/shared/types/messages";
import { scheduleChildCleanup } from "./childCleanup";
import {
  executeCronJob,
  stopCronSchedulerForTests,
  tickCronJobs,
} from "./cronRuntime";
import { getCronJobs, resetCronStoreForTests } from "./cronStore";

const mocks = vi.hoisted(() => ({
  info: vi.fn(),
  history: vi.fn(),
  archiveIfUnchanged: vi.fn(),
  runCommand: vi.fn(),
  spawn: vi.fn(),
  deliverEnvelope: vi.fn(),
  loadSessionMessages: vi.fn(),
}));
vi.mock("./cronApi", () => ({ runCronCommand: mocks.runCommand }));
vi.mock("@/shared/api/acpApi", async (original) => ({
  ...(await original<typeof import("@/shared/api/acpApi")>()),
  readHistoryPage: mocks.history,
  archiveSessionIfUnchanged: mocks.archiveIfUnchanged,
}));
vi.mock("@/shared/api/acp", async (original) => ({
  ...(await original<typeof import("@/shared/api/acp")>()),
  acpGetSessionInfo: mocks.info,
}));
vi.mock("@/features/terminal/lib/terminalSessionManager", () => ({
  getChatSessionIdsWithTerminals: () => new Set<string>(),
  subscribeTerminalSessionRegistry: () => () => {},
}));
vi.mock("@/features/chat/stores/chatSessionOperations", async (original) => ({
  ...(await original<
    typeof import("@/features/chat/stores/chatSessionOperations")
  >()),
  updateSessionTitle: vi.fn(async () => {}),
}));
// The transcript loader the sync pass would use to read a worker again.
vi.mock("@/features/chat/lib/sessionActivation", async (original) => ({
  ...(await original<typeof import("@/features/chat/lib/sessionActivation")>()),
  loadSessionMessages: mocks.loadSessionMessages,
}));
vi.mock("@/features/benchmarks/lib/ownedTaskExecution", () => ({
  ownedTaskExecution: { getMode: vi.fn(async () => null) },
}));
vi.mock("@/features/benchmarks/lib/executorSelection", () => ({
  executorSelection: {
    get: vi.fn(async () => null),
    select: vi.fn(
      async (
        request: import("@/features/benchmarks/lib/executorSelection").ApplicationExecutorRequest,
      ) => ({
        chosen:
          request.candidates.find((row) => row.available)?.configuration ??
          null,
        reason: "persona_prior",
      }),
    ),
    observe: vi.fn(async () => undefined),
    syncOutcome: vi.fn(async () => undefined),
  },
}));
vi.mock("@/features/conductor/spawnOrchestrator", () => ({
  spawnConductorChildSession: mocks.spawn,
}));
vi.mock("@/features/conductor/digestDelivery", () => ({
  deliverEnvelope: mocks.deliverEnvelope,
  classifyDigestDispatchError: () => ({ status: "failed" as const }),
}));

const CONDUCTOR_ID = "conductor-1";
/** Older than any run of these tests, as the host reports an untouched chat. */
const stamp = new Date(1_700_000_000_000).toISOString();

function sessionRow(id: string) {
  return {
    id,
    title: id,
    createdAt: stamp,
    updatedAt: stamp,
    messageCount: 1,
    archiveEventCursor: 1,
  };
}

/** Chats the mocked host has archived. */
const hostArchived = new Set<string>();

/** What AppShell's archive transaction does for an automatic archive. */
const archive = vi.fn(
  async (session: ChatSession, check: RevalidateAutoArchive) => {
    const observed = await check();
    if (!observed) return { ok: false, reason: "archive_precondition_failed" };
    const archived = await useChatSessionStore
      .getState()
      .archiveSession(session.id, session, observed);
    if (!archived) return { ok: false, reason: "archive_precondition_failed" };
    useChatStore
      .getState()
      .cleanupSession(session.id, { preserveUnsent: true });
    return { ok: true };
  },
);
const archivedIds = () => archive.mock.calls.map(([session]) => session.id);

/** Turns are minutes apart in life; the engine orders a chat by these. */
let createdClock = 0;

function assistant(id: string, text: string): Message {
  createdClock += 1_000;
  return {
    id,
    role: "assistant",
    created: createdClock,
    content: [{ type: "text", text }],
    metadata: { completionStatus: "completed" },
  };
}

function plan(steps: readonly object[]): string {
  return `On it.\n\n\`\`\`distill-wave\n${JSON.stringify({ steps })}\n\`\`\``;
}

function reportBlock(summary: string, needsOperator = false): string {
  return `Done.\n\n\`\`\`distill-report\n${JSON.stringify({
    status: "completed",
    summary,
    decisions: [],
    artifacts: [],
    risks: [],
    needsOperator,
    nextSuggestedTask: null,
  })}\n\`\`\``;
}

const graph = () => useConductorGraphStore.getState();
const chat = () => useChatStore.getState();

function node(sessionId: string) {
  const found = graph().getNode(sessionId);
  if (!found) throw new Error(`Expected a node for ${sessionId}`);
  return found;
}

function report(sessionId: string): StructuredReport | undefined {
  return graph().getReport(node(sessionId).runId);
}

function wave() {
  const [found] = getWaveEngineState().waves;
  if (!found) throw new Error("Expected a wave");
  return found;
}

function job() {
  const found = Object.values(getCronJobs()).find(
    (item) => item.ownerSessionId === CONDUCTOR_ID,
  );
  if (!found) throw new Error("Expected a cleanup job");
  return found;
}

/** The sessions the engine started, in the order it started them. */
const sessions: string[] = [];
/** Numbers the tests, so that no two of them share a session id. */
let testRun = 0;

/** The engine has started this many sessions; returns their ids. */
async function started(count: number): Promise<string[]> {
  await vi.waitFor(() => expect(sessions).toHaveLength(count));
  return [...sessions];
}

/** The step's turn begins. */
function work(sessionId: string): void {
  chat().setChatState(sessionId, "streaming");
}

/** The step's turn ends on `text`. */
function reply(sessionId: string, text: string): void {
  work(sessionId);
  chat().addMessage(sessionId, assistant(`${sessionId}-${createdClock}`, text));
  chat().setChatState(sessionId, "idle");
}

function digests(): string[] {
  const marker = waveDigestMarker(wave().waveId, 0);
  return mocks.deliverEnvelope.mock.calls
    .filter(
      ([target, text]) => target === CONDUCTOR_ID && text.includes(marker),
    )
    .map(([, text]) => text as string);
}

function conduct(steps: readonly object[]): void {
  chat().addMessage(CONDUCTOR_ID, assistant("plan-1", plan(steps)));
}

describe("child cleanup in a live wave", () => {
  beforeEach(() => {
    localStorage.clear();
    createdClock = Date.now() - 600_000;
    testRun += 1;
    sessions.length = 0;
    hostArchived.clear();
    resetCronStoreForTests();
    resetBackgroundWorkForTests();
    resetWaveEngineStateCache();
    resetWaveRunnerForTests();

    mocks.spawn.mockImplementation(
      async (args: {
        waveId: string;
        stepIndex: number;
        anchorMessageId?: string;
      }) => {
        const sessionId = `wave-${testRun}-step-${args.stepIndex + 1}-chat-${sessions.length + 1}`;
        const runId = `run-${sessionId}`;
        useChatSessionStore.setState((state) => ({
          sessions: [...state.sessions, sessionRow(sessionId)],
        }));
        graph().registerNode({
          sessionId,
          projectId: "project",
          role: "worker",
          managedBy: "wave",
          parentSessionId: CONDUCTOR_ID,
          rootConductorId: CONDUCTOR_ID,
          runId,
          harnessId: "goose",
          displayName: sessionId,
          status: "starting",
          waveId: args.waveId,
          stepIndex: args.stepIndex,
          anchorMessageId: args.anchorMessageId,
        });
        // The real spawn enrols every child as it registers it.
        scheduleChildCleanup(sessionId);
        sessions.push(sessionId);
        return { sessionId, runId };
      },
    );
    // A real user message through the cross-session path, as in the app.
    mocks.deliverEnvelope.mockImplementation(
      async (sessionId: string, text: string) => {
        chat().addMessage(sessionId, {
          id: `envelope-${crypto.randomUUID()}`,
          role: "user",
          created: Date.now(),
          content: [{ type: "text", text }],
          metadata: { origin: "distillctl_cross_session" },
        });
        return { status: "dispatched" as const };
      },
    );
    mocks.loadSessionMessages.mockImplementation(async () => true);
    mocks.history.mockImplementation(async () => ({
      events: [],
      olderCursor: null,
    }));
    mocks.info.mockImplementation(async (id: string) => ({
      ...sessionRow(id),
      sessionId: id,
      ...(hostArchived.has(id) ? { archivedAt: stamp } : {}),
    }));
    mocks.archiveIfUnchanged.mockImplementation(async (id: string) => {
      hostArchived.add(id);
      return true;
    });

    useChatSessionStore.setState({
      sessions: [sessionRow(CONDUCTOR_ID)],
      activeSessionId: CONDUCTOR_ID,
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
    graph().registerNode({
      sessionId: CONDUCTOR_ID,
      projectId: "project",
      role: "conductor",
      managedBy: "ui",
      parentSessionId: null,
      rootConductorId: CONDUCTOR_ID,
      runId: null,
      harnessId: "goose",
      displayName: "Producer",
      status: "stopped",
    });
    renderHook(() => useConductorGraphSync());
    renderHook(() => useAutoArchiveSessions(archive));
  });

  afterEach(() => {
    stopCronSchedulerForTests();
    cleanup();
    resetWaveRunnerForTests();
    expect(mocks.runCommand).not.toHaveBeenCalled();
    vi.clearAllMocks();
  });

  it("archives a step once it has sent its report, and the wave hands that report on and closes", async () => {
    conduct([
      { role: "scout", subtask: "Find every caller", access: [] },
      { role: "researcher", subtask: "Read the upstream docs", access: [] },
      { role: "oracle", subtask: "Answer from both reports", access: "all" },
    ]);
    const [one, two] = await started(2);
    reply(one, reportBlock("Three callers in src/"));
    work(two);
    expect(node(one).status).toBe("completed");
    expect(node(two).status).toBe("running");
    const stored = report(one);
    expect(stored).toMatchObject({
      summary: "Three callers in src/",
      fromReportBlock: true,
    });
    expect(stored?.synthesized).toBeUndefined();

    // The job's own half-hourly run, with the wave still at work.
    const { createdAt } = job();
    tickCronJobs(createdAt + 1_799_999);
    expect(job().runCount).toBe(0);
    tickCronJobs(createdAt + 1_800_000);
    await vi.waitFor(() => expect(job().runCount).toBe(1));
    expect(archivedIds()).toEqual([one]);
    expect(wave().phase).toBe("running");
    expect(
      useChatSessionStore.getState().getSession(one)?.archivedAt,
    ).toBeTruthy();
    expect(chat().messagesBySession[one]).toBeUndefined();
    // The sync pass keeps the report it has and asks for no transcript.
    expect(report(one)).toBe(stored);
    expect(mocks.loadSessionMessages).not.toHaveBeenCalledWith(one);
    expect(waveToWire(wave(), "full").steps[0]).toMatchObject({
      session_id: one,
      status: "completed",
      report: { status: "completed", summary: "Three callers in src/" },
    });

    // The second step asks for the operator: its chat keeps today's timing.
    reply(two, reportBlock("The docs name two entry points", true));
    const [, , three] = await started(3);
    expect(mocks.spawn.mock.calls[2][0].prompt).toContain(
      "Three callers in src/",
    );
    expect(mocks.spawn.mock.calls[2][0].prompt).toContain(
      "The docs name two entry points",
    );
    work(three);
    await executeCronJob(job().id);
    expect(archivedIds()).toEqual([one]);

    reply(three, reportBlock("Both reports agree"));
    await vi.waitFor(() => expect(digests()).toHaveLength(1));
    const [digest] = digests();
    expect(digest).toContain("Three callers in src/");
    expect(digest).toContain("The docs name two entry points");
    expect(digest).toContain("Both reports agree");
    expect(report(one)).toMatchObject({
      status: "completed",
      summary: "Three callers in src/",
      needsOperator: false,
    });
    expect(mocks.loadSessionMessages).not.toHaveBeenCalledWith(one);

    await vi.waitFor(() => expect(wave().phase).toBe("awaitingVerdict"));
    chat().addMessage(
      CONDUCTOR_ID,
      assistant(
        "verdict-1",
        'All three agree.\n\n```distill-verdict\n{"verdict":"accept"}\n```',
      ),
    );
    await vi.waitFor(() => expect(getWaveEngineState().waves).toHaveLength(0));

    await executeCronJob(job().id);
    expect(archivedIds()).toEqual([one, two, three]);
    expect(job().status).toBe("completed");
  });

  it("runs an archived step again in a new session, and the wave goes on", async () => {
    conduct([
      { role: "scout", subtask: "Find every caller", access: [] },
      { role: "researcher", subtask: "Read the upstream docs", access: [] },
    ]);
    const [one, two] = await started(2);
    reply(one, reportBlock("Three callers in src/"));
    work(two);
    await executeCronJob(job().id);
    expect(archivedIds()).toEqual([one]);

    expect(await restartWaveStep(wave(), 1, "Look in tests/ as well.")).toBe(
      one,
    );
    const [, , again] = await started(3);
    expect(again).not.toBe(one);
    expect(mocks.spawn.mock.calls[2][0]).toMatchObject({
      waveId: wave().waveId,
      stepIndex: 0,
    });
    expect(mocks.spawn.mock.calls[2][0].prompt).toContain(RESTARTED_STEP_NOTE);
    expect(mocks.spawn.mock.calls[2][0].prompt).toContain(
      "Look in tests/ as well.",
    );
    expect(waveToWire(wave(), "summary").steps[0]).toMatchObject({
      session_id: again,
      resumed_from_session_id: one,
    });

    reply(again, reportBlock("Five callers, two of them in tests/"));
    reply(two, reportBlock("The docs name two entry points"));
    await vi.waitFor(() => expect(digests()).toHaveLength(1));
    expect(digests()[0]).toContain("Five callers, two of them in tests/");
    expect(digests()[0]).not.toContain("Three callers in src/");
    await vi.waitFor(() => expect(wave().phase).toBe("awaitingVerdict"));
    // The chat that was archived stays as it was: nothing reopened or read it.
    expect(
      useChatSessionStore.getState().getSession(one)?.archivedAt,
    ).toBeTruthy();
    expect(mocks.loadSessionMessages).not.toHaveBeenCalledWith(one);

    // Both reports are stored, so neither chat waits for the verdict.
    await executeCronJob(job().id);
    expect(archivedIds()).toEqual([one, two, again]);
  });

  it("keeps the chat of a step that said its work still runs and will be woken", async () => {
    conduct([
      {
        role: "scout",
        subtask: "Watch the deploy, say how it ended",
        access: [],
      },
      { role: "researcher", subtask: "Read the upstream docs", access: [] },
    ]);
    const [one, two] = await started(2);
    work(two);
    // The agent schedules its own wake-up and ends the turn without a report.
    work(one);
    chat().addMessage(one, {
      id: `${one}-wake`,
      role: "assistant",
      created: Date.now(),
      content: [
        {
          type: "toolRequest",
          id: "w1",
          name: "ScheduleWakeup",
          toolName: "ScheduleWakeup",
          arguments: { delaySeconds: 600, reason: "the deploy runs" },
          status: "completed",
          startedAt: Date.now(),
        },
        {
          type: "toolResponse",
          id: "w1",
          name: "ScheduleWakeup",
          result: "Next wakeup scheduled (in 600s). End the turn.",
          isError: false,
        },
        { type: "text", text: "The deploy runs. I look again in ten minutes." },
      ],
      metadata: { completionStatus: "completed" },
    } as Message);
    chat().setChatState(one, "idle");
    // Asked for its report, it answers as the prompt tells it to: "If work
    // you started is still running, do not report yet: say what is running
    // and end your turn, and you are woken when it ends."
    expect(mocks.deliverEnvelope).toHaveBeenCalledWith(
      one,
      WAVE_REPORT_NUDGE_PROMPT,
    );
    reply(one, "The deploy still runs, so I do not report yet.");

    await executeCronJob(job().id);
    expect(wave().phase).toBe("running");
    // Archiving closes the agent's session on the host, and its wake-up with it.
    if (!hostArchived.has(one)) {
      reply(one, reportBlock("The deploy finished green"));
    }
    reply(two, reportBlock("The docs name two entry points"));
    await vi.waitFor(() => expect(digests()).toHaveLength(1));
    expect(digests()[0]).toContain("The deploy finished green");

    // Now that it has sent its report, it does not wait for the verdict.
    await vi.waitFor(() => expect(wave().phase).toBe("awaitingVerdict"));
    await executeCronJob(job().id);
    expect(archivedIds()).toEqual([one, two]);
  });

  it("keeps a step until the wave closes when no report block of it is on record", async () => {
    conduct([
      { role: "scout", subtask: "Find every caller", access: [] },
      { role: "researcher", subtask: "Read the upstream docs", access: [] },
      { role: "scout", subtask: "List the tests", access: [] },
    ]);
    const [spoke, older, three] = await started(3);
    work(three);
    // Asked for its report block, the first answers in plain words again.
    reply(spoke, "Three callers in src/");
    reply(spoke, "As I said, three callers in src/");
    expect(node(spoke).status).toBe("completed");
    expect(report(spoke)).toMatchObject({
      status: "completed",
      summary: "As I said, three callers in src/",
      needsOperator: false,
    });
    // The second sent its block, and an older version of the app stored the
    // report. The sync pass has the reply at hand and adds nothing to it.
    reply(older, reportBlock("The docs name two entry points"));
    const { fromReportBlock, ...stored } = report(older) ?? {};
    expect(fromReportBlock).toBe(true);
    graph().attachReport(stored as StructuredReport);
    expect(chat().messagesBySession[older]).toHaveLength(1);
    expect(report(older)).toEqual(stored);

    await executeCronJob(job().id);
    expect(wave().phase).toBe("running");
    expect(archive).not.toHaveBeenCalled();

    // The digest is out and the wave waits for its verdict: they still stay.
    reply(three, reportBlock("Four tests"));
    await vi.waitFor(() => expect(wave().phase).toBe("awaitingVerdict"));
    expect(digests()[0]).toContain("As I said, three callers in src/");
    await executeCronJob(job().id);
    expect(archivedIds()).toEqual([three]);

    chat().addMessage(
      CONDUCTOR_ID,
      assistant(
        "verdict-1",
        'Good.\n\n```distill-verdict\n{"verdict":"accept"}\n```',
      ),
    );
    await vi.waitFor(() => expect(getWaveEngineState().waves).toHaveLength(0));
    await executeCronJob(job().id);
    expect(archivedIds()).toEqual([three, spoke, older]);
    expect(job().status).toBe("completed");
  });

  it("leaves a step that is asked for its report or still has a monitor job", async () => {
    conduct([
      { role: "scout", subtask: "Find every caller", access: [] },
      { role: "researcher", subtask: "Read the upstream docs", access: [] },
    ]);
    const [one, two] = await started(2);
    // The first turn ends without the report block: the step is asked for it.
    reply(one, "Started the readers. Waiting.");
    expect(mocks.deliverEnvelope).toHaveBeenCalledWith(
      one,
      WAVE_REPORT_NUDGE_PROMPT,
    );
    expect(node(one)).toMatchObject({ status: "running", reportNudged: true });
    // The second reported, but a job it started will wake it again.
    useMonitorJobStore.setState({ liveOwnerIds: new Set([two]) });
    reply(two, reportBlock("The docs name two entry points"));
    expect(node(two).status).toBe("running");

    await executeCronJob(job().id);
    expect(archive).not.toHaveBeenCalled();
    expect(job().cleanupTargets?.map(({ sessionId }) => sessionId)).toEqual([
      one,
      two,
    ]);

    // The first answers with its report; the second still has its job.
    reply(one, reportBlock("Three callers in src/"));
    expect(node(one).status).toBe("completed");
    await executeCronJob(job().id);
    expect(archivedIds()).toEqual([one]);
    expect(wave().phase).toBe("running");
  });
});
