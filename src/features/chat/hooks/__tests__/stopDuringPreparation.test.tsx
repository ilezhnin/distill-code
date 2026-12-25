/**
 * Stop while the app still prepares a queued message. The composer, the queue
 * and the send are the app's own; the host is a double, and time is fake.
 */
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetForegroundQueueOwnershipForTesting } from "@/features/chat/lib/foregroundQueueOwnership";
import {
  clearAccountQuotaWait,
  resetRateLimitPacingForTesting,
} from "@/features/chat/lib/accountQuotaWait";
import { clearAdoptedSessionRuns } from "@/features/chat/lib/sessionPromptOwnership";
import { resetSessionTargetCoordinatorsForTests } from "@/features/chat/lib/sessionTargetCoordinator";
import {
  type ChatSession,
  useChatSessionStore,
} from "@/features/chat/stores/chatSessionStore";
import { useChatStore } from "@/features/chat/stores/chatStore";
import { useQueuedAttemptStore } from "@/features/chat/stores/queuedAttemptStore";
import { ChatInput } from "@/features/chat/ui/ChatInput";
import { registerPreparedSession } from "@/shared/api/acpSessionRegistry";
import { getTextContent } from "@/shared/types/messages";
import { useChat } from "../useChat";
import { useMessageQueue } from "../useMessageQueue";

const AGENT = "fixture-acp";
/** The steps between the queue and the write, in their order. */
type Stage = "choice" | "target" | "account" | "executor" | "host";

const app = vi.hoisted(() => {
  interface Turn {
    end: (stopReason: string) => void;
  }
  const state = {
    /** The step that waits, and how it ends; every other step is instant. */
    gate: null as null | {
      stage: string;
      reached: boolean;
      wait: Promise<void>;
      open: () => void;
      fail: (error: unknown) => void;
    },
    /** Whether an agent is chosen for each message before anything else. */
    choosesAgents: false,
    /** The choice being made, one at a time, and the messages that had one. */
    choice: null as Promise<void> | null,
    chosen: new Set<string>(),
    /** The messages an agent was asked for, in order. */
    choicesAsked: [] as string[],
    accountCalls: 0,
    /** Thrown once in place of the next host answer about the account. */
    refusal: null as unknown,
    prompts: [] as string[],
    cancels: 0,
    /** After how long a stopped turn ends; null: only `turn.end` ends it. */
    cancelAnswerMs: 200 as number | null,
    turn: null as Turn | null,
    automationPauses: 0,
  };
  const step = async (stage: string) => {
    const { gate } = state;
    if (gate?.stage !== stage || gate.reached) return;
    gate.reached = true;
    await gate.wait;
  };
  const client = {
    host: {
      // Asked twice for a message: before its agent is confirmed, and again
      // right before the write.
      sessionPrepareAccount: async () => {
        state.accountCalls += 1;
        await step(state.accountCalls % 2 === 1 ? "account" : "host");
        if (state.refusal) {
          const refusal = state.refusal;
          state.refusal = null;
          throw refusal;
        }
        return { accountId: null };
      },
    },
    prompt: ({
      prompt,
    }: {
      prompt: { text?: string; annotations?: { audience?: string[] } }[];
    }) =>
      new Promise((resolve) => {
        if (state.turn) throw new Error("sent into a running turn");
        state.prompts.push(
          prompt
            .filter((block) => !block.annotations?.audience)
            .map((block) => block.text ?? "")
            .join(""),
        );
        const turn: Turn = {
          end: (stopReason) => {
            if (state.turn === turn) state.turn = null;
            resolve({ stopReason });
          },
        };
        state.turn = turn;
      }),
    cancel: async () => {
      state.cancels += 1;
      const { turn, cancelAnswerMs } = state;
      if (turn && cancelAnswerMs !== null)
        setTimeout(() => turn.end("cancelled"), cancelAnswerMs);
    },
  };
  return { state, step, client };
});

