import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readSessionConfigOptionsSnapshots } from "@/shared/api/acpSessionConfigSnapshots";
import {
  getSessionDispatchTarget,
  observeSessionTargetConfigSnapshots,
  resetSessionTargetCoordinatorsForTests,
} from "../../lib/sessionTargetCoordinator";
import { useChatSessionStore } from "../../stores/chatSessionStore";
import { useChatStore } from "../../stores/chatStore";
import { ClaudeAgentPicker } from "../ClaudeAgentPicker";

const { write, error } = vi.hoisted(() => ({ write: vi.fn(), error: vi.fn() }));
vi.mock("@/shared/api/acp", () => ({ acpSetSessionConfigOption: write }));
vi.mock("sonner", () => ({ toast: { error } }));

const sessionId = "chat-1";
function snapshot(currentValue?: string) {
  return readSessionConfigOptionsSnapshots({
    configOptions: [
      {
        id: "model",
        type: "select",
        category: "model",
        currentValue: "opus",
        options: [{ value: "opus", name: "Opus" }],
      },
      ...(currentValue
        ? [
            {
              id: "agent",
              type: "select",
              currentValue,
              options: [
                { value: "default", name: "Default" },
                { value: "writer", name: "Writer", description: "Edit prose" },
              ],
            },
          ]
        : []),
    ],
  });
}

function refresh(currentValue?: string) {
  const snapshots = snapshot(currentValue);
  observeSessionTargetConfigSnapshots({
    sessionId,
    snapshots,
    context: { origin: "notification", providerId: "claude-acp" },
  });
  return snapshots;
}

function Picker() {
  const [open, setOpen] = useState(false);
  const session = useChatSessionStore((state) => state.getSession(sessionId));
  return session?.nativeAgent ? (
    <ClaudeAgentPicker
      sessionId={sessionId}
      config={session.nativeAgent}
      pending={session.nativeAgentPending}
      disabled={false}
      compact={false}
      open={open}
      onOpenChange={setOpen}
    />
  ) : null;
}

beforeEach(() => {
  resetSessionTargetCoordinatorsForTests();
  useChatSessionStore.setState({
    sessions: [
      {
        id: sessionId,
        title: "Chat",
        createdAt: "2026-01-01",
        updatedAt: "2026-01-01",
        messageCount: 0,
        personaId: "architect",
        executionTarget: {
          harnessId: "claude-acp",
          modelProviderId: "claude-acp",
          modelId: "opus",
          modelName: "Opus",
        },
        executionTargetSource: "ui",
      },
    ],
  });
  refresh("default");
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useChatSessionStore.setState({ sessions: [] });
  useChatStore.setState({ sessionStateById: {} });
});

it("holds prompt dispatch until Claude confirms its own agent and clears a removed menu", async () => {
  const user = userEvent.setup();
  let confirm!: () => void;
  write.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        confirm = () => resolve(refresh("writer"));
      }),
  );
  render(<Picker />);
  const trigger = screen.getByRole("button", {
    name: /Claude Code agent.*Default/,
  });
  await user.click(trigger);
  await user.click(screen.getByRole("menuitemradio", { name: "Writer" }));
  expect(write).toHaveBeenCalledWith(sessionId, "agent", "writer", {
    providerId: "claude-acp",
    modelId: "opus",
  });
  expect(screen.getByRole("button")).toBeDisabled();
  expect(getSessionDispatchTarget(sessionId)).toBeDefined();
  expect(
    useChatSessionStore.getState().getSession(sessionId)?.nativeAgent
      ?.currentValue,
  ).toBe("default");
  await act(async () => confirm());
  expect(screen.getByRole("button")).toHaveTextContent("Writer");
  expect(screen.getByRole("button")).toBeEnabled();
  expect(getSessionDispatchTarget(sessionId)).toBeUndefined();
  expect(useChatSessionStore.getState().getSession(sessionId)?.personaId).toBe(
    "architect",
  );
  act(() => {
    refresh();
  });
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});

it("shows a rejected choice, releases dispatch and keeps the acknowledged value", async () => {
  write.mockResolvedValueOnce(snapshot("default"));
  const user = userEvent.setup();
  render(<Picker />);
  await user.click(screen.getByRole("button"));
  await user.click(screen.getByRole("menuitemradio", { name: "Writer" }));
  await waitFor(() => expect(error).toHaveBeenCalledOnce());
  expect(screen.getByRole("button")).toHaveTextContent("Default");
  expect(getSessionDispatchTarget(sessionId)).toBeUndefined();
});

it("accepts a reset when the last custom agent was removed", async () => {
  refresh("writer");
  write.mockImplementationOnce(async () => refresh());
  const user = userEvent.setup();
  render(<Picker />);
  await user.click(screen.getByRole("button"));
  await user.click(screen.getByRole("menuitemradio", { name: "Default" }));
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
  expect(error).not.toHaveBeenCalled();
  expect(getSessionDispatchTarget(sessionId)).toBeUndefined();
});

it("does not change agents during a turn", () => {
  useChatStore.getState().setChatState(sessionId, "streaming");
  render(<Picker />);
  expect(screen.getByRole("button")).toBeDisabled();
  expect(write).not.toHaveBeenCalled();
});
