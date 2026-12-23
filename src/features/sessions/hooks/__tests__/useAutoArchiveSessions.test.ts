import { beforeEach, describe, expect, it, vi } from "vitest";
import { useChatStore } from "@/features/chat/stores/chatStore";
import type { ChatSession } from "@/features/chat/stores/chatSessionStore";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { setAutoArchiveAfter } from "@/features/settings/lib/autoArchivePreference";
import {
  type RevalidateAutoArchive,
  runAutoArchiveSweep,
} from "../useAutoArchiveSessions";

const mocks = vi.hoisted(() => ({
  getSessionInfo: vi.fn(),
  loadAllSessions: vi.fn(),
  sessionIdsWithTerminals: new Set<string>(),
}));

vi.mock("@/shared/api/acp", () => ({
  acpGetSessionInfo: (...args: unknown[]) => mocks.getSessionInfo(...args),
}));

vi.mock("@/features/terminal/lib/terminalSessionManager", () => ({
  getChatSessionIdsWithTerminals: () => mocks.sessionIdsWithTerminals,
}));

vi.mock("@/features/chat/lib/sessionWorkspaceCleanup", () => ({
  loadAllSessionsForWorkspaceCleanup: (...args: unknown[]) =>
    mocks.loadAllSessions(...args),
}));

function session(id: string, updatedAt = "2026-01-01T00:00:00.000Z") {
  return {
    id,
    title: id,
    createdAt: updatedAt,
    updatedAt,
    lastMessageAt: updatedAt,
    messageCount: 1,
  } satisfies ChatSession;
}

function resetStores() {
  useChatSessionStore.setState({
    sessions: [],
    activeSessionId: null,
    archiveMutationBySessionId: {},
  });
  useChatStore.setState({
    queuedMessageBySession: {},
    draftsBySession: {},
    nonEmptyDraftSessionIds: new Set(),
    skillDraftsBySession: {},
    draftAttachmentsBySession: {},
    hasHydratedMessageQueues: true,
  });
}

describe("runAutoArchiveSweep", () => {
  beforeEach(() => {
    localStorage.clear();
    resetStores();
    setAutoArchiveAfter("7-days");
    mocks.getSessionInfo
      .mockReset()
      .mockImplementation((sessionId: string) => ({
        sessionId,
        title: sessionId,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        lastMessageAt: "2026-01-01T00:00:00.000Z",
        archivedAt: null,
        archiveEventCursor: 1,
        messageCount: 1,
        userSetName: false,
      }));
    mocks.loadAllSessions.mockReset();
    mocks.sessionIdsWithTerminals = new Set();
  });

  it("waits for persisted message queues to hydrate", async () => {
    const stale = session("stale");
    mocks.loadAllSessions.mockResolvedValue([stale]);
    useChatStore.setState({ hasHydratedMessageQueues: false });
    const archiveSession = vi.fn();

    await runAutoArchiveSweep({ archiveSession });

    expect(archiveSession).not.toHaveBeenCalled();
  });

  it("stops before later mutations when the user disables the setting", async () => {
    const first = session("first");
    const second = session("second");
    mocks.loadAllSessions.mockResolvedValue([first, second]);
    const archiveSession = vi.fn(async (candidate: ChatSession) => {
      if (candidate.id === "first") setAutoArchiveAfter("never");
      return { ok: true };
    });

    await runAutoArchiveSweep({ archiveSession });

    expect(archiveSession).toHaveBeenCalledTimes(1);
    expect(archiveSession).toHaveBeenCalledWith(
      expect.objectContaining({ id: "first" }),
      expect.any(Function),
    );
  });

  it("provides a final guard for changes while the archive transaction waits", async () => {
    const stale = session("stale");
    mocks.loadAllSessions.mockResolvedValue([stale]);
    const archiveSession = vi.fn(
      async (_candidate: ChatSession, revalidate: RevalidateAutoArchive) => {
        useChatSessionStore.setState({ activeSessionId: "stale" });
        expect(await revalidate()).toBe(false);
        return { ok: false };
      },
    );

    await runAutoArchiveSweep({ archiveSession });

    expect(archiveSession).toHaveBeenCalledTimes(1);
  });

  it("defers a changed host observation and reevaluates it on the next sweep", async () => {
    const stale = session("stale");
    mocks.loadAllSessions.mockResolvedValue([stale]);
    const initial = mocks.getSessionInfo("stale");
    const latest = {
      ...initial,
      updatedAt: "2026-01-02T00:00:00.000Z",
      archiveEventCursor: 2,
    };
    mocks.getSessionInfo
      .mockResolvedValueOnce(initial)
      .mockResolvedValue(latest);
    const archiveSession = vi.fn(
      async (_: ChatSession, check: RevalidateAutoArchive) => ({
        ok: !!(await check()),
      }),
    );

    await runAutoArchiveSweep({ archiveSession });
    await expect(archiveSession.mock.results[0]?.value).resolves.toEqual({
      ok: false,
    });

    await runAutoArchiveSweep({ archiveSession });
    await expect(archiveSession.mock.results[1]?.value).resolves.toEqual({
      ok: true,
    });
  });

  it("skips a candidate with newer local activity than the refreshed backend row", async () => {
    const stale = session("stale");
    mocks.loadAllSessions.mockResolvedValue([stale]);
    useChatSessionStore.setState({
      sessions: [
        session("stale", new Date(Date.now() - 60 * 60 * 1000).toISOString()),
      ],
    });
    const archiveSession = vi.fn();

    await runAutoArchiveSweep({ archiveSession });

    expect(archiveSession).not.toHaveBeenCalled();
  });

  it.each([
    [
      "a running session",
      () => {
        useChatStore.getState().setChatState("stale", "streaming");
        return {};
      },
    ],
    ["composer text", () => ({ nonEmptyDraftSessionIds: new Set(["stale"]) })],
    [
      "queued message",
      () => ({
        queuedMessageBySession: { stale: [{}] },
      }),
    ],
    ["skill draft", () => ({ skillDraftsBySession: { stale: [{}] } })],
    [
      "draft attachment",
      () => ({ draftAttachmentsBySession: { stale: [{}] } }),
    ],
    [
      "a live terminal",
      () => {
        // A shell nobody can see is a process nobody can stop: an idle chat
        // whose terminal still runs a dev server stays out of the sweep.
        mocks.sessionIdsWithTerminals = new Set(["stale"]);
        return {};
      },
    ],
  ])("preserves %s", async (_label, unsafeState) => {
    const stale = session("stale");
    mocks.loadAllSessions.mockResolvedValue([stale]);
    useChatStore.setState(unsafeState() as never);
    const archiveSession = vi.fn();

    await runAutoArchiveSweep({ archiveSession });

    expect(archiveSession).not.toHaveBeenCalled();
  });
});