vi.mock("@/shared/api/acpConnection", async (load) => ({
  ...(await load<typeof import("@/shared/api/acpConnection")>()),
  getClient: async () => app.client,
}));

vi.mock("@/features/chat/lib/chatExecutorDispatch", async () => {
  const { getSessionDispatchTarget } = await import(
    "@/features/chat/lib/sessionTargetCoordinator"
  );
  const { state, step } = app;
  // Like the app's own: a choice waits for the one before it, and cannot be
  // made while another send holds the chat.
  const choose = async (
    sessionId: string,
    record: { recordId: string },
  ): Promise<void> => {
    if (state.choice) {
      await state.choice.catch(() => {});
      return choose(sessionId, record);
    }
    if (state.chosen.has(record.recordId)) return;
    if (getSessionDispatchTarget(sessionId)) throw new Error("chat is held");
    state.choice = step("choice").then(() => {
      state.chosen.add(record.recordId);
    });
    try {
      await state.choice;
    } finally {
      state.choice = null;
    }
  };
  return {
    needsInitialChatExecutor: (_: string, record: { recordId: string }) =>
      state.choosesAgents && !state.chosen.has(record.recordId),
    prepareQueuedInitialChatExecutor: (
      sessionId: string,
      record: { recordId: string; payload: { text: string } },
    ) => {
      state.choicesAsked.push(record.payload.text);
      return choose(sessionId, record);
    },
    prepareChatExecutorDispatch: () => step("executor"),
  };
});

vi.mock("@/features/chat-automation/pauseStoppedAutomationTurn", () => ({
  pauseStoppedAutomationTurn: () => {
    app.state.automationPauses += 1;
  },
}));

vi.mock("@/features/providers/hooks/useAccountModels", () => ({
  useAccountModels: () => ({ loading: false, error: null, models: null }),
}));
vi.mock("@/features/providers/hooks/useAgentProviderStatus", () => ({
  useAgentProviderStatus: () => ({
    readyAgentIds: new Set(["fixture-acp"]),
    agentReadiness: new Map([["fixture-acp", "ready"]]),
    refresh: vi.fn(),
  }),
}));

// A chat of its own for every case: a host call left unanswered holds back
// every later call of its chat.
let chatId = "";
let chatCount = 0;

function seedChat(patch: Partial<ChatSession> = {}) {
  useChatSessionStore.setState({
    sessions: [
      {
        id: chatId,
        title: "Fixture chat",
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
        messageCount: 2,
        executionTarget: {
          harnessId: AGENT,
          modelProviderId: AGENT,
          modelId: "fixture-model",
          modelName: "Fixture model",
        },
        ...patch,
      },
    ],
    activeSessionId: chatId,
    activeWorkspaceBySession: {},
    hasHydratedSessions: true,
  });
}

/** The open chat, wired as useChatSessionController and ChatView wire it. */
function OpenChat() {
  const { chatState, activeRunId, isRunCancellationPending, ...actions } =
    useChat(chatId, AGENT, undefined, undefined, {
      ensurePrepared: async () => {
        await app.step("target");
        return true;
      },
    });
  const queue = useMessageQueue(
    chatId,
    chatState,
    actions.sendMessage,
    false,
    activeRunId !== null || isRunCancellationPending,
  );
  return (
    <ChatInput
      composerActions={{
        onSend: (text, personaId, attachments, sendOptions) =>
          queue.enqueue(text, personaId, attachments, sendOptions),
        onStop: actions.stopStreaming,
        isStreaming: chatState === "streaming" || chatState === "thinking",
        canSteerMessage: false,
        canSteerQueuedMessage: false,
        queuedMessages: queue.queuedRecords.map(({ recordId, payload }) => ({
          recordId,
          payload,
        })),
        onDismissQueue: queue.dismiss,
        onUpdateQueue: queue.update,
        onEditQueue: queue.beginEditing,
        onCancelQueueEdit: queue.cancelEditing,
      }}
      stoppedMessages={queue.stopped}
      agentModelPicker={{
        accountSessionId: chatId,
        providers: [{ id: AGENT, label: "Fixture agent" }],
        selectedProvider: AGENT,
      }}
    />
  );
}

