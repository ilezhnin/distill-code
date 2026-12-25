import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import {
  confirmArchivedScratch,
  onScratchRelease,
} from "@/features/conductor/scratchRecovery";
import { parseHarnessAgent } from "@/shared/api/harnessAgents";
import { ArchivedChatsSection } from "../ArchivedChatsSection";

vi.mock("@/features/conductor/sessionScratch", () => ({
  scratchAvailable: () => true,
}));
vi.mock("@/features/conductor/scratchRecovery", () => ({
  onScratchRelease: vi.fn(() => () => {}),
  archivedScratch: async (sessionId: string) => ({
    sessionId,
    generation: "original",
  }),
  confirmArchivedScratch: vi.fn(async () => ({ status: "completed" })),
}));
vi.mock("@/features/projects/api/projects", async (original) => ({
  ...(await original<typeof import("@/features/projects/api/projects")>()),
  listProjects: async () => [],
  listArchivedProjects: async () => [],
}));

async function openCleanup() {
  vi.clearAllMocks();
  const user = userEvent.setup();
  useChatSessionStore.setState({
    sessions: [
      {
        id: "chat",
        title: "Example chat",
        archivedAt: "2026-01-02",
        createdAt: "2026-01-01",
        updatedAt: "2026-01-01",
        messageCount: 3,
      },
    ],
  });
  render(<ArchivedChatsSection />);
  const clear = await screen.findByRole("button", {
    name: "Clear temporary files",
  });
  await user.click(clear);
  expect(await screen.findByRole("dialog")).toHaveTextContent("Example chat");
  return { user, clear };
}

it("requires explicit confirmation and retries the selected archived generation", async () => {
  const { user, clear } = await openCleanup();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(confirmArchivedScratch).not.toHaveBeenCalled();
  await user.click(clear);
  vi.mocked(confirmArchivedScratch).mockResolvedValueOnce({
    status: "deferred",
    reason: "locked",
    files: 0,
    bytes: 0,
  });
  await user.click(await screen.findByRole("button", { name: "Delete" }));
  expect(confirmArchivedScratch).toHaveBeenCalledExactlyOnceWith({
    sessionId: "chat",
    generation: "original",
  });
  expect(await screen.findByRole("dialog")).toHaveTextContent(
    "Cleanup is pending",
  );
  await user.click(await screen.findByRole("button", { name: "Retry" }));
  expect(confirmArchivedScratch).toHaveBeenCalledTimes(2);
  expect(confirmArchivedScratch).toHaveBeenLastCalledWith({
    sessionId: "chat",
    generation: "original",
  });
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("closes the retry dialog only when that generation finishes in the background", async () => {
  const { user } = await openCleanup();
  vi.mocked(confirmArchivedScratch).mockResolvedValueOnce({
    status: "deferred",
    reason: "locked",
    files: 0,
    bytes: 0,
  });
  await user.click(screen.getByRole("button", { name: "Delete" }));
  await screen.findByRole("button", { name: "Retry" });
  const notify = vi.mocked(onScratchRelease).mock.lastCall?.[0];
  act(() => notify?.({ sessionId: "chat", generation: "other" }, "completed"));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  act(() =>
    notify?.({ sessionId: "chat", generation: "original" }, "completed"),
  );
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(confirmArchivedScratch).toHaveBeenCalledTimes(1);
});

it("offers no temporary files for an agent that worked in another chat's session", async () => {
  useChatSessionStore.setState({
    sessions: [
      {
        id: "agent",
        title: "Draw the lanterns",
        archivedAt: "2026-01-02",
        createdAt: "2026-01-01",
        updatedAt: "2026-01-01",
        messageCount: 3,
        harnessAgent: parseHarnessAgent({
          rootSessionId: "chat",
          parentSessionId: "chat",
          agentId: "a1",
          state: "completed",
        }),
      },
    ],
  });
  render(<ArchivedChatsSection />);
  expect(await screen.findByText("Draw the lanterns")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Restore" })).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Clear temporary files" }),
  ).toBeNull();
});
