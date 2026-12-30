import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { i18n } from "@/shared/i18n/i18n";
import { goalPrompt } from "@/features/chat-automation/commands";
import { loopPrompt } from "@/features/chat-automation/loopCommands";
import { MessageBubble } from "../MessageBubble";
import { useAgentStore } from "@/features/agents/stores/agentStore";
import { useProviderCatalogStore } from "@/features/providers/stores/providerCatalogStore";
import type { Message } from "@/shared/types/messages";
import type { ProviderCatalogEntry } from "@/shared/types/providers";
import { openPath, openUrl } from "@tauri-apps/plugin-opener";
import { inspectLocalTarget, openLocalFileChecked } from "@/shared/api/system";
import { ArtifactPolicyProvider } from "@/features/chat/hooks/ArtifactPolicyContext";
import { ConductorTranscriptProvider } from "@/features/conductor/ConductorTranscriptContext";
import type { SessionNode } from "@/features/conductor/types";
const mockWriteText = vi.fn().mockResolvedValue(undefined);
const mockToastError = vi.hoisted(() => vi.fn());
const mockReveal = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));

vi.mock("@/shared/lib/fileManager", () => ({
  revealInFileManager: mockReveal,
}));

const providerCatalogEntries: ProviderCatalogEntry[] = [
  {
    id: "claude-acp",
    displayName: "Claude Code",
    category: "agent",
    description: "Anthropic's agentic coding tool",
    setupMethod: "cli_auth",
    binaryName: "claude-agent-acp",
    group: "default",
    aliases: ["claude-acp", "claude_code", "claude"],
  },
  {
    id: "codex-acp",
    displayName: "Codex",
    category: "agent",
    description: "OpenAI's coding agent",
    setupMethod: "cli_auth",
    binaryName: "codex-acp",
    group: "default",
    aliases: ["codex-acp", "codex_cli", "codex"],
  },
];

vi.mock("@mcp-ui/client", () => ({
  UI_EXTENSION_CONFIG: { mimeTypes: ["text/html;profile=mcp-app"] },
  AppRenderer: (props: { toolName?: string }) => (
    <div data-testid="mock-app-renderer">
      {props.toolName ?? "app-renderer"}
    </div>
  ),
}));

vi.mock("@/shared/api/gooseServeHost", () => ({
  getGooseServeHostInfo: vi.fn().mockResolvedValue({
    httpBaseUrl: "http://127.0.0.1:4242",
    secretKey: "test-secret",
  }),
}));

vi.mock("@/shared/theme/ThemeProvider", () => ({
  useTheme: () => ({ resolvedTheme: "dark" }),
}));

vi.mock("@/shared/hooks/useGitState", () => ({
  useGitState: () => ({ data: undefined }),
}));

vi.mock("@/shared/hooks/useAvatarSrc", () => ({
  useAvatarImage: vi.fn((avatar: unknown) => {
    if (avatar === "app-avatar:builder") return "asset:///avatars/builder.png";
    return typeof avatar === "string" && avatar.startsWith("http")
      ? avatar
      : undefined;
  }),
  useAvatarMedia: vi.fn((avatar: unknown) =>
    avatar === "user-avatar:custom"
      ? {
          src: "asset:///avatars/custom.webm",
          mediaType: "video",
          posterSrc: "asset:///avatars/custom.png",
        }
      : undefined,
  ),
}));

vi.mock("@/shared/api/system", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/shared/api/system")>();
  return {
    ...actual,
    inspectLocalTarget: vi.fn(),
    openLocalFileChecked: vi.fn(),
    allowAssetDirectories: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string, scheme?: string) =>
    `${scheme ?? "asset"}://${path}`,
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openPath: vi.fn(),
  openUrl: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { error: mockToastError, message: vi.fn(), success: vi.fn() },
}));

function userMessage(text: string, overrides: Partial<Message> = {}): Message {
  return {
    id: "u1",
    role: "user",
    created: Date.now(),
    content: [{ type: "text", text }],
    ...overrides,
  };
}

function assistantMessage(
  content: Message["content"],
  overrides: Partial<Message> = {},
): Message {
  return {
    id: "a1",
    role: "assistant",
    created: Date.now(),
    content,
    ...overrides,
  };
}