const pass = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

function find<T extends HTMLElement>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`The composer shows no ${selector}`);
  return found;
}
const click = (selector: string) =>
  act(async () => find<HTMLButtonElement>(selector).click());
/** The queued message's own row; the row of one that just left fades out. */
const clickInRow = (text: string, selector: string) =>
  act(async () => {
    const row = [
      ...document.querySelectorAll('[data-slot="queued-message"]'),
    ].find((pill) => pill.querySelector("span")?.textContent === text);
    const button = row?.querySelector<HTMLButtonElement>(selector);
    if (!button) throw new Error(`No ${selector} beside the queued ${text}`);
    button.click();
  });
const composer = () => find<HTMLTextAreaElement>("textarea");
const type = (text: string) =>
  act(async () => {
    fireEvent.change(composer(), { target: { value: text } });
  });
const key = (name: string) =>
  act(async () => {
    fireEvent.keyDown(composer(), { key: name });
  });
const send = async (...texts: string[]) => {
  for (const text of texts) {
    await type(text);
    await key("Enter");
  }
};

const STOP = '[aria-label="Stop generation"]';
const EDIT = '[aria-label="Edit queued message"]';
const STOP_AND_SEND = '[data-slot="queued-message-stop-and-send"]';
const press = {
  Stop: () => click(STOP),
  Esc: () => key("Escape"),
  "Stop and send": () => click(STOP_AND_SEND),
};
const isStopOffered = () => document.querySelector(STOP) !== null;

/** Every step of the first message is instant, but for this one. */
function hold(stage: Stage) {
  let open!: () => void;
  let fail!: (error: unknown) => void;
  const wait = new Promise<void>((resolve, reject) => {
    open = resolve;
    fail = reject;
  });
  app.state.gate = { stage, reached: false, wait, open, fail };
  return {
    isReached: () => app.state.gate?.reached === true,
    open: () => act(async () => open()),
    fail: (error: unknown) => act(async () => fail(error)),
  };
}

const endTurn = () => act(async () => app.state.turn?.end("end_turn"));
const texts = (list: { payload: { text: string } }[] | undefined) =>
  (list ?? []).map(({ payload }) => payload.text);
const queued = () =>
  texts(useChatStore.getState().queuedMessageBySession[chatId]);
const stopped = () =>
  texts(useChatStore.getState().stoppedMessagesBySession[chatId]);
const transcript = () =>
  (useChatStore.getState().messagesBySession[chatId] ?? []).map(
    (message) => `${message.role}: ${getTextContent(message)}`,
  );
const runtime = () => useChatStore.getState().getSessionRuntime(chatId);

beforeEach(() => {
  vi.useFakeTimers();
  chatCount += 1;
  chatId = `stop-preparation-${chatCount}`;
  Object.assign(app.state, {
    gate: null,
    choosesAgents: false,
    choice: null,
    chosen: new Set(),
    choicesAsked: [],
    accountCalls: 0,
    refusal: null,
    prompts: [],
    cancels: 0,
    cancelAnswerMs: 200,
    turn: null,
    automationPauses: 0,
  });
  resetForegroundQueueOwnershipForTesting();
  resetSessionTargetCoordinatorsForTests();
  resetRateLimitPacingForTesting();
  clearAdoptedSessionRuns();
  registerPreparedSession(chatId, AGENT, "C:/fixture/project", "fixture-model");
  useQueuedAttemptStore.setState({ attemptBySession: {} });
  useChatStore.setState({
    messagesBySession: {},
    sessionStateById: {},
    queuedMessageBySession: {},
    stoppedMessagesBySession: {},
    draftsBySession: {},
    activeSessionId: chatId,
    isConnected: true,
  });
  seedChat();
});

