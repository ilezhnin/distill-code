import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { parseHarnessAgent } from "@/shared/api/harnessAgents";

import { useChatSessionStore } from "../../stores/chatSessionStore";
import { useChatStore } from "../../stores/chatStore";
import { HarnessAgentFooter } from "../HarnessAgentFooter";

const extMethod = vi.hoisted(() => vi.fn());
vi.mock("@/shared/api/acpConnection", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/shared/api/acpConnection")>()),
  getClient: async () => ({ extMethod }),
}));

function agent(overrides: Record<string, unknown> = {}) {
  const parsed = parseHarnessAgent({
    rootSessionId: "chat",
    parentSessionId: "chat",
    agentId: "a1b2",
    state: "running",
    ...overrides,
  });
  if (!parsed) throw new Error("the fixture is no agent");
  return parsed;
}

const WORKFLOW = { runId: "wf_1", runName: "festive-gifs", taskId: "task-7" };
const footer = () => screen.getByTestId("harness-agent-footer");

describe("HarnessAgentFooter", () => {
  beforeEach(() => {
    extMethod.mockReset().mockResolvedValue({});
    useChatStore.setState({ draftsBySession: {} });
    useChatSessionStore.setState({
      sessions: [
        {
          id: "chat",
          title: "Holiday theme ideas",
          createdAt: "2026-12-24T20:00:00.000Z",
          updatedAt: "2026-12-24T20:00:00.000Z",
          messageCount: 1,
        },
      ],
    });
  });

  it("begins a message to the agent in the chat that can pass it on", async () => {
    const onOpenChat = vi.fn();
    const user = userEvent.setup();
    useChatStore.getState().setDraft("chat", "Also check the colours.");
    render(
      <HarnessAgentFooter
        name="Snow ideas"
        agent={agent()}
        onOpenChat={onOpenChat}
      />,
    );
    expect(footer()).toHaveTextContent(
      "This agent works inside “Holiday theme ideas”.",
    );
    // It cannot be stopped from here, and nothing pretends it can.
    expect(
      screen.queryByRole("button", { name: /stop/i }),
    ).not.toBeInTheDocument();

    const write = screen.getByRole("button", { name: "Write to that chat" });
    await user.click(write);
    await user.click(write);

    expect(onOpenChat).toHaveBeenCalledWith("chat");
    // What was typed there stays, and the agent is named once.
    expect(useChatStore.getState().draftsBySession.chat).toBe(
      "Also check the colours.\n\nFor the agent “Snow ideas” (a1b2): ",
    );
  });

  it("stops the whole workflow of an agent that is part of one", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <HarnessAgentFooter
        name="Snow ideas"
        agent={agent(WORKFLOW)}
        onOpenChat={vi.fn()}
      />,
    );
    expect(footer()).toHaveTextContent("the workflow “festive-gifs”");
    // It takes no messages, so none is offered.
    expect(
      screen.queryByRole("button", { name: "Write to that chat" }),
    ).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Stop the whole workflow" }),
    );
    expect(extMethod).toHaveBeenCalledWith("_session/async_task/stop", {
      sessionId: "chat",
      asyncTaskId: "task-7",
    });
    expect(await screen.findByRole("status")).toHaveTextContent(
      "The workflow was asked to stop.",
    );

    rerender(
      <HarnessAgentFooter
        name="Snow ideas"
        agent={agent({ ...WORKFLOW, state: "stopped" })}
      />,
    );
    expect(footer()).toHaveTextContent(
      "This agent was part of the workflow “festive-gifs” in “Holiday theme ideas”. It was stopped from that chat.",
    );
    expect(
      screen.queryByRole("button", { name: "Stop the whole workflow" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("says so in place when the workflow could not be stopped", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    extMethod.mockRejectedValue(new Error("no such task"));
    render(<HarnessAgentFooter name="Snow ideas" agent={agent(WORKFLOW)} />);
    await userEvent.click(
      screen.getByRole("button", { name: "Stop the whole workflow" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The workflow could not be stopped.",
    );
  });

  it("says why the chat of a Codex agent does not show what it was told", () => {
    const words = /Codex encrypts what its agents are told/;
    const { rerender } = render(
      <HarnessAgentFooter name="scout" harnessId="codex-acp" agent={agent()} />,
    );
    expect(footer()).toHaveTextContent(words);
    rerender(
      <HarnessAgentFooter name="scout" harnessId="grok-acp" agent={agent()} />,
    );
    expect(footer()).not.toHaveTextContent(words);
  });

  it("takes the conversation on in a chat of its own", async () => {
    const onFork = vi.fn();
    render(
      <HarnessAgentFooter
        name="Snow ideas"
        agent={agent({ state: "completed" })}
        onFork={onFork}
      />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Continue in a new chat" }),
    );
    expect(onFork).toHaveBeenCalledOnce();
  });
});