/**
 * jsdom has no layout, so `scrollHeight` is always 0 and the clamp would never
 * see overflow. Stub the clamp content element's scrollHeight to drive the
 * overflow branch deterministically.
 */
function withUserMessageScrollHeight(scrollHeight: number) {
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "scrollHeight",
  );
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
    configurable: true,
    get(this: HTMLElement) {
      return this.dataset.role === "user-message-clamp-content"
        ? scrollHeight
        : 0;
    },
  });
  scrollHeightDescriptors.push(descriptor);
}

const scrollHeightDescriptors: (PropertyDescriptor | undefined)[] = [];

function restoreScrollHeight() {
  while (scrollHeightDescriptors.length > 0) {
    const descriptor = scrollHeightDescriptors.pop();
    if (descriptor) {
      Object.defineProperty(HTMLElement.prototype, "scrollHeight", descriptor);
    } else {
      delete (HTMLElement.prototype as unknown as Record<string, unknown>)
        .scrollHeight;
    }
  }
}

describe("MessageBubble", () => {
  it("offers a trash button beside edit for either side and targets the original message", async () => {
    const onRemoveMessage = vi.fn();
    const onEditMessage = vi.fn();
    const view = render(
      <MessageBubble
        message={userMessage("question")}
        onRemoveMessage={onRemoveMessage}
        onEditMessage={onEditMessage}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Edit message" }),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Delete message" }),
    );
    expect(onRemoveMessage).toHaveBeenLastCalledWith(
      userMessage("question").id,
    );
    view.rerender(
      <MessageBubble
        message={assistantMessage([{ type: "text", text: "answer" }])}
        actionMessageId="original-reply"
        onRemoveMessage={onRemoveMessage}
        onEditMessage={onEditMessage}
      />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Delete message" }),
    );
    expect(onRemoveMessage).toHaveBeenLastCalledWith("original-reply");
    view.rerender(
      <MessageBubble
        message={assistantMessage([{ type: "text", text: "answer" }])}
        isStreaming
        onRemoveMessage={onRemoveMessage}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Delete message" }),
    ).not.toBeInTheDocument();
  });

  beforeEach(() => {
    useAgentStore.setState({ personas: [] });
    useProviderCatalogStore.getState().setEntries(providerCatalogEntries);
    vi.mocked(openPath).mockClear();
    vi.mocked(openUrl).mockClear();
    vi.mocked(inspectLocalTarget).mockReset();
    vi.mocked(openLocalFileChecked).mockClear();
    mockWriteText.mockClear();
    mockToastError.mockClear();
    mockReveal.mockClear();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: mockWriteText,
      },
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    restoreScrollHeight();
    useProviderCatalogStore.getState().reset();
  });

  async function clickExecutableAttachment() {
    const message = userMessage("Review this attachment", {
      metadata: {
        attachments: [
          { type: "file", name: "tool.cmd", path: "E:/work/tool.cmd" },
        ],
      },
    });
    const { container } = render(
      <ArtifactPolicyProvider messages={[message]} sessionCwd="E:/work">
        <MessageBubble message={message} />
      </ArtifactPolicyProvider>,
    );
    await userEvent
      .setup()
      .click(
        container.querySelector(
          '[data-role="message-attachment-tile"]',
        ) as HTMLElement,
      );
    expect(inspectLocalTarget).toHaveBeenCalledExactlyOnceWith(
      "E:/work/tool.cmd",
    );
    expect(openLocalFileChecked).not.toHaveBeenCalled();
    expect(openPath).not.toHaveBeenCalled();
  }

  it("reveals executable attachments through the shared file policy", async () => {
    vi.mocked(inspectLocalTarget).mockResolvedValue("file");
    await clickExecutableAttachment();
    expect(mockReveal).toHaveBeenCalledExactlyOnceWith("E:/work/tool.cmd");
  });

  it("neither reveals nor opens an attachment when inspection fails", async () => {
    vi.mocked(inspectLocalTarget).mockRejectedValue(new Error("Unavailable"));
    await clickExecutableAttachment();
    expect(mockToastError).toHaveBeenCalledOnce();
    expect(mockReveal).not.toHaveBeenCalled();
  });

  it("asks before opening an untrusted attachment URL", async () => {
    const message = userMessage("Review this link", {
      metadata: {
        attachments: [
          {
            type: "url",
            name: "report",
            url: "https://attachment.example.test/report",
          },
        ],
      },
    });
    const { container } = render(<MessageBubble message={message} />);
    await userEvent
      .setup()
      .click(
        container.querySelector(
          '[data-role="message-attachment-tile"]',
        ) as HTMLElement,
      );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(openUrl).not.toHaveBeenCalled();
  });

  it("preserves interleaved user content block order", () => {
    withUserMessageScrollHeight(80);

    const { container } = render(
      <MessageBubble
        message={userMessage("first", {
          content: [
            { type: "text", text: "first" },
            { type: "image", data: "abc123", mimeType: "image/png" },
            { type: "text", text: "last" },
          ],
        })}
      />,
    );

    const bubble = container.querySelector<HTMLElement>(".bg-message-user-bg");
    const paragraphs = container.querySelectorAll<HTMLElement>(
      ".bg-message-user-bg p",
    );
    const first = paragraphs[0];
    const image = screen.getByRole("button", { name: "View Attached" });
    const last = paragraphs[1];
    expect(first.compareDocumentPosition(image)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(image.compareDocumentPosition(last)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(bubble).not.toBeNull();
    expect(bubble).toContainElement(first);
    expect(bubble).toContainElement(last);
  });

  it("uses an explicit original message id for projected-row actions", async () => {
    const user = userEvent.setup();
    const onForkFromMessage = vi.fn();
    render(
      <MessageBubble
        message={{
          ...assistantMessage([{ type: "text", text: "response" }]),
          id: "a1:companion-mcpApp-tool-1",
        }}
        actionMessageId="a1"
        onForkFromMessage={onForkFromMessage}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "Fork session from here" }),
    );

    expect(onForkFromMessage).toHaveBeenCalledWith("a1");
  });

  it("renders standalone tool responses without dropping surrounding text", () => {
    const msg = assistantMessage([
      { type: "text", text: "Working on it." },
      {
        type: "toolResponse",
        id: "tool-result-1",
        name: "readFile",
        result: "file contents here",
        isError: false,
      },
      { type: "text", text: "Done." },
    ]);

    render(<MessageBubble message={msg} />);

    expect(screen.getByText("Working on it.")).toBeInTheDocument();
    expect(screen.getByText(/readfile/i)).toBeInTheDocument();
    expect(screen.getByText("Done.")).toBeInTheDocument();
  });

  it("merges matched tool requests and responses into one tool card", () => {
    const msg = assistantMessage([
      { type: "text", text: "Checking that now." },
      {
        type: "toolRequest",
        id: "tool-1",
        name: "readFile",
        arguments: { path: "/tmp/demo.txt" },
        status: "in_progress",
      },
      {
        type: "toolResponse",
        id: "tool-1",
        name: "readFile",
        result: "done",
        isError: false,
      },
    ]);

    render(<MessageBubble message={msg} />);

    expect(screen.getByText("Checking that now.")).toBeInTheDocument();
    expect(screen.getAllByText(/readfile/i)).toHaveLength(1);
  });
});