afterEach(() => {
  cleanup();
  clearAccountQuotaWait(chatId);
  vi.useRealTimers();
});

describe("Stop while a queued message is being prepared", () => {
  it.each([
    "Stop",
    "Esc",
    "Stop and send",
  ] as const)("%s keeps the message as stopped and sends the next one once", async (control) => {
    hold("account");
    render(<OpenChat />);
    await send("A", "B");
    await pass(1_000);
    expect(app.state.prompts).toEqual([]);

    await press[control]();
    await pass(5_000);

    expect(app.state.prompts).toEqual(["B"]);
    expect(stopped()).toEqual(["A"]);
    expect(transcript()).toEqual(["user: B"]);
    // The host never had A, and stopping it is not stopping an automatic turn.
    expect(app.state.cancels).toBe(0);
    expect(app.state.automationPauses).toBe(0);
  });

  const failure = new Error("late failure");
  const spentQuota = Object.assign(new Error("quota"), {
    data: { kind: "account_quota_wait", promptNotAccepted: true },
  });
  it.each([
    ["choice", "succeeds", null],
    ["choice", "fails", failure],
    ["target", "succeeds", null],
    ["target", "fails", failure],
    ["account", "succeeds", null],
    ["account", "is refused for a spent quota", spentQuota],
    ["executor", "succeeds", null],
    ["executor", "fails", failure],
    ["host", "succeeds", null],
    ["host", "is refused for a spent quota", spentQuota],
  ] as const)("never sends the message when its step '%s' %s after the Stop, and keeps the order of the others", async (stage, _outcome, error) => {
    app.state.choosesAgents = true;
    const step = hold(stage);
    render(<OpenChat />);
    await send("A", "B", "C");
    await pass(300);
    expect(step.isReached()).toBe(true);
    const accountCallsForA = app.state.accountCalls;

    await press.Stop();
    await pass(1_000);
    expect(app.state.prompts).not.toContain("A");
    expect(stopped()).toEqual(["A"]);

    await (error ? step.fail(error) : step.open());
    await pass(100);
    expect(app.state.prompts).toEqual(["B"]);
    await endTurn();
    await pass(100);
    await endTurn();
    await pass(5_000);

    expect(app.state.prompts).toEqual(["B", "C"]);
    expect(stopped()).toEqual(["A"]);
    expect(queued()).toEqual([]);
    expect(transcript()).toEqual(["user: B", "user: C"]);
    expect(runtime().error).toBeNull();
    // Two for each message that was sent: no later step was begun for A.
    expect(app.state.accountCalls).toBe(accountCallsForA + 4);
  });

  it("does not keep the next message waiting for an account answer that never comes", async () => {
    hold("account");
    render(<OpenChat />);
    await send("A", "B");
    await pass(1_000);
    await press["Stop and send"]();
    expect(app.state.prompts).toEqual(["B"]);
  });

  it("leaves an idle chat behind when nothing waits, and sends the message once when asked to", async () => {
    const step = hold("target");
    render(<OpenChat />);
    await send("A");
    await pass(1_000);
    await press.Stop();
    await step.open();
    // The longest pause between two automatic attempts is half a minute.
    await pass(60_000);

    expect(app.state.prompts).toEqual([]);
    expect(isStopOffered()).toBe(false);
    expect(runtime()).toMatchObject({
      chatState: "idle",
      error: null,
      pendingAssistantProviderId: null,
    });
    const row = find('[data-slot="stopped-message"]');
    expect(row.textContent).toContain("Stopped, not sent");
    expect(row.textContent).toContain("A");

    await click('[data-slot="stopped-message"] button');
    await pass(1_000);
    expect(app.state.prompts).toEqual(["A"]);
    expect(stopped()).toEqual([]);
    await endTurn();
    await pass(5_000);
    expect(app.state.prompts).toEqual(["A"]);
  });

  it("stops one message for one press, also when it is pressed twice", async () => {
    const first = hold("target");
    render(<OpenChat />);
    await send("A", "B");
    await pass(1_000);
    await press.Stop();
    await pass(100);
    await press.Esc();
    await first.open();
    await pass(1_000);

    expect(stopped()).toEqual(["A"]);
    expect(app.state.prompts).toEqual(["B"]);
  });

  it("stops the next message as well when it is pressed again for that one", async () => {
    const first = hold("target");
    render(<OpenChat />);
    await send("A", "B", "C");
    await pass(1_000);
    await press.Stop();
    await pass(1_000);
    // B waits until A lets go of the chat, and can be stopped while it does.
    expect(isStopOffered()).toBe(true);
    await press.Stop();
    await first.open();
    await pass(1_000);

    expect(stopped()).toEqual(["A", "B"]);
    expect(app.state.prompts).toEqual(["C"]);
  });

  it("stops the message after one that was stopped while its agent was chosen", async () => {
    app.state.choosesAgents = true;
    const choice = hold("choice");
    render(<OpenChat />);
    await send("A", "B", "C");
    await pass(300);
    await press.Stop();
    const target = hold("target");
    await choice.open();
    await pass(1_000);
    expect(target.isReached()).toBe(true);
    await press.Stop();
    await target.open();
    await pass(1_000);

    expect(stopped()).toEqual(["A", "B"]);
    expect(app.state.prompts).toEqual(["C"]);
    expect(app.state.choicesAsked).toEqual(["A", "B", "C"]);
  });

  it("does not take a press meant for the turn that just ended", async () => {
    render(<OpenChat />);
    await send("A", "B");
    await pass(1_000);
    expect(app.state.prompts).toEqual(["A"]);
    const step = hold("target");
    await endTurn();
    await pass(100);
    expect(step.isReached()).toBe(true);
    await press.Esc();
    await step.open();
    await pass(1_000);

    expect(stopped()).toEqual([]);
    expect(app.state.prompts).toEqual(["A", "B"]);
  });

  it("ends the automatic retries of a message whose preparation failed", async () => {
    const step = hold("target");
    render(<OpenChat />);
    await send("A");
    await step.fail(new Error("not prepared"));
    await pass(500);
    expect(queued()).toEqual(["A"]);
    expect(isStopOffered()).toBe(true);
    await press.Stop();
    await pass(5_000);

    expect(app.state.prompts).toEqual([]);
    expect(stopped()).toEqual(["A"]);
  });

  it.each([
    false,
    true,
  ])("reaches the first message of a chat that is still being created (its workspace is ready: %s)", async (releasedFromDeferred) => {
    seedChat({ creationState: "pending", messageCount: 0 });
    render(<OpenChat />);
    await send("A", "B");
    if (releasedFromDeferred) {
      await act(async () =>
        useChatStore.setState(({ queuedMessageBySession }) => ({
          queuedMessageBySession: {
            [chatId]: queuedMessageBySession[chatId].map((record, index) =>
              index === 0 && record.kind === "transport-ready"
                ? { ...record, releasedFromDeferred: true as const }
                : record,
            ),
          },
        })),
      );
    }
    await pass(1_000);
    await press["Stop and send"]();
    expect(queued()).toEqual(["B"]);
    await act(async () => seedChat({ messageCount: 0 }));
    await pass(1_000);

    expect(app.state.prompts).toEqual(["B"]);
    expect(stopped()).toEqual(["A"]);
  });
});

