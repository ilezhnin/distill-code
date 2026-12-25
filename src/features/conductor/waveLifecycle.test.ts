import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { admitSystemInheritedQueuedMessage } from "@/features/chat/lib/admittedSend";
import { parkWithdrawnQueuedMessage } from "@/features/chat/lib/queuedMessageFailure";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { useChatStore } from "@/features/chat/stores/chatStore";
import { i18n } from "@/shared/i18n";
import type { Message } from "@/shared/types/messages";

import { useConductorGraphStore } from "./conductorGraphStore";
import type { SessionNode, StructuredReport } from "./types";
import { waveDigestMarker } from "./waveDigest";
import { isWorkerReleased } from "./waveVerdict";

vi.mock("./sessionScratch", () => ({ scratchAvailable: () => true }));

// These lifecycle fixtures use ordinary waves without an opted-in native task mode.
vi.mock("@/features/benchmarks/lib/ownedTaskExecution", () => ({
  ownedTaskExecution: { getMode: vi.fn(async () => null) },
}));

// The lifecycle test owns child dispatch; the native decision store is isolated.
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

const spawnConductorChildSession = vi.hoisted(() => vi.fn());
vi.mock("./spawnOrchestrator", () => ({ spawnConductorChildSession }));

/**
 * The envelope is mocked at `deliverEnvelope`, the single seam every outgoing
 * message in this feature goes through, and the mock commits what the real
 * flockctl path commits: a user message with `origin: "distillctl_cross_session"`.
 * Everything downstream of that — the verdict anchor, the re-entrancy checks,
 * the card — reads the transcript, so the tests exercise the real machinery.
 */
const deliverEnvelope = vi.hoisted(() => vi.fn());
vi.mock("./digestDelivery", () => ({
  deliverEnvelope,
  classifyDigestDispatchError: () => ({ status: "failed" as const }),
}));

/**
 * The transcript loader, mocked at the same seam the app uses. Its default
 * behaviour here is the honest worst case: it resolves without producing a
 * transcript, which is what a failed replay or an archived session looks like.
 */
const loadSessionMessages = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/features/chat/lib/sessionActivation", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/features/chat/lib/sessionActivation")
  >()),
  loadSessionMessages,
}));

const { resetWaveRunnerForTests, runWaveEngineTick } = await import(
  "./waveRunner"
);
const {
  getWaveEngineState,
  resetWaveEngineStateCache,
  hasWaveTombstone,
  updateWaveEngineState,
  withWave,
} = await import("./waveStore");
const { retryWaveDigest } = await import("./waveRetry");
const { stopWaveByOperator } = await import("./waveStop");
const { WAVE_VERDICT_SILENCE_SAMPLE_MS, goalTurnMarker } = await import(
  "./waveLifecycle"
);
const { getWaveTelemetry } = await import("./waveTelemetryStore");

const CONDUCTOR_ID = "conductor-1";

const PLAN = `Working on it.\n\n\`\`\`distill-wave\n{"steps":[{"role":"scout","subtask":"Find every caller","access":[]}]}\n\`\`\``;

const REVISION_PLAN = `\`\`\`distill-wave\n{"steps":[{"role":"qa","subtask":"Re-check the callers against the tests","access":"all"}]}\n\`\`\``;

/**
 * The engine remembers the newest message it has handled per conductor, so a
 * later turn has to be stamped later — as it is in life, where turns are
 * minutes apart. Starts above the fixed times the digest fixtures use.
 */
let createdClock = 1_000;

function nextCreated(): number {
  createdClock += 1_000;
  return createdClock;
}

function assistant(id: string, text: string): Message {
  return {
    id,
    role: "assistant",
    created: nextCreated(),
    content: [{ type: "text", text }],
    metadata: { completionStatus: "completed" },
  };
}

function conductorNode(): SessionNode {
  return {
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

function conductorMessages(): Message[] {
  return useChatStore.getState().messagesBySession[CONDUCTOR_ID] ?? [];
}

function appendConductorMessage(message: Message): void {
  useChatStore.setState((state) => ({
    messagesBySession: {
      ...state.messagesBySession,
      [CONDUCTOR_ID]: [
        ...(state.messagesBySession[CONDUCTOR_ID] ?? []),
        message,
      ],
    },
  }));
}

function noticeTexts(): string[] {
  return conductorMessages().flatMap((message) =>
    message.content.flatMap((block) =>
      block.type === "systemNotification" ? [block.text] : [],
    ),
  );
}

function noticeActions() {
  return conductorMessages().flatMap((message) =>
    message.content.flatMap((block) =>
      block.type === "systemNotification" && block.action ? [block.action] : [],
    ),
  );
}

/** Finishes every spawned child of the live wave, with a real report. */
function completeAllSteps(summaryPrefix = "did the thing"): void {
  const graph = useConductorGraphStore.getState();
  for (const node of Object.values(graph.nodesById)) {
    if (node.role !== "worker" || !node.runId) continue;
    graph.attachReport(
      report(node.runId, `${summaryPrefix} ${node.sessionId}`),
    );
    graph.patchNode(node.sessionId, { status: "completed" });
  }
}

/** Drives the tick until the queued async deliveries have settled. */
async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    runWaveEngineTick();
    await Promise.resolve();
    await Promise.resolve();
  }
}

