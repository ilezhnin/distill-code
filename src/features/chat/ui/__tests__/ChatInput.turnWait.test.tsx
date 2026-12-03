import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ChatInput } from "../ChatInput";

vi.mock("@/features/providers/hooks/useAccountModels", () => ({
  useAccountModels: () => ({ loading: false, error: null, models: null }),
}));
vi.mock("@/features/providers/hooks/useAgentProviderStatus", () => ({
  useAgentProviderStatus: () => ({
    readyAgentIds: new Set(["claude-acp"]),
    agentReadiness: new Map([["claude-acp", "ready"]]),
    refresh: vi.fn(),
  }),
}));

afterEach(() => {
  cleanup();
});

/** A queued message under a chat whose agent is still on a turn. */
function renderWaitingComposer(canSteerMessage: boolean) {
  return render(
    <ChatInput
      composerActions={{
        onSend: vi.fn(),
        isStreaming: true,
        canSteerMessage,
        queuedMessage: { persona: { kind: "none" }, text: "queued msg" },
      }}
      agentModelPicker={{
        providers: [{ id: "claude-acp", label: "Claude Code" }],
        selectedProvider: "claude-acp",
      }}
    />,
  );
}

function turnWaitLine(): string | null {
  const line =
    document.querySelector<HTMLElement>(
      '[data-slot="queued-message-waits-for-turn"]',
    ) ??
    document.querySelector<HTMLElement>(
      '[data-slot="queued-message-no-steering"]',
    );
  return line?.textContent ?? null;
}

it("control: a queued message for an agent that cannot steer says it waits for the current turn", () => {
  renderWaitingComposer(false);
  expect(turnWaitLine()).toBe(
    "Claude Code gets this message when its current turn ends. Press Esc to stop the turn and send it now.",
  );
});

it("a queued message for an agent that can steer also says it waits for the current turn", () => {
  renderWaitingComposer(true);
  expect(turnWaitLine()).toBe(
    "Claude Code gets this message when its current turn ends. Steer sends it into the turn now.",
  );
});

function stopAndSendButton(): HTMLButtonElement | null {
  return document.querySelector<HTMLButtonElement>(
    '[data-slot="queued-message-stop-and-send"]',
  );
}

it("offers to stop the turn and send the queue where the agent cannot be steered", () => {
  const onStop = vi.fn();
  render(
    <ChatInput
      composerActions={{
        onSend: vi.fn(),
        onStop,
        isStreaming: true,
        canSteerMessage: false,
        queuedMessages: [
          {
            recordId: "first",
            payload: { persona: { kind: "none" }, text: "first queued" },
          },
          {
            recordId: "second",
            payload: { persona: { kind: "none" }, text: "second queued" },
          },
        ],
      }}
      agentModelPicker={{
        providers: [{ id: "claude-acp", label: "Claude Code" }],
        selectedProvider: "claude-acp",
      }}
    />,
  );
  // One button, on the message that goes first.
  expect(
    document.querySelectorAll('[data-slot="queued-message-stop-and-send"]'),
  ).toHaveLength(1);
  const button = stopAndSendButton();
  expect(button?.textContent).toBe("Stop and send");
  expect(button?.title).toBe(
    "Stop Claude Code's current turn and send the queue now",
  );
  button?.click();
  expect(onStop).toHaveBeenCalledTimes(1);
});

it("offers no stop-and-send where Steer delivers the message into the turn", () => {
  render(
    <ChatInput
      composerActions={{
        onSend: vi.fn(),
        onStop: vi.fn(),
        isStreaming: true,
        canSteerMessage: true,
        queuedMessage: { persona: { kind: "none" }, text: "queued msg" },
      }}
      agentModelPicker={{
        providers: [{ id: "claude-acp", label: "Claude Code" }],
        selectedProvider: "claude-acp",
      }}
    />,
  );
  expect(stopAndSendButton()).toBeNull();
});
