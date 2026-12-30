import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  useChatSessionStore,
  type ChatSession,
} from "@/features/chat/stores/chatSessionStore";
import { renderWithProviders } from "@/test/render";
import * as api from "../api/plugins";
import { PluginChatToolbarToggles } from "../contributions/PluginChatToolbarToggles";
import { PluginMessageActions } from "../contributions/PluginMessageActions";
import { PluginStatusPills } from "../contributions/PluginStatusPills";
import { resetPluginStore, usePluginStore } from "../stores/pluginStore";
import {
  loadPluginStrings,
  samplePlugin,
  sampleSnapshot,
} from "./pluginFixtures";

vi.mock("../api/plugins", async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  setPluginChatEnabled: vi.fn(),
  invokePluginAction: vi.fn(),
}));

const apply = (snapshot: api.PluginHostSnapshot) =>
  act(() => usePluginStore.getState().applySnapshot(snapshot));

const names = () =>
  screen
    .getAllByRole("button")
    .map((button) => button.getAttribute("aria-label"));

/** A second plugin with its own descriptors, to show nothing is hard-wired. */
const otherPlugin = () =>
  samplePlugin({
    id: "other-plugin",
    name: "Other Plugin",
    contributions: {
      chatToolbarToggles: [{ id: "lamp", label: "Lamp switch", icon: "bolt" }],
      messageActions: [{ id: "stamp", label: "Stamp message" }],
      statusPills: [{ id: "lit", label: "Lamp lit" }],
      settings: [],
      commands: [],
      sidebarViews: [],
    },
  });

