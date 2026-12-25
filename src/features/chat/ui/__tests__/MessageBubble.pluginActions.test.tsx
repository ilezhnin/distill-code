import { act, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createTranscriptRowStateRegistry,
  TranscriptRowStateProvider,
} from "@/features/chat/transcript/row-state";
import {
  loadPluginStrings,
  samplePlugin,
  sampleSnapshot,
} from "@/features/plugins/__tests__/pluginFixtures";
import type { PluginActiveMessageAction } from "@/features/plugins/api/plugins";
import {
  resetPluginStore,
  usePluginStore,
} from "@/features/plugins/stores/pluginStore";
import type { Message } from "@/shared/types/messages";
import { renderWithProviders } from "@/test/render";
import { MessageBubble } from "../MessageBubble";

const reply: Message = {
  id: "reply-1:answer",
  role: "assistant",
  created: 0,
  content: [{ type: "text", text: "An answer" }],
};

/** The host's word on the action, by the id of the turn. */
const shows = (...states: Partial<PluginActiveMessageAction>[]) =>
  act(() =>
    usePluginStore.getState().applySnapshot(
      sampleSnapshot({
        plugins: [
          samplePlugin({
            contributions: {
              ...samplePlugin().contributions,
              messageActions: [
                {
                  id: "read",
                  label: "Read aloud",
                  activeLabel: "Stop reading aloud",
                },
              ],
            },
          }),
        ],
        chatEnabled: {},
        messageActionStates: states.map((state) => ({
          pluginId: "sample-plugin",
          actionId: "read",
          sessionId: "chat-1",
          messageId: "reply-1",
          generation: 17,
          active: true,
          ...state,
        })),
      }),
    ),
  );

function draw(isStreaming: boolean) {
  const registry = createTranscriptRowStateRegistry();
  const bubble = (streaming: boolean) => (
    <TranscriptRowStateProvider
      registry={registry}
      sessionId="chat-1"
      rowId="row-1"
    >
      <MessageBubble
        message={reply}
        actionMessageId="reply-1"
        isStreaming={streaming}
        onRetryMessage={vi.fn()}
      />
    </TranscriptRowStateProvider>
  );
  const view = renderWithProviders(bubble(isStreaming));
  return {
    settle: () => view.rerender(bubble(false)),
    bar: () =>
      view.container.querySelector<HTMLElement>(
        '[data-role="message-actions"]',
      ),
  };
}

describe("a message's bar while a plugin's action runs", () => {
  beforeEach(() => {
    loadPluginStrings();
    resetPluginStore();
  });
  afterEach(() => resetPluginStore());

  it("stays in sight without a hover, by the id of the turn", () => {
    const { bar } = draw(false);
    shows();
    expect(bar()).toHaveClass("opacity-0");
    // The bubble's own id is another one: it draws a part of the turn.
    shows({ messageId: reply.id });
    expect(bar()).toHaveClass("opacity-0");
    shows({});
    expect(bar()).toHaveClass("opacity-100");
    expect(bar()).not.toHaveClass("opacity-0");
    shows({ active: false, error: "The engine stopped" });
    expect(bar()).toHaveClass("opacity-100");
    shows();
    expect(bar()).toHaveClass("opacity-0");
  });

  it("offers only the stop while the reply still arrives", () => {
    const { bar, settle } = draw(true);
    shows();
    expect(bar()).toBeNull();
    shows({});
    const shown = bar() as HTMLElement;
    expect(shown).toHaveClass("opacity-100");
    const stop = within(shown).getByRole("button");
    expect(stop).toHaveAccessibleName("Stop reading aloud");

    // The reply is done: the rest comes, and the button keeps the focus.
    stop.focus();
    settle();
    expect(within(shown).getAllByRole("button").length).toBeGreaterThan(1);
    expect(screen.getByRole("button", { name: "Stop reading aloud" })).toBe(
      stop,
    );
    expect(stop).toHaveFocus();
  });
});