describe("wave closed loop", () => {
  beforeEach(async () => {
    await i18n.loadNamespaces("chat");
    createdClock = 1_000;
    window.localStorage.clear();
    resetWaveEngineStateCache();
    resetWaveRunnerForTests();
    spawnConductorChildSession.mockReset();
    deliverEnvelope.mockReset();
    loadSessionMessages.mockReset();
    loadSessionMessages.mockImplementation(async () => true);

    let counter = 0;
    spawnConductorChildSession.mockImplementation(async (args) => {
      counter += 1;
      const sessionId = `child-${counter}`;
      const runId = `run-${counter}`;
      useConductorGraphStore.getState().registerNode({
        sessionId,
        projectId: "project",
        role: "worker",
        managedBy: "wave",
        parentSessionId: CONDUCTOR_ID,
        rootConductorId: CONDUCTOR_ID,
        runId,
        harnessId: "goose",
        displayName: `Worker ${counter}`,
        status: "running",
        waveId: args.waveId,
        stepIndex: args.stepIndex,
        anchorMessageId: args.anchorMessageId,
      });
      return { sessionId, runId };
    });
    deliverEnvelope.mockImplementation(
      async (_sessionId: string, text: string) => {
        appendConductorMessage({
          id: `envelope-${crypto.randomUUID()}`,
          role: "user",
          created: Date.now(),
          content: [{ type: "text", text }],
          metadata: { origin: "distillctl_cross_session" },
        });
        return { status: "dispatched" as const };
      },
    );

    useChatSessionStore.setState({ hasHydratedSessions: true });
    useChatStore.setState({
      messagesBySession: { [CONDUCTOR_ID]: [assistant("plan-1", PLAN)] },
      sessionStateById: {},
      queuedMessageBySession: {},
    });
    useConductorGraphStore.setState({ nodesById: {}, reportsByRunId: {} });
    useConductorGraphStore.getState().registerNode(conductorNode());
  });

  afterEach(() => {
    resetWaveRunnerForTests();
  });

  /** Whether cleanup may archive this worker now. */
  function isReleased(sessionId: string): boolean {
    const graph = useConductorGraphStore.getState();
    const node = graph.getNode(sessionId);
    if (!node) throw new Error("Expected a wave worker");
    return isWorkerReleased(
      node,
      getWaveEngineState().waves,
      graph.getReport(node.runId),
    );
  }

  async function runWaveToDigest(): Promise<void> {
    await settle();
    expect(spawnConductorChildSession).toHaveBeenCalledTimes(1);
    completeAllSteps();
    await settle();
  }

  it("delivers one digest and then waits for a verdict", async () => {
    await runWaveToDigest();
    expect(deliverEnvelope).toHaveBeenCalledTimes(1);
    const [wave] = getWaveEngineState().waves;
    expect(wave.phase).toBe("awaitingVerdict");
    expect(deliverEnvelope.mock.calls[0][1]).toContain(
      waveDigestMarker(wave.waveId, 0),
    );
    // The step's report is flagged before the send, so a second pass — and a
    // restart in the middle of one — cannot publish it twice.
    expect(
      useConductorGraphStore.getState().getReport("run-1")?.publishedToParent,
    ).toBe(true);
    expect(deliverEnvelope).toHaveBeenCalledTimes(1);
  });

  it("closes the wave on accept and posts nothing extra", async () => {
    await runWaveToDigest();
    const noticesBefore = noticeTexts().length;
    // No report block of its own is on record, so it waits for the verdict.
    expect(isReleased("child-1")).toBe(false);
    appendConductorMessage(
      assistant(
        "verdict-1",
        'Three callers, all in src/.\n\n```distill-verdict\n{"verdict":"accept"}\n```',
      ),
    );
    await settle();
    expect(getWaveEngineState().waves).toHaveLength(0);
    expect(isReleased("child-1")).toBe(true);
    expect(getWaveEngineState().pendingScratchChecks).toEqual([
      expect.objectContaining({
        conductorSessionId: CONDUCTOR_ID,
        rootRequestId: "plan-1",
        verdictMessageId: "verdict-1",
        evidenceClear: true,
      }),
    ]);
    // The engine record is gone; the telemetry record is what remains of it.
    const telemetry = getWaveTelemetry();
    expect(telemetry.records).toHaveLength(1);
    expect(telemetry.records[0]).toMatchObject({
      outcome: "accepted",
      stepCount: 1,
      revisionIndex: 0,
    });
    expect(telemetry.counters.admittedWaves).toBe(1);
    expect(noticeTexts()).toHaveLength(noticesBefore);
    expect(deliverEnvelope).toHaveBeenCalledTimes(1);
  });

  it("runs one revision wave that sees the previous wave's reports", async () => {
    await runWaveToDigest();
    appendConductorMessage(
      assistant(
        "verdict-1",
        `Not quite.\n\n\`\`\`distill-verdict\n{"verdict":"revise"}\n\`\`\`\n\n${REVISION_PLAN}`,
      ),
    );
    await settle();

    expect(spawnConductorChildSession).toHaveBeenCalledTimes(2);
    const revisionPrompt = spawnConductorChildSession.mock.calls[1][0].prompt;
    // Q4: the revision's `"all"` step is handed the previous wave's reports,
    // marked as coming from the previous wave rather than from a sibling step.
    expect(revisionPrompt).toContain("did the thing child-1");
    expect(revisionPrompt).toContain('"wave": "previous"');

    const [revision] = getWaveEngineState().waves;
    expect(revision.phase).toBe("running");
    expect(revision.revisionCount).toBe(1);
    completeAllSteps("second pass");
    expect(isReleased("child-1")).toBe(true);
    expect(isReleased("child-2")).toBe(false);
    // The root request identity is inherited, which is what makes the cap
    // "per root request" rather than "per wave".
    expect(revision.rootRequestId).toBe("plan-1");
  });

  it.each([
    true,
    false,
  ])("remembers scratch evidence across two revisions and reload (cited: %s)", async (cited) => {
    await runWaveToDigest();
    if (cited)
      useConductorGraphStore.getState().attachReport({
        ...report("run-1", "verified"),
        artifacts: [
          {
            label: "trace",
            path: "C:\\Flock\\SCRATCH\\sessions\\first\\work\\trace.log",
          },
        ],
      });
    for (const id of ["first", "second"]) {
      appendConductorMessage(
        assistant(
          id,
          `\`\`\`distill-verdict\n{"verdict":"revise"}\n\`\`\`\n\n${REVISION_PLAN}`,
        ),
      );
      await settle();
      expect(getWaveEngineState().pendingScratchChecks).toBeUndefined();
      resetWaveEngineStateCache();
      completeAllSteps();
      await settle();
    }
    const acceptedWaveId = getWaveEngineState().waves[0].waveId;
    appendConductorMessage(
      assistant("last", '```distill-verdict\n{"verdict":"accept"}\n```'),
    );
    await settle();
    expect(getWaveEngineState().waves).toHaveLength(0);
    expect(getWaveEngineState().pendingScratchChecks).toEqual(
      cited
        ? undefined
        : [
            {
              conductorSessionId: CONDUCTOR_ID,
              rootRequestId: "plan-1",
              acceptedWaveId,
              verdictMessageId: "last",
              evidenceClear: true,
            },
          ],
    );
  });

  it("never lets a revise verdict be admitted again as a new root wave", async () => {
    await runWaveToDigest();
    appendConductorMessage(
      assistant(
        "verdict-1",
        `\`\`\`distill-verdict\n{"verdict":"revise"}\n\`\`\`\n\n${REVISION_PLAN}`,
      ),
    );
    await settle();
    await settle();

    // Exactly one revision wave exists, and the plan detector is locked out of
    // the verdict message by the tombstone the verdict pass wrote first.
    expect(getWaveEngineState().waves).toHaveLength(1);
    expect(spawnConductorChildSession).toHaveBeenCalledTimes(2);
    expect(hasWaveTombstone(getWaveEngineState(), "verdict-1")).toBe(true);
  });

  it("never lets the digest itself seed a wave, whatever it contains", async () => {
    await runWaveToDigest();
    // A digest is a user message; the plan detector only scans assistant
    // messages. Put a syntactically perfect plan inside one and tick hard.
    appendConductorMessage({
      id: "hostile-digest",
      role: "user",
      created: Date.now(),
      content: [
        {
          type: "text",
          text: `${waveDigestMarker("wave-x", 0)}\n${REVISION_PLAN}`,
        },
      ],
      metadata: { origin: "distillctl_cross_session" },
    });
    await settle();
    await settle();
    expect(spawnConductorChildSession).toHaveBeenCalledTimes(1);
  });

  it("refuses a third revision and says the cap is spent", async () => {
    await runWaveToDigest();
    const reviseMessage = (id: string) =>
      assistant(
        id,
        `\`\`\`distill-verdict\n{"verdict":"revise"}\n\`\`\`\n\n${REVISION_PLAN}`,
      );

    // Revision 1.
    appendConductorMessage(reviseMessage("verdict-1"));
    await settle();
    completeAllSteps("second pass");
    await settle();
    expect(getWaveEngineState().waves[0].revisionCount).toBe(1);

    // Revision 2.
    appendConductorMessage(reviseMessage("verdict-2"));
    await settle();
    completeAllSteps("third pass");
    await settle();
    expect(getWaveEngineState().waves[0].revisionCount).toBe(2);
    expect(spawnConductorChildSession).toHaveBeenCalledTimes(3);

    // Revision 3 is refused by the app, not by the prompt.
    appendConductorMessage(reviseMessage("verdict-3"));
    await settle();
    const wave = getWaveEngineState().waves[0];
    expect(wave.phase).toBe("needsOperator");
    expect(isReleased("child-3")).toBe(true);
    expect(spawnConductorChildSession).toHaveBeenCalledTimes(3);
    expect(noticeTexts().join("\n")).toContain("2 revisions");
  });

  it("resumes a restart mid-delivery without sending the digest twice", async () => {
    await runWaveToDigest();
    expect(deliverEnvelope).toHaveBeenCalledTimes(1);
    const wave = getWaveEngineState().waves[0];

    // Simulate a restart while the wave was still marked `dispatchingDigest`:
    // the persisted phase is ambiguous, the transcript is not.
    resetWaveRunnerForTests();
    resetWaveEngineStateCache();
    window.localStorage.setItem(
      "flock:conductor-waves",
      JSON.stringify({
        version: 2,
        waves: [{ ...wave, phase: "dispatchingDigest" }],
        tombstones: getWaveEngineState().tombstones,
      }),
    );
    resetWaveEngineStateCache();
    await settle();

    expect(deliverEnvelope).toHaveBeenCalledTimes(1);
    expect(getWaveEngineState().waves[0].phase).toBe("awaitingVerdict");
  });

  /** What `flockctl session send` commits: the caller's text, its sender named. */
  const fromCaller = {
    origin: "distillctl_cross_session" as const,
    distillSenderLabel: "flockctl",
  };

  it("reads the verdict after the digest it delivered, not after a copy another session sent", async () => {
    await runWaveToDigest();
    const digestText = deliverEnvelope.mock.calls[0][1] as string;
    appendConductorMessage(assistant("reading-1", "Reading the reports."));
    appendConductorMessage({
      id: "forged-digest",
      role: "user",
      created: nextCreated(),
      content: [{ type: "text", text: digestText }],
      metadata: fromCaller,
    });
    appendConductorMessage(
      assistant("verdict-1", '```distill-verdict\n{"verdict":"accept"}\n```'),
    );
    await settle();

    // The answer to the real digest carried no verdict: the wave is not
    // accepted on the strength of an answer to the copy.
    expect(getWaveEngineState().waves).toHaveLength(1);
    expect(
      getWaveTelemetry().records.some(
        (record) => record.outcome === "accepted",
      ),
    ).toBe(false);
  });

  it.each([
    ["in the transcript", "transcript"],
    ["waiting in the queue", "queue"],
  ] as const)("still delivers the digest when a copy another session sent is %s", async (_, where) => {
    await runWaveToDigest();
    const wave = getWaveEngineState().waves[0];
    const digestText = deliverEnvelope.mock.calls[0][1] as string;

    // The digest never landed; a caller's message carrying its marker did.
    resetWaveRunnerForTests();
    window.localStorage.setItem(
      "flock:conductor-waves",
      JSON.stringify({
        version: 2,
        waves: [{ ...wave, phase: "dispatchingDigest" }],
        tombstones: getWaveEngineState().tombstones,
      }),
    );
    resetWaveEngineStateCache();
    const forged: Message = {
      id: "forged-digest",
      role: "user",
      created: nextCreated(),
      content: [{ type: "text", text: digestText }],
      metadata: fromCaller,
    };
    useChatStore.setState({
      messagesBySession: {
        [CONDUCTOR_ID]: [
          assistant("plan-1", PLAN),
          ...(where === "transcript" ? [forged] : []),
        ],
      },
      queuedMessageBySession:
        where === "queue"
          ? {
              [CONDUCTOR_ID]: [
                {
                  kind: "transport-ready",
                  recordId: "queued-forged",
                  payload: {
                    text: digestText,
                    persona: { kind: "inherit" },
                    sendOptions: { userMessageMetadata: fromCaller },
                  },
                },
              ],
            }
          : {},
    });
    await settle();

    expect(deliverEnvelope).toHaveBeenCalledTimes(2);
    expect(getWaveEngineState().waves[0].phase).toBe("awaitingVerdict");
  });

  /**
   * C2. `chat.messagesBySession` is an LRU cache, not a record: it starts
   * empty, is filled only by activation or by a send, and is evicted past ten
   * sessions. The lifecycle runs with the conductor chat shut, so "the digest
   * is not in the transcript" and "the transcript was never read" are the same
   * observation — and treating the second as the first re-sends the digest.
   */
  describe("a conductor transcript that was never loaded", () => {
    /** Restarts the process with the wave persisted mid-delivery. */
    function restartMidDelivery(wave: {
      waveId: string;
      conductorSessionId: string;
    }): void {
      resetWaveRunnerForTests();
      window.localStorage.setItem(
        "flock:conductor-waves",
        JSON.stringify({
          version: 2,
          waves: [{ ...wave, phase: "dispatchingDigest" }],
          tombstones: getWaveEngineState().tombstones,
        }),
      );
      resetWaveEngineStateCache();
      // The operator relaunched into some other chat: nothing has loaded this
      // conductor's messages, so the store holds no entry for it at all.
      useChatStore.setState({ messagesBySession: {} });
    }

    it("never re-delivers a digest on the strength of an unread transcript", async () => {
      await runWaveToDigest();
      const wave = getWaveEngineState().waves[0];
      const digestText = deliverEnvelope.mock.calls[0][1];
      restartMidDelivery(wave);

      await settle();

      // The digest did land before the restart; a second copy would be two
      // model turns, and `findDigestMessageIndex` takes the *last* match, so
      // the answer to the first copy would simply be discarded.
      expect(deliverEnvelope).toHaveBeenCalledTimes(1);
      expect(getWaveEngineState().waves[0].phase).toBe("dispatchingDigest");
      // It asked for the transcript rather than guessing.
      expect(loadSessionMessages).toHaveBeenCalledWith(CONDUCTOR_ID);

      // Once the transcript actually arrives and the digest is in it, the wave
      // moves on — still on one delivery.
      useChatStore.setState({
        messagesBySession: {
          [CONDUCTOR_ID]: [
            assistant("plan-1", PLAN),
            {
              id: "digest-1",
              role: "user",
              created: 2,
              content: [{ type: "text", text: digestText }],
            },
          ],
        },
      });
      await settle();
      expect(deliverEnvelope).toHaveBeenCalledTimes(1);
      expect(getWaveEngineState().waves[0].phase).toBe("awaitingVerdict");
    });
  });

  it("does not re-park a wave the operator stopped inside the delivery window", async () => {
    // The stop now reaches `dispatchingDigest`. A send that then fails used to
    // append a second closure notice — with a retry button that would
    // re-digest a wave whose children are already dead — and `recordWaveClose`
    // upserted over the `operator-stopped` reason, so the telemetry record
    // forgot the stop.
    let failDelivery!: () => void;
    deliverEnvelope.mockImplementation(
      () =>
        new Promise((resolve) => {
          failDelivery = () =>
            resolve({ status: "failed" as const, detail: "bridge gone" });
        }),
    );
    await settle();
    completeAllSteps();
    await settle();
    const waveId = getWaveEngineState().waves[0].waveId;
    expect(getWaveEngineState().waves[0].phase).toBe("dispatchingDigest");

    await stopWaveByOperator(CONDUCTOR_ID, waveId);
    await settle();
    const noticesAfterStop = noticeTexts().length;
    expect(getWaveEngineState().waves[0].phase).toBe("needsOperator");

    failDelivery();
    await settle();

    expect(noticeTexts()).toHaveLength(noticesAfterStop);
    expect(noticeActions()).not.toContainEqual({
      type: "retryWaveDigest",
      sessionId: CONDUCTOR_ID,
      waveId,
    });
    // The record still says the operator stopped it.
    const record = getWaveTelemetry().records.find(
      (candidate) => candidate.waveId === waveId,
    );
    expect(record?.closureReason).toBe("operator-stopped");
  });

  describe("a verdict that is never coming", () => {
    /** Pins the clock so the silence samples can be stepped by hand. */
    function pinClock(): {
      advance: (ms: number) => void;
      restore: () => void;
    } {
      let now = 10_000;
      const spy = vi.spyOn(Date, "now").mockImplementation(() => now);
      return {
        advance: (ms: number) => {
          now += ms;
        },
        restore: () => spy.mockRestore(),
      };
    }

    it("parks the wave when the digest reached neither the transcript nor the queue", async () => {
      // The digest was queued because the conductor was busy and the queue was
      // then cleared (or the session went away). Nothing will ever answer it,
      // and the wave used to stay live for the rest of the session — refusing
      // every later plan the conductor made as concurrent.
      deliverEnvelope.mockImplementation(async () => ({
        status: "queued" as const,
      }));
      const clock = pinClock();
      try {
        await runWaveToDigest();
        expect(getWaveEngineState().waves[0].phase).toBe("awaitingVerdict");

        // One sample decides nothing: the healthy path looks exactly like this
        // for the moment between the queue draining and the message landing.
        await settle();
        expect(getWaveEngineState().waves[0].phase).toBe("awaitingVerdict");

        clock.advance(WAVE_VERDICT_SILENCE_SAMPLE_MS + 1);
        await settle();
        const [wave] = getWaveEngineState().waves;
        expect(wave.phase).toBe("needsOperator");
        // No revision spent, and the operator can re-ask — WAVES: an
        // undecided wave MUST offer the ability to ask again.
        expect(wave.revisionCount).toBe(0);
        expect(noticeTexts().join("\n")).toContain(
          i18n.t("chat:conductor.wave.verdict.reason.digestLost"),
        );
        expect(noticeActions()).toContainEqual({
          type: "retryWaveDigest",
          sessionId: CONDUCTOR_ID,
          waveId: wave.waveId,
        });
      } finally {
        clock.restore();
      }
    });

    it("waits while the digest is still in the conductor's queue", async () => {
      const digests: string[] = [];
      deliverEnvelope.mockImplementation(
        async (_sessionId: string, text: string) => {
          digests.push(text);
          useChatStore.setState({
            queuedMessageBySession: {
              [CONDUCTOR_ID]: [
                {
                  id: "queued-1",
                  kind: "transport-ready",
                  payload: { text },
                } as never,
              ],
            },
          });
          return { status: "queued" as const };
        },
      );
      const clock = pinClock();
      try {
        await runWaveToDigest();
        clock.advance(WAVE_VERDICT_SILENCE_SAMPLE_MS * 5);
        await settle();
        // Still on its way: the queue drains when the conductor frees.
        expect(getWaveEngineState().waves[0].phase).toBe("awaitingVerdict");
        expect(digests).toHaveLength(1);
      } finally {
        clock.restore();
      }
    });

    /** Queues every digest the way a failed send leaves it: first, parked. */
    function parkEveryDigest(): void {
      deliverEnvelope.mockImplementation(
        async (sessionId: string, text: string) => {
          useChatStore.getState().enqueueTransportReadyMessage(
            sessionId,
            admitSystemInheritedQueuedMessage({
              text,
              sendOptions: {
                userMessageMetadata: { origin: "distillctl_cross_session" },
              },
            }),
          );
          const record = queuedForConductor().at(-1);
          if (!record) throw new Error("The digest was not queued");
          parkWithdrawnQueuedMessage(
            sessionId,
            record,
            new Error("The agent stopped"),
          );
          return { status: "queued" as const };
        },
      );
    }

    function queuedForConductor() {
      return useChatStore.getState().queuedMessageBySession[CONDUCTOR_ID] ?? [];
    }

    it("waits while a digest whose send failed is parked in the queue, until the operator removes it", async () => {
      parkEveryDigest();
      const clock = pinClock();
      try {
        await runWaveToDigest();
        expect(queuedForConductor()).toMatchObject([{ kind: "deferred" }]);
        clock.advance(WAVE_VERDICT_SILENCE_SAMPLE_MS * 5);
        await settle();
        clock.advance(WAVE_VERDICT_SILENCE_SAMPLE_MS * 5);
        await settle();
        // The operator can still send it, and its answer must then count.
        expect(getWaveEngineState().waves[0].phase).toBe("awaitingVerdict");
        expect(noticeActions()).toEqual([]);

        useChatStore.getState().dismissQueuedMessage(CONDUCTOR_ID);
        await settle();
        clock.advance(WAVE_VERDICT_SILENCE_SAMPLE_MS + 1);
        await settle();
        expect(getWaveEngineState().waves[0]).toMatchObject({
          phase: "needsOperator",
          closure: { reason: "digest-lost" },
        });
        expect(deliverEnvelope).toHaveBeenCalledTimes(1);
      } finally {
        clock.restore();
      }
    });

    it("counts the answer to a parked digest the operator sends later", async () => {
      parkEveryDigest();
      const clock = pinClock();
      try {
        await runWaveToDigest();
        clock.advance(WAVE_VERDICT_SILENCE_SAMPLE_MS * 5);
        await settle();
        clock.advance(WAVE_VERDICT_SILENCE_SAMPLE_MS * 5);
        await settle();

        const [record] = queuedForConductor();
        const chat = useChatStore.getState();
        expect(chat.releaseDeferredMessage(CONDUCTOR_ID, record.recordId)).toBe(
          true,
        );
        chat.dismissQueuedMessage(CONDUCTOR_ID, record.recordId);
        appendConductorMessage({
          id: "digest-sent",
          role: "user",
          created: nextCreated(),
          content: [{ type: "text", text: record.payload.text }],
          metadata: { origin: "distillctl_cross_session" },
        });
        appendConductorMessage(
          assistant(
            "verdict-1",
            '```distill-verdict\n{"verdict":"accept"}\n```',
          ),
        );
        await settle();
        expect(getWaveTelemetry().records).toMatchObject([
          { outcome: "accepted" },
        ]);
        expect(deliverEnvelope).toHaveBeenCalledTimes(1);
      } finally {
        clock.restore();
      }
    });

    it("does not send a second digest after a restart while the failed one is parked", async () => {
      parkEveryDigest();
      await runWaveToDigest();
      const wave = getWaveEngineState().waves[0];
      const { tombstones } = getWaveEngineState();
      resetWaveRunnerForTests();
      window.localStorage.setItem(
        "flock:conductor-waves",
        JSON.stringify({
          version: 2,
          waves: [{ ...wave, phase: "dispatchingDigest" }],
          tombstones,
        }),
      );
      resetWaveEngineStateCache();
      await settle();
      expect(deliverEnvelope).toHaveBeenCalledTimes(1);
      expect(queuedForConductor()).toHaveLength(1);
    });

    it("replaces the parked digest when the operator asks again, and keeps the rest of the queue", async () => {
      parkEveryDigest();
      await runWaveToDigest();
      const wave = getWaveEngineState().waves[0];
      useChatStore
        .getState()
        .enqueueTransportReadyMessage(
          CONDUCTOR_ID,
          admitSystemInheritedQueuedMessage({ text: "And the docs?" }),
        );
      // A wave an earlier version closed as lost while its digest was parked.
      updateWaveEngineState((state) =>
        withWave(state, {
          ...wave,
          phase: "needsOperator",
          closure: { reason: "digest-lost" },
        }),
      );

      retryWaveDigest(CONDUCTOR_ID, wave.waveId);
      await settle();

      const texts = queuedForConductor().map((record) => record.payload.text);
      expect(texts).toHaveLength(2);
      expect(texts[0]).toBe("And the docs?");
      expect(texts[1]).toContain(waveDigestMarker(wave.waveId, 1));
      expect(deliverEnvelope).toHaveBeenCalledTimes(2);
    });

    it("parks the wave when the conductor's turn on the digest ended without an answer", async () => {
      const clock = pinClock();
      try {
        await runWaveToDigest();
        const [delivered] = getWaveEngineState().waves;
        expect(delivered.phase).toBe("awaitingVerdict");

        // While the conductor is working, silence is just work in progress.
        useChatStore.getState().setChatState(CONDUCTOR_ID, "thinking");
        clock.advance(WAVE_VERDICT_SILENCE_SAMPLE_MS * 4);
        await settle();
        expect(getWaveEngineState().waves[0].phase).toBe("awaitingVerdict");

        // Its turn then ends in an error notice with no answer in it.
        useChatStore.getState().setChatState(CONDUCTOR_ID, "error");
        await settle();
        expect(getWaveEngineState().waves[0].phase).toBe("awaitingVerdict");
        clock.advance(WAVE_VERDICT_SILENCE_SAMPLE_MS + 1);
        await settle();

        const [wave] = getWaveEngineState().waves;
        expect(wave.phase).toBe("needsOperator");
        expect(noticeTexts().join("\n")).toContain(
          i18n.t("chat:conductor.wave.verdict.reason.verdictUnanswered"),
        );
        expect(noticeActions()).toContainEqual({
          type: "retryWaveDigest",
          sessionId: CONDUCTOR_ID,
          waveId: wave.waveId,
        });
        // The digest was not sent again behind the operator's back.
        expect(deliverEnvelope).toHaveBeenCalledTimes(1);
      } finally {
        clock.restore();
      }
    });
  });

  it("says in the digest how many revisions the request has left", async () => {
    await runWaveToDigest();
    const digest = conductorMessages().find(
      (message) => message.role === "user",
    );
    expect(digest).toBeDefined();
    const text = digest?.content.find((block) => block.type === "text");
    expect(text && "text" in text ? text.text : "").toContain(
      "has 2 of 2 revisions left",
    );
  });

  it("sends a refused accept back to the conductor once, and a second one to the operator", async () => {
    const CHECKED_PLAN = `\`\`\`distill-wave\n{"steps":[{"role":"integrator","subtask":"Build the feature","access":[]},{"role":"acceptor","subtask":"Verify the build","access":"all"}]}\n\`\`\``;
    useChatStore.setState({
      messagesBySession: {
        [CONDUCTOR_ID]: [assistant("plan-1", CHECKED_PLAN)],
      },
    });
    await settle();
    completeAllSteps();
    await settle();
    expect(spawnConductorChildSession).toHaveBeenCalledTimes(2);
    // The verifier fails: nothing checked the build.
    const graph = useConductorGraphStore.getState();
    graph.attachReport({
      ...report("run-2", "Could not run"),
      status: "failed",
    });
    graph.patchNode("child-2", { status: "completed" });
    await settle();
    expect(deliverEnvelope).toHaveBeenCalledTimes(1);
    const [wave] = getWaveEngineState().waves;

    appendConductorMessage(
      assistant("verdict-1", '```distill-verdict\n{"verdict":"accept"}\n```'),
    );
    await settle();

    // Not parked: the digest goes back with the reason, under a new marker.
    const [reasked] = getWaveEngineState().waves;
    expect(reasked.phase).toBe("awaitingVerdict");
    expect(reasked.digestAttempt).toBe(1);
    expect(getWaveEngineState().pendingScratchChecks).toBeUndefined();
    expect(deliverEnvelope).toHaveBeenCalledTimes(2);
    const resent = deliverEnvelope.mock.calls[1][1] as string;
    expect(resent).toContain(waveDigestMarker(wave.waveId, 1));
    expect(resent).toContain("was not honoured");
    expect(resent).toContain("did not complete");
    expect(noticeTexts().at(-1)).toContain(
      i18n.t("chat:conductor.wave.verdict.acceptReaskedTitle"),
    );
    expect(getWaveTelemetry().records).toHaveLength(0);

    // The same accept again is the operator's to look at.
    appendConductorMessage(
      assistant("verdict-2", '```distill-verdict\n{"verdict":"accept"}\n```'),
    );
    await settle();
    const [parked] = getWaveEngineState().waves;
    expect(parked.phase).toBe("needsOperator");
    expect(parked.closure?.reason).toBe("accepted-without-evidence");
    expect(getWaveEngineState().pendingScratchChecks).toBeUndefined();
    expect(deliverEnvelope).toHaveBeenCalledTimes(2);
    expect(getWaveTelemetry().records[0]).toMatchObject({
      outcome: "needs-operator",
      closureReason: "accepted-without-evidence",
    });
  });

  it("closes the wave a verdict names when two digests are waiting", async () => {
    const SECOND_PLAN = `\`\`\`distill-wave\n{"steps":[{"role":"scout","subtask":"Map the assets","access":[]}]}\n\`\`\``;
    appendConductorMessage(assistant("plan-2", SECOND_PLAN));
    await settle();
    expect(spawnConductorChildSession).toHaveBeenCalledTimes(2);
    const waves = getWaveEngineState().waves;
    expect(waves).toHaveLength(2);
    completeAllSteps();
    await settle();
    const [first, second] = getWaveEngineState().waves;
    expect(first.phase).toBe("awaitingVerdict");
    expect(second.phase).toBe("awaitingVerdict");
    const digests = conductorMessages().filter(
      (message) => message.role === "user",
    );
    expect(digests).toHaveLength(2);

    // The conductor answers the SECOND wave's digest first, naming it by the
    // short id the digest spelled. Positionally that message follows the
    // first wave's digest too — and it must not close the first wave.
    const shortSecond = second.waveId.split("-")[0];
    appendConductorMessage(
      assistant(
        "verdict-2",
        `Done with the assets.\n\n\`\`\`distill-verdict\n{"verdict":"accept","wave":"${shortSecond}"}\n\`\`\``,
      ),
    );
    await settle();
    expect(
      getWaveEngineState().waves.map((wave) => [wave.waveId, wave.phase]),
    ).toEqual([[first.waveId, "awaitingVerdict"]]);

    // An unnamed verdict then closes the one still waiting.
    appendConductorMessage(
      assistant(
        "verdict-1",
        `Callers found.\n\n\`\`\`distill-verdict\n{"verdict":"accept"}\n\`\`\``,
      ),
    );
    await settle();
    expect(getWaveEngineState().waves).toHaveLength(0);
  });

  describe("the goal loop", () => {
    const ROADMAP = `\`\`\`distill-roadmap\n{"goal":"Make the game playable","status":"in-progress","stages":[{"title":"Callers","status":"active"},{"title":"Assets","status":"pending"}]}\n\`\`\``;
    const NEXT_PLAN = `\`\`\`distill-wave\n{"steps":[{"role":"scout","subtask":"Map the assets","access":[]}]}\n\`\`\``;

    function goalTurns(): string[] {
      return conductorMessages()
        .filter((message) => message.role === "user")
        .map((message) => {
          const block = message.content.find((part) => part.type === "text");
          return block && "text" in block ? block.text : "";
        })
        .filter((text) => text.startsWith("[flock-goal:"));
    }

    it("asks the conductor to continue after an accepted wave while the roadmap is in progress, and admits the next plan", async () => {
      useChatStore.setState({
        messagesBySession: {
          [CONDUCTOR_ID]: [assistant("plan-1", `${PLAN}\n\n${ROADMAP}`)],
        },
      });
      await runWaveToDigest();
      expect(getWaveEngineState().roadmaps[CONDUCTOR_ID]).toMatchObject({
        goal: "Make the game playable",
        status: "in-progress",
        continueTurns: 0,
      });
      expect(noticeTexts().join("\n")).toContain("0 of 2 stages");

      appendConductorMessage(
        assistant(
          "verdict-1",
          `Callers found.\n\n\`\`\`distill-verdict\n{"verdict":"accept"}\n\`\`\``,
        ),
      );
      await settle();
      // The wave is closed and the app, not the operator, asks for the next
      // stage: once, with the goal and the roadmap in the message.
      expect(getWaveEngineState().waves).toHaveLength(0);
      expect(goalTurns()).toHaveLength(1);
      expect(goalTurns()[0]).toContain("GOAL CONTINUATION");
      expect(goalTurns()[0]).toContain("Make the game playable");
      expect(getWaveEngineState().roadmaps[CONDUCTOR_ID]).toMatchObject({
        continueTurns: 1,
        continueTurn: { attempt: 1, phase: "awaiting" },
      });
      for (let index = 0; index < 3; index += 1) await settle();
      expect(goalTurns()).toHaveLength(1);

      // The conductor answers with the next wave: the loop goes on and the
      // new wave is a fresh root request.
      appendConductorMessage(assistant("plan-2", `Next.\n\n${NEXT_PLAN}`));
      await settle();
      expect(spawnConductorChildSession).toHaveBeenCalledTimes(2);
      expect(getWaveEngineState().waves).toHaveLength(1);
      expect(getWaveEngineState().waves[0]).toMatchObject({
        planMessageId: "plan-2",
        revisionCount: 0,
      });
      expect(
        getWaveEngineState().roadmaps[CONDUCTOR_ID].continueTurn,
      ).toBeUndefined();
    });

    it("stops the loop when the conductor declares the goal reached, and pauses it on an answer with no plan", async () => {
      useChatStore.setState({
        messagesBySession: {
          [CONDUCTOR_ID]: [assistant("plan-1", `${PLAN}\n\n${ROADMAP}`)],
        },
      });
      await runWaveToDigest();
      appendConductorMessage(
        assistant(
          "verdict-1",
          `\`\`\`distill-verdict\n{"verdict":"accept"}\n\`\`\``,
        ),
      );
      await settle();
      expect(goalTurns()).toHaveLength(1);

      // Reached: the roadmap closes the goal, nothing more is asked.
      appendConductorMessage(
        assistant(
          "done",
          `All stages done.\n\n\`\`\`distill-roadmap\n{"goal":"Make the game playable","status":"reached","stages":[{"title":"Callers","status":"done"},{"title":"Assets","status":"done"}]}\n\`\`\``,
        ),
      );
      await settle();
      expect(getWaveEngineState().roadmaps[CONDUCTOR_ID]).toMatchObject({
        status: "reached",
      });
      expect(
        getWaveEngineState().roadmaps[CONDUCTOR_ID].continueTurn,
      ).toBeUndefined();
      expect(noticeTexts().join("\n")).toContain(
        i18n.t("chat:conductor.wave.goal.reached"),
      );
      expect(goalTurns()).toHaveLength(1);
    });

    it("pauses the loop when the conductor answers the continue turn without a plan", async () => {
      useChatStore.setState({
        messagesBySession: {
          [CONDUCTOR_ID]: [assistant("plan-1", `${PLAN}\n\n${ROADMAP}`)],
        },
      });
      await runWaveToDigest();
      appendConductorMessage(
        assistant(
          "verdict-1",
          `\`\`\`distill-verdict\n{"verdict":"accept"}\n\`\`\``,
        ),
      );
      await settle();
      appendConductorMessage(
        assistant("shrug", "I am not sure what comes next."),
      );
      await settle();
      expect(getWaveEngineState().roadmaps[CONDUCTOR_ID]).toMatchObject({
        status: "paused",
      });
      expect(noticeTexts().join("\n")).toContain(
        i18n.t("chat:conductor.wave.goal.paused"),
      );
    });

    const ACCEPT = `\`\`\`distill-verdict\n{"verdict":"accept"}\n\`\`\``;

    /** The continue turn is parked: the conductor is still closing its verdict turn. */
    function parkContinueTurns(): void {
      deliverEnvelope.mockImplementation(
        async (_sessionId: string, text: string) => {
          useChatStore.setState({
            queuedMessageBySession: {
              [CONDUCTOR_ID]: [
                {
                  id: "queued-goal",
                  kind: "transport-ready",
                  payload: { text },
                } as never,
              ],
            },
          });
          return { status: "queued" as const };
        },
      );
    }

    /** The queue drains: its message becomes a user message of the chat. */
    function drainConductorQueue(): void {
      const queued =
        useChatStore.getState().queuedMessageBySession[CONDUCTOR_ID] ?? [];
      useChatStore.setState({ queuedMessageBySession: {} });
      for (const record of queued) {
        appendConductorMessage({
          id: `envelope-${crypto.randomUUID()}`,
          role: "user",
          created: Date.now(),
          content: [{ type: "text", text: record.payload.text }],
          metadata: { origin: "distillctl_cross_session" },
        });
      }
    }

    function pausedNotices(): string[] {
      return noticeTexts().filter(
        (text) => text === i18n.t("chat:conductor.wave.goal.paused"),
      );
    }

    it("waits for a continue turn parked in the conductor's queue, then admits the plan that answers it", async () => {
      useChatStore.setState({
        messagesBySession: {
          [CONDUCTOR_ID]: [assistant("plan-1", `${PLAN}\n\n${ROADMAP}`)],
        },
      });
      await runWaveToDigest();
      parkContinueTurns();
      appendConductorMessage(assistant("verdict-1", ACCEPT));
      await settle();
      // Asked once and still on its way: nothing has been answered yet.
      expect(getWaveEngineState().roadmaps[CONDUCTOR_ID]).toMatchObject({
        status: "in-progress",
        continueTurn: { attempt: 1 },
      });
      expect(pausedNotices()).toEqual([]);

      drainConductorQueue();
      await settle();
      expect(goalTurns()).toHaveLength(1);
      expect(pausedNotices()).toEqual([]);
      appendConductorMessage(assistant("plan-2", `Next.\n\n${NEXT_PLAN}`));
      await settle();
      expect(spawnConductorChildSession).toHaveBeenCalledTimes(2);
      expect(getWaveEngineState().roadmaps[CONDUCTOR_ID]).toMatchObject({
        status: "in-progress",
      });
    });

    it("does not take an earlier goal's answer for the first continue turn of a new goal", async () => {
      // Turn numbers start over with a new goal, so the chat already holds a
      // "#1" from the goal before, with the answer it got then.
      useChatStore.setState({
        messagesBySession: {
          [CONDUCTOR_ID]: [
            {
              id: "old-goal-turn",
              role: "user",
              created: nextCreated(),
              content: [
                {
                  type: "text",
                  text: `${goalTurnMarker(CONDUCTOR_ID, 1)}\nGOAL CONTINUATION`,
                },
              ],
              metadata: { origin: "distillctl_cross_session" },
            },
            assistant("old-goal-answer", "Nothing more to plan for that goal."),
            assistant("plan-1", `${PLAN}\n\n${ROADMAP}`),
          ],
        },
      });
      await runWaveToDigest();
      parkContinueTurns();
      appendConductorMessage(assistant("verdict-1", ACCEPT));
      await settle();
      expect(getWaveEngineState().roadmaps[CONDUCTOR_ID]).toMatchObject({
        status: "in-progress",
        continueTurn: { attempt: 1 },
      });
      expect(pausedNotices()).toEqual([]);

      drainConductorQueue();
      appendConductorMessage(assistant("plan-2", `Next.\n\n${NEXT_PLAN}`));
      await settle();
      expect(spawnConductorChildSession).toHaveBeenCalledTimes(2);
    });

    it("reads the whole answer when a steered notice splits it, and pauses only once the conductor is done", async () => {
      useChatStore.setState({
        messagesBySession: {
          [CONDUCTOR_ID]: [assistant("plan-1", `${PLAN}\n\n${ROADMAP}`)],
        },
      });
      await runWaveToDigest();
      appendConductorMessage(assistant("verdict-1", ACCEPT));
      await settle();
      expect(goalTurns()).toHaveLength(1);

      // A notice is steered into the turn: what the conductor had written so
      // far settles as a message of its own, and the turn goes on after it.
      useChatStore.getState().setChatState(CONDUCTOR_ID, "streaming");
      appendConductorMessage(
        assistant("before-steer", "Looking at stage two."),
      );
      appendConductorMessage({
        id: "notice-1",
        role: "user",
        created: Date.now(),
        content: [
          { type: "text", text: "[flock-notice]\nA step was stopped." },
        ],
        metadata: { origin: "distillctl_cross_session", delivery: "steer" },
      });
      await settle();
      expect(getWaveEngineState().roadmaps[CONDUCTOR_ID]).toMatchObject({
        status: "in-progress",
        continueTurn: { attempt: 1 },
      });
      expect(pausedNotices()).toEqual([]);

      // The host names the rest of the reply after the steered message.
      appendConductorMessage(
        assistant("notice-1:steered", `Next.\n\n${NEXT_PLAN}`),
      );
      useChatStore.getState().setChatState(CONDUCTOR_ID, "idle");
      await settle();
      expect(spawnConductorChildSession).toHaveBeenCalledTimes(2);
      expect(pausedNotices()).toEqual([]);
      expect(
        getWaveEngineState().roadmaps[CONDUCTOR_ID].continueTurn,
      ).toBeUndefined();
    });

    it("pauses the loop when a continue turn is in neither the chat nor its queue for good", async () => {
      useChatStore.setState({
        messagesBySession: {
          [CONDUCTOR_ID]: [assistant("plan-1", `${PLAN}\n\n${ROADMAP}`)],
        },
      });
      await runWaveToDigest();
      parkContinueTurns();
      // Pinned, so the silence samples can be stepped by hand.
      let now = Date.now();
      const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
      try {
        appendConductorMessage(assistant("verdict-1", ACCEPT));
        await settle();
        // The operator clears the queue: the turn will never be answered.
        useChatStore.setState({ queuedMessageBySession: {} });
        await settle();
        // For a moment that is also what a draining queue looks like.
        expect(pausedNotices()).toEqual([]);
        now += WAVE_VERDICT_SILENCE_SAMPLE_MS + 1;
        await settle();
        expect(getWaveEngineState().roadmaps[CONDUCTOR_ID]).toMatchObject({
          status: "paused",
        });
        expect(pausedNotices()).toHaveLength(1);
      } finally {
        clock.mockRestore();
      }
    });
  });

  it("drops a parked wave when the conductor starts a new root request", async () => {
    await runWaveToDigest();
    appendConductorMessage(assistant("verdict-1", "no fence"));
    await settle();
    expect(getWaveEngineState().waves[0].phase).toBe("needsOperator");

    appendConductorMessage(assistant("plan-2", PLAN));
    await settle();
    const waves = getWaveEngineState().waves;
    expect(waves).toHaveLength(1);
    expect(waves[0].planMessageId).toBe("plan-2");
    expect(waves[0].revisionCount).toBe(0);
  });
});