describe("plugin contributions", () => {
  beforeEach(() => {
    loadPluginStrings();
    vi.clearAllMocks();
    resetPluginStore();
  });

  it("audit_m_2_regression shows account-filtered host context even without a contributed pill", () => {
    const plugin = samplePlugin();
    plugin.contributions.statusPills = [];
    const context = {
      pluginId: plugin.id,
      revision: "one",
      state: "active" as const,
      includedBlocks: 2,
      includedChars: 34,
      withheld: true,
    };
    renderWithProviders(<PluginStatusPills sessionId="chat-1" />);
    apply(
      sampleSnapshot({
        plugins: [plugin],
        contextByChat: { "chat-1": context },
      }),
    );
    expect(
      screen.getByText(/Sample Plugin.*2 blocks, 34 characters.*withheld/),
    ).toBeVisible();
    apply(
      sampleSnapshot({
        plugins: [plugin],
        contextByChat: {
          "chat-1": {
            ...context,
            state: "withheld",
            includedBlocks: 0,
            includedChars: 0,
          },
        },
      }),
    );
    expect(screen.getByText(/Context withheld for this account/)).toBeVisible();
    expect(screen.queryByText(/2 blocks, 34 characters/)).toBeNull();
    apply(sampleSnapshot());
    expect(screen.queryByText(/Context withheld/)).toBeNull();
  });

  it("audit_m_2_control never claims prompt content for an empty or unrelated chat", () => {
    renderWithProviders(<PluginStatusPills sessionId="chat-1" />);
    const empty = {
      pluginId: "sample-plugin",
      revision: "two",
      state: "empty" as const,
      includedBlocks: 0,
      includedChars: 0,
      withheld: false,
    };
    apply(
      sampleSnapshot({
        contextByChat: {
          "chat-1": empty,
          "chat-2": {
            ...empty,
            state: "active",
            includedBlocks: 1,
            includedChars: 7,
          },
        },
      }),
    );
    expect(screen.getByText(/Sample Plugin.*No context yet/)).toBeVisible();
    expect(screen.queryByText(/characters/)).toBeNull();
    apply(sampleSnapshot());
    expect(screen.queryByText(/No context yet/)).toBeNull();
  });

  describe("PluginChatToolbarToggles", () => {
    it("draws one switch per descriptor of each running plugin", () => {
      renderWithProviders(<PluginChatToolbarToggles sessionId="chat-1" />);
      apply(
        sampleSnapshot({
          plugins: [
            samplePlugin(),
            otherPlugin(),
            samplePlugin({
              id: "stopped-plugin",
              status: "crashed",
              contributions: {
                ...samplePlugin().contributions,
                chatToolbarToggles: [{ id: "x", label: "Stopped switch" }],
              },
            }),
          ],
        }),
      );

      expect(
        screen.getByRole("button", { name: "Sample switch" }),
      ).toHaveAttribute("aria-pressed", "true");
      expect(
        screen.getByRole("button", { name: "Lamp switch" }),
      ).toHaveAttribute("aria-pressed", "false");
      expect(
        screen.queryByRole("button", { name: "Stopped switch" }),
      ).not.toBeInTheDocument();
    });

    it("renders nothing when no plugin contributes a switch", () => {
      const { container } = renderWithProviders(
        <PluginChatToolbarToggles sessionId="chat-1" />,
      );
      expect(container).toBeEmptyDOMElement();
    });

    it("turns on only after the host agrees", async () => {
      vi.mocked(api.setPluginChatEnabled).mockResolvedValue(undefined);
      renderWithProviders(<PluginChatToolbarToggles sessionId="chat-2" />);
      apply(sampleSnapshot());

      const toggle = screen.getByRole("button", { name: "Sample switch" });
      expect(toggle).toHaveAttribute("aria-pressed", "false");
      fireEvent.click(toggle);

      expect(api.setPluginChatEnabled).toHaveBeenCalledWith(
        "sample-plugin",
        "chat-2",
        true,
      );
      expect(
        await screen.findByRole("button", {
          name: "Sample switch",
          pressed: true,
        }),
      ).toBeInTheDocument();
    });

    it("stays off and says why when the host refuses", async () => {
      vi.mocked(api.setPluginChatEnabled).mockRejectedValue(
        "The plugin is not granted for this chat",
      );
      renderWithProviders(<PluginChatToolbarToggles sessionId="chat-2" />);
      apply(sampleSnapshot());

      fireEvent.click(screen.getByRole("button", { name: "Sample switch" }));

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "The plugin is not granted for this chat",
      );
      expect(
        screen.getByRole("button", { name: "Sample switch" }),
      ).toHaveAttribute("aria-pressed", "false");
    });
  });

  describe("PluginMessageActions", () => {
    it("offers a running plugin's actions in any chat, by role", () => {
      const { rerender } = renderWithProviders(
        <PluginMessageActions
          sessionId="chat-9"
          messageId="message-1"
          messageRole="assistant"
        />,
      );
      apply(
        sampleSnapshot({
          plugins: [
            samplePlugin(),
            samplePlugin({
              id: "other-plugin",
              contributions: {
                ...otherPlugin().contributions,
                messageActions: [
                  { id: "stamp", label: "Stamp message", requiresChatOn: true },
                ],
              },
            }),
            samplePlugin({
              id: "off-plugin",
              status: "disabled",
              contributions: {
                ...samplePlugin().contributions,
                messageActions: [{ id: "x", label: "Off action" }],
              },
            }),
          ],
          chatEnabled: { "chat-1": ["other-plugin"] },
        }),
      );

      // On for no chat here, and offered. The other one asks to be on.
      expect(names()).toEqual(["Inspect reply"]);
      rerender(
        <PluginMessageActions
          sessionId="chat-1"
          messageId="message-1"
          messageRole="assistant"
        />,
      );
      expect(names()).toEqual(["Inspect reply", "Stamp message"]);
      // "Inspect reply" is declared for the assistant's messages only.
      rerender(
        <PluginMessageActions
          sessionId="chat-1"
          messageId="message-1"
          messageRole="user"
        />,
      );
      expect(names()).toEqual(["Stamp message"]);
    });

    it("offers nothing in a chat a task or a benchmark owns", () => {
      const { sessions } = useChatSessionStore.getState();
      useChatSessionStore.setState({
        sessions: [
          {
            id: "owned-chat",
            title: "Owned",
            executionOwner: { kind: "task", id: "t-1" },
          } as ChatSession,
        ],
      });
      const { container } = renderWithProviders(
        <PluginMessageActions
          sessionId="owned-chat"
          messageId="message-1"
          messageRole="assistant"
        />,
      );
      apply(
        sampleSnapshot({ chatEnabled: { "owned-chat": ["sample-plugin"] } }),
      );
      expect(container).toBeEmptyDOMElement();
      act(() => useChatSessionStore.setState({ sessions }));
    });

    describe("an action that starts and stops", () => {
      const target = {
        pluginId: "sample-plugin",
        actionId: "read",
        sessionId: "chat-9",
        messageId: "message-1",
      };
      const reader = () =>
        samplePlugin({
          contributions: {
            ...samplePlugin().contributions,
            messageActions: [
              {
                id: "read",
                label: "Read aloud",
                icon: "volume",
                activeLabel: "Stop reading aloud",
                activeIcon: "stop",
              },
            ],
          },
        });
      const shows = (
        ...states: Partial<api.PluginActiveMessageAction>[]
      ): void =>
        apply(
          sampleSnapshot({
            plugins: [reader()],
            chatEnabled: {},
            messageActionStates: states.map((state) => ({
              ...target,
              generation: 17,
              active: true,
              ...state,
            })),
          }),
        );
      const draw = (onlyActive = false) =>
        renderWithProviders(
          <PluginMessageActions
            sessionId="chat-9"
            messageId="message-1"
            messageRole="assistant"
            onlyActive={onlyActive}
          />,
        );

      it("is one button in every state, and keeps the focus", async () => {
        vi.mocked(api.invokePluginAction).mockResolvedValue(null);
        draw();
        shows();
        const button = screen.getByRole("button", { name: "Read aloud" });
        expect(button).not.toHaveAttribute("title");
        button.focus();
        fireEvent.click(button);
        expect(api.invokePluginAction).toHaveBeenLastCalledWith({
          ...target,
          on: true,
        });
        expect(button).toHaveAttribute("aria-busy", "true");
        expect(button).toBeEnabled();
        // A second click while it starts asks for nothing.
        fireEvent.click(button);
        expect(api.invokePluginAction).toHaveBeenCalledTimes(1);

        // The host has not said that it runs, so no stop is offered yet.
        await waitFor(() => expect(button).not.toHaveAttribute("aria-busy"));
        expect(names()).toEqual(["Read aloud"]);
        shows({});
        expect(names()).toEqual(["Stop reading aloud"]);
        expect(screen.getByRole("button")).toBe(button);
        expect(button).toHaveFocus();
        expect(button).toHaveClass("rounded-full");

        fireEvent.click(button);
        expect(api.invokePluginAction).toHaveBeenLastCalledWith({
          ...target,
          on: false,
          generation: 17,
        });
        await waitFor(() => expect(button).not.toHaveAttribute("aria-busy"));
        shows();
        expect(names()).toEqual(["Read aloud"]);
        expect(screen.getByRole("button")).toBe(button);
        expect(button).toHaveFocus();
      });

      it("stops while its start is open and the plugin is busy", () => {
        vi.mocked(api.invokePluginAction).mockReturnValue(
          new Promise(() => undefined),
        );
        draw();
        shows();
        fireEvent.click(screen.getByRole("button"));
        act(() =>
          usePluginStore.setState({ pending: { "sample-plugin": "command" } }),
        );
        shows({ generation: 17 });
        fireEvent.click(screen.getByRole("button"));
        expect(api.invokePluginAction).toHaveBeenLastCalledWith({
          ...target,
          on: false,
          generation: 17,
        });
        expect(screen.getByRole("button")).toHaveAttribute("aria-busy", "true");

        // Another run took its place, and the first stop is not answered. The
        // next click means the run that is shown now.
        shows({ generation: 18 });
        expect(screen.getByRole("button")).not.toHaveAttribute("aria-busy");
        fireEvent.click(screen.getByRole("button"));
        expect(api.invokePluginAction).toHaveBeenLastCalledWith({
          ...target,
          on: false,
          generation: 18,
        });
        expect(api.invokePluginAction).toHaveBeenCalledTimes(3);
      });

      it("says why it failed, by the button that failed", async () => {
        draw();
        shows({ active: false, error: "The engine stopped" });
        expect(names()).toEqual(["Read aloud"]);
        expect(screen.getByRole("alert")).toHaveTextContent(
          "The engine stopped",
        );
        shows({});
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();

        vi.mocked(api.invokePluginAction).mockRejectedValue("Not now");
        fireEvent.click(screen.getByRole("button"));
        expect(await screen.findByRole("alert")).toHaveTextContent("Not now");
        expect(names()).toEqual(["Stop reading aloud"]);
        shows();
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      });

      it("shows of a reply that still arrives only what runs", () => {
        const { container } = draw(true);
        shows();
        expect(container).toBeEmptyDOMElement();
        shows({ active: false, error: "The engine stopped" });
        expect(container).toBeEmptyDOMElement();
        shows({});
        expect(names()).toEqual(["Stop reading aloud"]);
        shows({ messageId: "message-2" }, { sessionId: "chat-2" });
        expect(container).toBeEmptyDOMElement();
      });
    });

    it("asks the host to run the action and shows a refusal by its message", async () => {
      vi.mocked(api.invokePluginAction).mockRejectedValue(undefined);
      renderWithProviders(
        <>
          <PluginMessageActions
            sessionId="chat-1"
            messageId="message-1"
            messageRole="assistant"
          />
          <PluginMessageActions
            sessionId="chat-1"
            messageId="message-2"
            messageRole="assistant"
          />
        </>,
      );
      apply(sampleSnapshot());

      fireEvent.click(
        screen.getAllByRole("button", { name: "Inspect reply" })[0],
      );

      expect(api.invokePluginAction).toHaveBeenCalledWith({
        pluginId: "sample-plugin",
        actionId: "inspect",
        sessionId: "chat-1",
        messageId: "message-1",
      });
      const alerts = await screen.findAllByRole("alert");
      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toHaveTextContent("Did not run");
    });
  });

  describe("PluginStatusPills", () => {
    it("shows a declared pill of a plugin that is on for the chat", () => {
      renderWithProviders(<PluginStatusPills sessionId="chat-1" />);
      apply(
        sampleSnapshot({
          statusPills: [
            { pluginId: "sample-plugin", pillId: "busy", sessionId: "chat-1" },
            {
              pluginId: "sample-plugin",
              pillId: "busy",
              sessionId: "chat-2",
              text: "Elsewhere",
            },
          ],
        }),
      );

      expect(screen.getByText("Sample busy")).toBeInTheDocument();
      expect(screen.queryByText("Elsewhere")).not.toBeInTheDocument();
    });

    it("prefers the text the plugin is showing now", () => {
      renderWithProviders(<PluginStatusPills sessionId="chat-1" />);
      apply(
        sampleSnapshot({
          statusPills: [
            {
              pluginId: "sample-plugin",
              pillId: "busy",
              sessionId: "chat-1",
              text: "3 left",
            },
          ],
        }),
      );
      expect(screen.getByText("3 left")).toBeInTheDocument();
    });

    it("draws no pill the manifest does not declare or a stopped plugin sends", () => {
      const { container } = renderWithProviders(
        <PluginStatusPills sessionId="chat-1" />,
      );
      apply(
        sampleSnapshot({
          statusPills: [
            {
              pluginId: "sample-plugin",
              pillId: "undeclared",
              sessionId: "chat-1",
              text: "Sneaky",
            },
            { pluginId: "unknown-plugin", pillId: "busy", sessionId: "chat-1" },
          ],
        }),
      );
      expect(container).toBeEmptyDOMElement();

      apply(
        sampleSnapshot({
          plugins: [samplePlugin({ status: "crashed" })],
          statusPills: [
            { pluginId: "sample-plugin", pillId: "busy", sessionId: "chat-1" },
          ],
        }),
      );
      expect(container).toBeEmptyDOMElement();
    });
  });
});