describe("MessageBubble over a worker's brief", () => {
  const worker: SessionNode = {
    sessionId: "worker-1",
    projectId: "project",
    role: "worker",
    managedBy: "wave",
    parentSessionId: "conductor-1",
    rootConductorId: "conductor-1",
    runId: "run-1",
    harnessId: "claude-acp",
    modelId: "claude-sonnet-5-5",
    effort: "high",
    roleId: "scout",
    displayName: "Scout · waveEngine",
    status: "running",
  };
  const conductor: SessionNode = {
    ...worker,
    sessionId: "conductor-1",
    role: "conductor",
    parentSessionId: null,
    roleId: undefined,
    displayName: "Producer",
  };
  const brief = userMessage(
    "Read the wave engine and report what the tick does.",
    {
      metadata: { origin: "distillctl_cross_session" },
    },
  );

  it("puts the worker's header over the brief in place of the cross-session label", () => {
    const onOpenParent = vi.fn();
    render(
      <ConductorTranscriptProvider
        value={{
          enabled: false,
          children: [],
          reportsByRunId: {},
          brigadeNodesByMessageId: new Map(),
          wavePlanStepsByMessageId: new Map(),
          workerBrief: {
            messageId: brief.id,
            node: worker,
            parent: conductor,
            onOpenParent,
          },
        }}
      >
        <MessageBubble message={brief} />
      </ConductorTranscriptProvider>,
    );
    expect(screen.getByText("Scout · waveEngine")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Started by Producer" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Sent by Flock from another session"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("Read the wave engine and report what the tick does."),
    ).toBeInTheDocument();
  });

  it("keeps the plain label on a cross-session message that is not the brief", () => {
    render(
      <ConductorTranscriptProvider
        value={{
          enabled: false,
          children: [],
          reportsByRunId: {},
          brigadeNodesByMessageId: new Map(),
          wavePlanStepsByMessageId: new Map(),
          workerBrief: {
            messageId: "another",
            node: worker,
            parent: conductor,
          },
        }}
      >
        <MessageBubble message={brief} />
      </ConductorTranscriptProvider>,
    );
    expect(
      screen.getByText("Sent by Flock from another session"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Started by Producer")).not.toBeInTheDocument();
  });
});

describe("MessageBubble in an ordinary chat that started agents", () => {
  const reply = assistantMessage([
    { type: "text", text: "Started two workers." },
  ]);
  const child = (sessionId: string, status: SessionNode["status"]) =>
    ({
      sessionId,
      projectId: "project",
      role: "worker",
      managedBy: "agent-cli",
      parentSessionId: "plain-chat-1",
      harnessId: "grok-acp",
      displayName: `Worker ${sessionId}`,
      status,
      anchorMessageId: reply.id,
    }) as SessionNode;
  const running = child("child-running", "starting");
  const done = child("child-done", "completed");
  const renderInChat = (bubble: ReactNode, onStopChild = vi.fn()) =>
    render(
      <ConductorTranscriptProvider
        value={{
          enabled: true,
          hostSessionId: "plain-chat-1",
          children: [running, done],
          reportsByRunId: {},
          brigadeNodesByMessageId: new Map([[reply.id, [running, done]]]),
          wavePlanStepsByMessageId: new Map(),
          onOpenChild: vi.fn(),
          onStopChild,
        }}
      >
        {bubble}
      </ConductorTranscriptProvider>,
    );

  it("shows each child as a chip and offers Stop on the one still working", async () => {
    const onStopChild = vi.fn();
    renderInChat(<MessageBubble message={reply} />, onStopChild);
    expect(screen.getAllByTestId("conductor-agent-chip")).toHaveLength(2);
    const [stopControl, ...others] = screen.getAllByTestId(
      "conductor-agent-stop",
    );
    expect(others).toHaveLength(0);
    await userEvent.click(stopControl);
    expect(onStopChild).toHaveBeenCalledWith("child-running");
  });

  // A turn that spawned its agents from a tool call is drawn as work rows
  // and an answer row with a derived id; the chips belong to the turn.
  it("hangs the turn's children under its answer row", () => {
    renderInChat(
      <MessageBubble
        message={{ ...reply, id: `${reply.id}:answer` }}
        actionMessageId={reply.id}
      />,
    );
    expect(screen.getAllByTestId("conductor-agent-chip")).toHaveLength(2);
    expect(screen.getAllByTestId("conductor-agent-stop")).toHaveLength(1);
  });

  it("does not repeat them on a companion block of the same turn", () => {
    renderInChat(
      <MessageBubble
        message={{
          ...reply,
          id: `${reply.id}:companion-image`,
          content: [{ type: "image", data: "AAAA", mimeType: "image/png" }],
        }}
        actionMessageId={reply.id}
      />,
    );
    expect(
      screen.queryByTestId("conductor-agent-chip"),
    ).not.toBeInTheDocument();
  });

  it("says why the turn failed once, under its answer", () => {
    const slice = (part: string, content: Message["content"]) => (
      <MessageBubble
        message={{
          ...reply,
          id: `${reply.id}:${part}`,
          content,
          metadata: {
            ...reply.metadata,
            completionStatus: "error",
            failureReason: "API Error: 529 Overloaded",
          },
        }}
        actionMessageId={reply.id}
      />
    );
    renderInChat(
      <>
        {slice("answer", [{ type: "text", text: "Looking at the theme." }])}
        {slice("companion-image", [
          { type: "image", data: "AAAA", mimeType: "image/png" },
        ])}
      </>,
    );
    expect(screen.getAllByText("API Error: 529 Overloaded")).toHaveLength(1);
  });
});

describe("automated turns", () => {
  afterEach(cleanup);
  it.each([
    ["goal", "Objetivo de Flock"],
    ["loop", "Bucle de Flock"],
  ])("renders a saved %s report sender in the current locale", async (kind, label) => {
    await i18n.changeLanguage("es");
    const { container } = render(
      <MessageBubble
        message={userMessage("Checked the draft", {
          metadata: {
            origin: "distillctl_cross_session",
            distillDeliveryId: `${kind}-report:sample`,
            distillSenderLabel: `Flock ${kind}`,
          },
        })}
      />,
    );
    expect(
      container.querySelector(
        '[data-role="flockctl-cross-session-message-label"]',
      ),
    ).toHaveTextContent(label);
  });
  it.each([
    ["goal", goalPrompt("Check fixtures")],
    ["loop", loopPrompt("Check fixtures", true)],
  ])("folds a %s turn even after history loses its metadata", (kind, prompt) => {
    const view = render(<MessageBubble message={userMessage(prompt)} />);
    expect(screen.getByText(`Sent by Flock for the ${kind}`)).toBeVisible();
    expect(view.container.querySelector("summary")).toHaveTextContent(
      "Check fixtures",
    );
    expect(screen.queryByText(/End your reply/)).toBeNull();
    view.rerender(
      <MessageBubble
        message={userMessage(`Explain this example: ${prompt}`)}
      />,
    );
    expect(screen.queryByText(`Sent by Flock for the ${kind}`)).toBeNull();
    view.rerender(
      <MessageBubble
        message={userMessage(prompt, {
          metadata: { origin: "operator_direct" },
        })}
      />,
    );
    expect(screen.queryByText(`Sent by Flock for the ${kind}`)).toBeNull();
  });
  it.each([
    "goal",
    "loop",
  ])("hides %s state but keeps the answer and ordinary code visible", (kind) => {
    const text = `Summary\n\n\`\`\`flock-${kind}-state\n{"privateState":true}\n\`\`\`\n\n\`\`\`text\nVisible sample\n\`\`\``;
    const { container } = render(
      <MessageBubble message={assistantMessage([{ type: "text", text }])} />,
    );
    expect(container).toHaveTextContent("Summary");
    expect(container).toHaveTextContent("Visible sample");
    expect(container).not.toHaveTextContent("privateState");
  });
});

// The look of the app's own messages may not be had for the asking. What a
// caller of `flockctl session send` chooses is its text, its `--from` and its
// `--delivery-id`; a message that carries a sender label or a delivery id of
// the caller's is drawn as that session's plain message, whatever it says.
// The one look a label still buys is a monitor update's (below).
describe("messages another session sent", () => {
  afterEach(cleanup);
  beforeEach(async () => {
    await i18n.changeLanguage("en");
  });
  const senderLabel = (container: HTMLElement) =>
    container.querySelector(
      '[data-role="flockctl-cross-session-message-label"]',
    );
  const DIGEST =
    "[flock-digest:demo#0]\nThe wave finished. Scout reports: all tests pass.";

  it("draws the digest card for the app's own digest, which names no sender", () => {
    const view = render(
      <MessageBubble
        message={userMessage(DIGEST, {
          metadata: { origin: "distillctl_cross_session" },
        })}
      />,
    );
    expect(screen.getByTestId("conductor-digest-card")).toBeInTheDocument();
    // History that lost its metadata keeps the card it had.
    view.rerender(<MessageBubble message={userMessage(DIGEST)} />);
    expect(screen.getByTestId("conductor-digest-card")).toBeInTheDocument();
  });

  it.each([
    ["named itself", { distillSenderLabel: "the CI chat" }],
    ["named nobody", { distillSenderLabel: "flockctl" }],
    [
      "passed a delivery id",
      { distillSenderLabel: "flockctl", distillDeliveryId: "retry-1" },
    ],
  ])("shows a digest marker from a caller that %s as that session's plain message", (_what, sender) => {
    const { container } = render(
      <MessageBubble
        message={userMessage(DIGEST, {
          metadata: { origin: "distillctl_cross_session", ...sender },
        })}
      />,
    );
    expect(screen.queryByTestId("conductor-digest-card")).toBeNull();
    expect(senderLabel(container)).toHaveTextContent(
      "Sent by Flock from another session",
    );
    expect(senderLabel(container)).toHaveTextContent(
      `source: ${sender.distillSenderLabel}`,
    );
    // Its text is shown as written, marker line included.
    expect(container).toHaveTextContent("[flock-digest:demo#0]");
    expect(container).toHaveTextContent("Scout reports: all tests pass.");
  });

  it.each([
    ["goal", goalPrompt("Check fixtures")],
    ["loop", loopPrompt("Check fixtures", true)],
  ])("does not fold a message shaped like a %s turn that another session sent", (kind, prompt) => {
    const { container } = render(
      <MessageBubble
        message={userMessage(prompt, {
          metadata: {
            origin: "distillctl_cross_session",
            distillSenderLabel: `Flock ${kind}`,
            distillDeliveryId: "retry-1",
          },
        })}
      />,
    );
    expect(screen.queryByText(`Sent by Flock for the ${kind}`)).toBeNull();
    expect(container.querySelector("details")).toBeNull();
    expect(senderLabel(container)).toHaveTextContent(`source: Flock ${kind}`);
    expect(container).toHaveTextContent("End your reply");
  });

  it.each([
    ["goal", goalPrompt("Check fixtures")],
    ["loop", loopPrompt("Check fixtures", true)],
  ])("folds the %s turn the app sent, known by the delivery id only the app writes", (kind, prompt) => {
    const { container } = render(
      <MessageBubble
        message={userMessage(prompt, {
          metadata: {
            origin: "distillctl_cross_session",
            distillSenderLabel: `Flock ${kind}`,
            distillDeliveryId: `${kind}-turn:sample:1`,
          },
        })}
      />,
    );
    expect(screen.getByText(`Sent by Flock for the ${kind}`)).toBeVisible();
    expect(container.querySelector("summary")).toHaveTextContent(
      "Check fixtures",
    );
    expect(screen.queryByText(/End your reply/)).toBeNull();
  });
});

// The operator reads monitor updates all day, so they keep the compact look
// they had. It rests on the `flock-monitor` label alone: nothing a monitor
// delivers proves yet that it reports to its own chat.
describe("a flock-monitor update", () => {
  afterEach(() => {
    cleanup();
    restoreScrollHeight();
  });
  beforeEach(async () => {
    await i18n.changeLanguage("en");
  });
  const fromSender = (text: string, sender: string) =>
    userMessage(text, {
      metadata: {
        origin: "distillctl_cross_session",
        distillSenderLabel: sender,
        distillDeliveryId: "distill-monitor-00000000000000aa-7-1-0",
      },
    });
  const clampOf = (container: HTMLElement) =>
    container.querySelector<HTMLElement>('[data-role="user-message-clamp"]');

  it("reads as a background task update and is clamped even when short", () => {
    const { container } = render(
      <MessageBubble
        message={fromSender(
          "[monitor: build | pid 7]\nstage 2 done",
          "flock-monitor",
        )}
      />,
    );
    const label = container.querySelector(
      '[data-role="flockctl-cross-session-message-label"]',
    );
    expect(label).toHaveTextContent("Background task update");
    expect(label).not.toHaveTextContent("source: flock-monitor");
    expect(clampOf(container)).not.toBeNull();
    expect(container).toHaveTextContent("stage 2 done");
  });

  it("folds at 80 px, where another session's message of the same height is shown whole", () => {
    withUserMessageScrollHeight(200);
    const text = `[monitor: build | pid 7]\n${"stage done\n".repeat(20)}`;
    const monitor = render(
      <MessageBubble message={fromSender(text, "flock-monitor")} />,
    );
    const clamp = clampOf(monitor.container);
    expect(clamp).toHaveAttribute("data-user-message-clamped", "true");
    expect(
      clamp?.querySelector<HTMLElement>(
        '[data-role="user-message-clamp-content"]',
      )?.parentElement?.style.maxHeight,
    ).toBe("80px");
    monitor.unmount();

    const other = render(
      <MessageBubble message={fromSender(text, "the CI chat")} />,
    );
    expect(clampOf(other.container)).toHaveAttribute(
      "data-user-message-clamped",
      "false",
    );
    expect(
      other.container.querySelector(
        '[data-role="flockctl-cross-session-message-label"]',
      ),
    ).toHaveTextContent("source: the CI chat");
  });
});