describe("what a Stop in preparation leaves alone", () => {
  it("the draft in the composer, and Send for it", async () => {
    hold("account");
    render(<OpenChat />);
    await send("A");
    await type("next idea");
    await pass(1_000);
    expect(isStopOffered()).toBe(true);
    expect(
      find<HTMLButtonElement>('[aria-label="Send message"]'),
    ).toBeEnabled();

    await press.Stop();
    expect(composer().value).toBe("next idea");
    // Taking the stopped message back must not cost the draft either.
    await click('[aria-label="Edit stopped message"]');
    expect(composer().value).toBe("next idea");
    expect(stopped()).toEqual(["A"]);
    expect(find('[role="alert"]').textContent).toBe(
      "The message field is in use. Send or clear what is there, then edit this message.",
    );
  });

  it("a newer edit: it is what Stop keeps, and the older version is not sent", async () => {
    const step = hold("target");
    render(<OpenChat />);
    await send("A", "B");
    await pass(1_000);
    await clickInRow("A", EDIT);
    // Open in an edit the message is not on its way, so there is nothing to stop.
    expect(isStopOffered()).toBe(false);
    await type("A, corrected");
    await key("Enter");
    await pass(1_000);
    await press.Stop();
    await step.open();
    await pass(1_000);

    expect(stopped()).toEqual(["A, corrected"]);
    expect(app.state.prompts).toEqual(["B"]);
  });

  it("an edit of the message after it, made while the stopped one lets go", async () => {
    const step = hold("target");
    render(<OpenChat />);
    await send("A", "B");
    await pass(1_000);
    await press.Stop();
    await pass(1_000);
    await clickInRow("B", EDIT);
    await step.open();
    await pass(1_000);
    expect(app.state.prompts).toEqual([]);
    await type("B, corrected");
    await key("Enter");
    await pass(1_000);

    expect(app.state.prompts).toEqual(["B, corrected"]);
    expect(stopped()).toEqual(["A"]);
  });

  it("a removed message: it stays removed", async () => {
    const step = hold("target");
    render(<OpenChat />);
    await send("A", "B");
    await pass(1_000);
    await clickInRow("A", '[aria-label="Dismiss queued message"]');
    await step.open();
    await pass(1_000);

    expect(stopped()).toEqual([]);
    expect(app.state.prompts).toEqual(["B"]);
  });

  it("a rate-limited message: it waits its time and is sent again by itself", async () => {
    app.state.refusal = Object.assign(new Error("429"), {
      data: { kind: "provider_rate_limit_wait", promptNotAccepted: true },
    });
    render(<OpenChat />);
    await send("A", "B");
    await pass(1_000);
    expect(app.state.prompts).toEqual([]);
    expect(queued()).toEqual(["A", "B"]);
    expect(isStopOffered()).toBe(false);
    expect(
      document.querySelector('[data-slot="queued-message-quota-wait"]'),
    ).not.toBeNull();
    await pass(15_000);

    expect(app.state.prompts).toEqual(["A"]);
    expect(stopped()).toEqual([]);
  });
});

describe("Stop once the message is written", () => {
  it("cancels the turn and sends the next message when the agent confirms", async () => {
    render(<OpenChat />);
    await send("A", "B");
    await pass(1_000);
    expect(app.state.prompts).toEqual(["A"]);
    await press["Stop and send"]();
    await pass(199);
    expect(app.state.prompts).toEqual(["A"]);
    await pass(1);
    expect(app.state.prompts).toEqual(["A", "B"]);
    await pass(5_000);

    expect(app.state.prompts).toEqual(["A", "B"]);
    expect(app.state.cancels).toBe(1);
    expect(app.state.automationPauses).toBe(1);
    // A is in the conversation, where the agent has it.
    expect(stopped()).toEqual([]);
    expect(transcript()).toContain("user: A");
  });

  it("waits for the host to end a turn whose cancel nobody confirms", async () => {
    app.state.cancelAnswerMs = 15_000;
    render(<OpenChat />);
    await send("A", "B");
    await pass(1_000);
    await press.Stop();
    await pass(14_999);
    expect(app.state.prompts).toEqual(["A"]);
    await pass(1);
    expect(app.state.prompts).toEqual(["A", "B"]);
  });
});
