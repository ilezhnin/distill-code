import { act, fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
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
    it("offers actions of plugins that are on for the chat, by role", () => {
      renderWithProviders(
        <PluginMessageActions
          sessionId="chat-1"
          messageId="message-1"
          messageRole="user"
        />,
      );
      apply(
        sampleSnapshot({
          plugins: [samplePlugin(), otherPlugin()],
          chatEnabled: { "chat-1": ["sample-plugin", "other-plugin"] },
        }),
      );

      // "Inspect reply" is declared for the assistant's messages only.
      expect(
        screen.queryByRole("button", { name: "Inspect reply" }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Stamp message" }),
      ).toBeInTheDocument();
    });

    it("offers nothing from a plugin that is off for the chat", () => {
      const { container } = renderWithProviders(
        <PluginMessageActions
          sessionId="chat-9"
          messageId="message-1"
          messageRole="assistant"
        />,
      );
      apply(sampleSnapshot());
      expect(container).toBeEmptyDOMElement();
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
