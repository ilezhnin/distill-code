import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  type PluginDraftText,
  reportPluginSubmission,
} from "@/features/plugins/api/plugins";
import { ChatInput } from "../ChatInput";

type Heard = (dictated: PluginDraftText) => void;

const host = vi.hoisted(() => ({
  sync: vi.fn(),
  listen: vi.fn(),
  revision: 0,
  draftSet: new Set<(dictated: never) => void>(),
}));

vi.mock("@/features/plugins/api/plugins", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/features/plugins/api/plugins")>();
  return {
    ...actual,
    syncPluginDraft: (...args: unknown[]) => host.sync(...args),
    onPluginDraftSet: (heard: Heard) => host.listen(heard),
  };
});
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

beforeEach(() => {
  host.revision = 0;
  host.listen.mockReset().mockImplementation(async (heard: Heard) => {
    host.draftSet.add(heard);
    return () => host.draftSet.delete(heard);
  });
  host.sync.mockReset();
  // The host counts every change of the text, and answers none for a close.
  host.sync.mockImplementation(
    async (_chat: string, _view: string, open: boolean) => {
      if (!open) return null;
      host.revision += 1;
      return host.revision;
    },
  );
  host.draftSet.clear();
});

afterEach(() => {
  cleanup();
});

function renderComposer(
  sessionId: string | null = "c1",
  onDraftChange?: (text: string) => void,
) {
  return render(
    <ChatInput
      composerActions={{ onSend: vi.fn() }}
      agentModelPicker={{
        providers: [{ id: "claude-acp", label: "Claude Code" }],
        selectedProvider: "claude-acp",
      }}
      pluginDraftSessionId={sessionId}
      onDraftChange={onDraftChange}
    />,
  );
}

/** Lets the listeners attach and the host's answers arrive. */
async function settled(listeners = 1) {
  await waitFor(() => {
    expect(host.draftSet.size).toBe(listeners);
  });
  await act(async () => {});
}

function dictate(dictated: PluginDraftText) {
  act(() => {
    for (const heard of host.draftSet) (heard as Heard)(dictated);
  });
}

/** The chat sent the dictated message, or the app refused it. */
function submitAsOperator(dictated: PluginDraftText, accepted = true) {
  act(() => {
    reportPluginSubmission({ submitted: dictated, accepted });
  });
}

function type(text: string, box = screen.getByRole("textbox")) {
  fireEvent.change(box, { target: { value: text } });
}

/** The view ids the host was told of for `open`, in the order of the calls. */
function viewsTold(open: boolean): string[] {
  return host.sync.mock.calls
    .filter((call) => call[2] === open)
    .map((call) => call[1] as string);
}

it("tells the host of the box under one view id: on screen, on every change and when it leaves", async () => {
  const { unmount } = renderComposer();
  await settled();

  expect(host.sync).toHaveBeenCalledTimes(1);
  const [chat, view, open] = host.sync.mock.calls[0];
  expect([chat, open]).toEqual(["c1", true]);
  expect(view).toEqual(expect.any(String));
  expect(view).not.toBe("");

  type("Hi");
  type("Hi there");
  expect(host.sync.mock.calls.slice(1)).toEqual([
    ["c1", view, true],
    ["c1", view, true],
  ]);

  unmount();
  expect(host.sync).toHaveBeenLastCalledWith("c1", view, false);
  expect(viewsTold(false)).toEqual([view]);
  await waitFor(() => {
    expect(host.draftSet.size).toBe(0);
  });
});

it("tells the host nothing for a box that belongs to no chat", async () => {
  const { unmount } = renderComposer(null);
  type("Hi");
  await act(async () => {});
  unmount();

  expect(host.sync).not.toHaveBeenCalled();
  expect(host.draftSet.size).toBe(0);
});

it("closes only its own view when the same chat is open in two", async () => {
  const first = renderComposer();
  const second = renderComposer();
  await settled(2);

  const [firstView, secondView] = viewsTold(true);
  expect(firstView).not.toBe(secondView);

  first.unmount();
  expect(viewsTold(false)).toEqual([firstView]);

  // The view that is left still takes dictation and still says what is typed.
  dictate({ sessionId: "c1", capture: "k1", text: "hello", revision: 10 });
  expect(screen.getByRole("textbox")).toHaveValue("hello");
  type("hello, world");
  expect(host.sync).toHaveBeenLastCalledWith("c1", secondView, true);

  second.unmount();
  expect(viewsTold(false)).toEqual([firstView, secondView]);
});

it("puts dictation after what the operator wrote and replaces it as the capture goes on", async () => {
  const onDraftChange = vi.fn();
  renderComposer("c1", onDraftChange);
  await settled();
  type("Note:");
  await act(async () => {});

  dictate({ sessionId: "c1", capture: "k1", text: "hello", revision: 10 });
  expect(screen.getByRole("textbox")).toHaveValue("Note: hello");
  dictate({
    sessionId: "c1",
    capture: "k1",
    text: "hello there",
    revision: 11,
  });
  expect(screen.getByRole("textbox")).toHaveValue("Note: hello there");
  expect(onDraftChange).toHaveBeenLastCalledWith("Note: hello there");
  // Dictation is not the operator typing: the host is not told of it.
  expect(viewsTold(true)).toHaveLength(2);

  // An emptied capture leaves what the operator wrote.
  dictate({ sessionId: "c1", capture: "k1", text: "", revision: 12 });
  expect(screen.getByRole("textbox")).toHaveValue("Note:");
});

