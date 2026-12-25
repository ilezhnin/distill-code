import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useMessageQueue } from "../../hooks/useMessageQueue";
import {
  type QueuedMessagePayload,
  useChatStore,
} from "../../stores/chatStore";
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

const onSend = vi.fn(() => true);

function Composer() {
  const { stopped } = useMessageQueue("chat", "idle", () => true);
  return <ChatInput composerActions={{ onSend }} stoppedMessages={stopped} />;
}

/** The composer of a chat that keeps this one stopped message. */
function renderWithStopped(payload: Partial<QueuedMessagePayload>) {
  useChatStore.setState({
    stoppedMessagesBySession: {
      chat: [
        {
          recordId: "stopped",
          payload: { text: "", persona: { kind: "none" }, ...payload },
        },
      ],
    },
  });
  render(<Composer />);
}

const row = () => document.querySelector('[data-slot="stopped-message"]');
const button = (name: string) => screen.queryByRole("button", { name });
const press = (name: string) =>
  userEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  onSend.mockClear();
  useChatStore.setState({
    queuedMessageBySession: {},
    stoppedMessagesBySession: {},
    sessionStateById: {},
  });
});
afterEach(cleanup);

const review: Partial<QueuedMessagePayload> = {
  text: "check the diff",
  attachments: [
    { id: "file", kind: "file", name: "notes.txt", path: "/notes.txt" },
  ],
  sendOptions: {
    displayText: "check the diff",
    assistantPrompt: "Use the review skill.",
    chips: [{ label: "review", type: "skill" }],
    commandOrigin: "composer",
  },
};

it("gives an edited message back to the composer with its files and skills, once", async () => {
  renderWithStopped(review);
  await press("Edit stopped message");
  const composer = screen.getByRole("textbox");
  expect(composer).toHaveValue("check the diff");
  expect(composer).toHaveFocus();
  expect(row()).toBeNull();

  await userEvent.type(composer, " again{Enter}");
  expect(onSend).toHaveBeenCalledExactlyOnceWith(
    "check the diff again",
    null,
    [expect.objectContaining({ name: "notes.txt" })],
    expect.objectContaining({
      displayText: "check the diff again",
      assistantPrompt: "Use the review skill.",
      chips: [{ label: "review", type: "skill" }],
    }),
  );
});

it("does not pass its skills on to another message typed after the composer was emptied", async () => {
  renderWithStopped({ ...review, attachments: undefined });
  await press("Edit stopped message");
  const composer = screen.getByRole("textbox");
  await userEvent.clear(composer);
  await userEvent.type(composer, "something else{Enter}");
  expect(onSend).toHaveBeenCalledExactlyOnceWith(
    "something else",
    null,
    undefined,
    { commandOrigin: "composer" },
  );
});

it("refuses to edit it over a draft, and drops the reason with the draft", async () => {
  renderWithStopped(review);
  const composer = screen.getByRole("textbox");
  await userEvent.type(composer, "a draft");
  await press("Edit stopped message");
  expect(screen.getByRole("alert")).toHaveTextContent(
    "The message field is in use.",
  );
  expect(composer).toHaveValue("a draft");
  await userEvent.clear(composer);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(row()).not.toBeNull();
});

it("names a message of skills alone by them, and does not offer to edit it", async () => {
  renderWithStopped({
    text: " ",
    sendOptions: {
      displayText: "",
      chips: [{ label: "review", type: "skill" }],
    },
  });
  expect(row()).toHaveTextContent("Stopped, not sentreview");
  expect(button("Edit stopped message")).toBeNull();
  await press("Send");
  expect(
    useChatStore.getState().queuedMessageBySession.chat[0].payload.sendOptions
      ?.chips,
  ).toEqual([{ label: "review", type: "skill" }]);
  expect(row()).toBeNull();
});

it("removes it when asked to", async () => {
  renderWithStopped(review);
  await press("Remove stopped message");
  expect(row()).toBeNull();
  expect(useChatStore.getState().queuedMessageBySession).toEqual({});
});