it("joins dictation without a second space, and starts a new capture after the text that stands", async () => {
  renderComposer();
  await settled();
  type("Note: ");
  await act(async () => {});

  dictate({ sessionId: "c1", capture: "k1", text: "one", revision: 10 });
  expect(screen.getByRole("textbox")).toHaveValue("Note: one");
  dictate({ sessionId: "c1", capture: "k2", text: "two", revision: 11 });
  expect(screen.getByRole("textbox")).toHaveValue("Note: one two");
});

it("ignores dictation for another chat and dictation heard before the operator's last change", async () => {
  renderComposer();
  await settled();
  type("Mine");
  // The host answered revision 2 for what was typed.
  await act(async () => {});
  expect(host.revision).toBe(2);

  dictate({ sessionId: "c2", capture: "k1", text: "other", revision: 10 });
  dictate({ sessionId: "c1", capture: "k1", text: "late", revision: 2 });
  dictate({ sessionId: "c1", capture: "k1", text: "older", revision: 1 });
  expect(screen.getByRole("textbox")).toHaveValue("Mine");

  dictate({ sessionId: "c1", capture: "k1", text: "now", revision: 3 });
  expect(screen.getByRole("textbox")).toHaveValue("Mine now");
});

it("ends a capture when the operator types: its next text starts after what they wrote", async () => {
  renderComposer();
  await settled();

  dictate({ sessionId: "c1", capture: "k1", text: "hello", revision: 10 });
  type("hello!");
  await act(async () => {});
  dictate({ sessionId: "c1", capture: "k1", text: "again", revision: 11 });
  expect(screen.getByRole("textbox")).toHaveValue("hello! again");
});

it("takes sent dictation out of the box and keeps what the operator wrote", async () => {
  renderComposer();
  await settled();
  type("Draft");
  await act(async () => {});
  dictate({ sessionId: "c1", capture: "k1", text: "send this", revision: 10 });
  expect(screen.getByRole("textbox")).toHaveValue("Draft send this");

  // Another chat's message, and another capture's, change nothing here.
  submitAsOperator({
    sessionId: "c2",
    capture: "k1",
    text: "send this",
    revision: 11,
  });
  submitAsOperator({
    sessionId: "c1",
    capture: "k9",
    text: "send this",
    revision: 11,
  });
  expect(screen.getByRole("textbox")).toHaveValue("Draft send this");

  submitAsOperator({
    sessionId: "c1",
    capture: "k1",
    text: "send this",
    revision: 11,
  });
  expect(screen.getByRole("textbox")).toHaveValue("Draft");
});

it("keeps dictation the app did not send, as text the operator may send or change", async () => {
  const drafts: string[] = [];
  renderComposer("c1", (text) => drafts.push(text));
  await settled();
  type("Draft");
  await act(async () => {});
  dictate({ sessionId: "c1", capture: "k1", text: "keep this", revision: 10 });

  submitAsOperator(
    { sessionId: "c1", capture: "k1", text: "keep this", revision: 11 },
    false,
  );
  expect(screen.getByRole("textbox")).toHaveValue("Draft keep this");
  expect(drafts.at(-1)).toBe("Draft keep this");

  // The capture is over: what is heard next stands after the kept text.
  dictate({ sessionId: "c1", capture: "k2", text: "and more", revision: 12 });
  expect(screen.getByRole("textbox")).toHaveValue("Draft keep this and more");
});

it("audit_fe_20_control ignores a late listener and disposes it exactly once after remount", async () => {
  let finish!: (stop: () => void) => void;
  host.listen.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const stop = vi.fn();
  const changed = vi.fn();
  renderComposer("c1", changed).unmount();
  renderComposer("c1", changed);
  await settled();
  const event = { sessionId: "c1", capture: "k", text: "hello", revision: 10 };
  host.listen.mock.calls[0][0](event);
  dictate(event);
  expect(changed).toHaveBeenCalledTimes(1);
  await act(async () => finish(stop));
  expect(stop).toHaveBeenCalledTimes(1);
  expect(viewsTold(false)).toEqual([viewsTold(true)[0]]);
});

it("audit_fe_20_regression diagnoses failed registration and close without leaking draft contents", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    host.listen.mockRejectedValueOnce(new Error("private draft"));
    const view = renderComposer();
    await act(async () => {});
    host.sync.mockRejectedValueOnce(new Error("private draft"));
    view.unmount();
    await act(async () => {});
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/listen/i));
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/close/i));
    expect(JSON.stringify(log.mock.calls)).not.toContain("private draft");
  } finally {
    log.mockRestore();
  }
});
