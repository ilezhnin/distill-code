import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AcpSessionInfo } from "@/shared/api/acp";
import { workspaceAttachmentIdForPath } from "@/features/chat/lib/workspaceAttachments";
import { targetFromAgentModelSelection } from "@/features/chat/lib/sessionExecutionTarget";
import {
  CHAT_WORKSPACE_METADATA_CHANGED_EVENT,
  CHAT_WORKSPACE_METADATA_STORAGE_KEY,
  type PersistedChatWorkspaceMetadata,
} from "../workspaceAttachmentPersistence";
import {
  type ChatSession,
  getVisibleSessions,
  useChatSessionStore,
} from "../chatSessionStore";
import { useChatStore } from "../chatStore";
import {
  isProtectedExecutionSession,
  isBenchmarkExecutionSession,
} from "../../lib/executionOwnership";
import {
  isNestedExecutorSession,
  nestedExecutorSessionIdSet,
} from "@/features/conductor/sessionVisibility";
import type { SessionNode } from "@/features/conductor/types";
import { filterSessionsByScope } from "@/features/sessions/lib/sessionListFilters";
import { parseHarnessAgent } from "@/shared/api/harnessAgents";

const mocks = vi.hoisted(() => ({
  acpCreateSession: vi.fn(),
  acpListSessionsPage: vi.fn(),
  archiveSession: vi.fn(),
  archiveSessionIfUnchanged: vi.fn(),
  checkAllProviderStatus: vi.fn(),
  unarchiveSession: vi.fn(),
}));

vi.mock("@/shared/api/acp", () => ({
  acpCreateSession: (...args: unknown[]) => mocks.acpCreateSession(...args),
  acpListSessionsPage: (...args: unknown[]) =>
    mocks.acpListSessionsPage(...args),
}));

vi.mock("@/features/providers/api/credentials", () => ({
  checkAllProviderStatus: (...args: unknown[]) =>
    mocks.checkAllProviderStatus(...args),
}));

vi.mock("@/shared/api/acpApi", () => ({
  archiveSession: (...args: unknown[]) => mocks.archiveSession(...args),
  archiveSessionIfUnchanged: (...args: unknown[]) =>
    mocks.archiveSessionIfUnchanged(...args),
  unarchiveSession: (...args: unknown[]) => mocks.unarchiveSession(...args),
  renameSession: vi.fn().mockResolvedValue(undefined),
  updateSessionProject: vi.fn().mockResolvedValue(undefined),
}));

function resetStore() {
  useChatSessionStore.setState({
    sessions: [],
    activeSessionId: null,
    isLoading: false,
    isLoadingMoreSessions: false,
    hasHydratedSessions: false,
    hasStartedSessionPaging: false,
    sessionPageCursor: null,
    hasMoreSessions: false,
    hasMoreActiveSessions: false,
    isRightRailOpen: false,
    activeWorkspaceBySession: {},
    archiveMutationBySessionId: {},
  });
}

function makeSession(overrides: Partial<ChatSession> = {}): ChatSession {
  return {
    id: "session-1",
    title: "Test Session",
    createdAt: "2026-04-01T00:00:00.000Z",
    updatedAt: "2026-04-01T00:00:00.000Z",
    messageCount: 0,
    ...overrides,
  };
}

function seedSession(overrides: Partial<ChatSession> = {}): ChatSession {
  const session = makeSession(overrides);
  useChatSessionStore.setState((state) => ({
    sessions: [session, ...state.sessions],
  }));
  return session;
}

function makeAcpSession(
  overrides: Partial<AcpSessionInfo> & { sessionId: string },
): AcpSessionInfo {
  const { sessionId, ...rest } = overrides;
  return {
    sessionId,
    title: "ACP Session",
    updatedAt: "2026-04-01T00:00:00.000Z",
    createdAt: "2026-04-01T00:00:00.000Z",
    lastMessageAt: null,
    archivedAt: null,
    userSetName: false,
    messageCount: 1,
    subtitle: null,
    workingDir: null,
    projectId: null,
    providerId: null,
    modelId: null,
    personaId: null,
    ...rest,
  };
}

function mockPage(
  sessions: AcpSessionInfo[] = [],
  nextCursor: string | null = null,
  activeComplete?: boolean,
) {
  return { sessions, nextCursor, activeComplete };
}

function readPersistedWorkspaceMetadata(): Record<
  string,
  PersistedChatWorkspaceMetadata
> {
  return JSON.parse(
    window.localStorage.getItem(CHAT_WORKSPACE_METADATA_STORAGE_KEY) ?? "{}",
  );
}

function createDeferredPromise<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("chatSessionStore", () => {
  beforeEach(() => {
    window.localStorage.removeItem("flock:right-rail-open");
    window.localStorage.removeItem("flock:context-panel-open");
    window.localStorage.removeItem(CHAT_WORKSPACE_METADATA_STORAGE_KEY);
    window.localStorage.removeItem("flock:unread-sessions");
    useChatStore.setState({ sessionStateById: {} });
    resetStore();
    vi.clearAllMocks();
    mocks.archiveSession.mockResolvedValue(undefined);
    mocks.checkAllProviderStatus.mockResolvedValue([]);
    mocks.unarchiveSession.mockResolvedValue(undefined);
  });

  describe("visible application tasks", () => {
    it("shows started application tasks alongside ordinary chats while research and blank rows remain hidden", () => {
      const sessions = [
        makeSession({
          id: "fictional-task",
          messageCount: 2,
          executionOwner: { kind: "task", id: "task:fictional-binding" },
        }),
        makeSession({
          id: "fictional-benchmark",
          messageCount: 2,
          executionOwner: {
            kind: "benchmark",
            id: "benchmark:fictional-binding",
          },
        }),
        makeSession({ id: "fictional-ordinary", messageCount: 1 }),
        makeSession({ id: "fictional-empty" }),
        makeSession({
          id: "fictional-empty-task",
          executionOwner: { kind: "task", id: "task:fictional-empty-binding" },
        }),
        makeSession({ id: "fictional-local-turn" }),
        makeSession({
          id: "fictional-saved-draft",
          targetAgentDraftSaved: true,
        }),
      ];
      expect(
        getVisibleSessions(sessions, {
          "fictional-local-turn": 1,
          "fictional-benchmark": 1,
        }).map((session) => session.id),
      ).toEqual([
        "fictional-task",
        "fictional-ordinary",
        "fictional-local-turn",
        "fictional-saved-draft",
      ]);
    });

    it("keeps a cold-hydrated native application task visible and protected without a local transcript", async () => {
      mocks.acpListSessionsPage.mockResolvedValue(
        mockPage([
          makeAcpSession({
            sessionId: "fictional-cold-task",
            messageCount: 2,
            executionOwner: { kind: "task", id: "task:fictional-cold-binding" },
          }),
          makeAcpSession({
            sessionId: "fictional-cold-benchmark",
            messageCount: 2,
            executionOwner: {
              kind: "benchmark",
              id: "benchmark:fictional-cold-binding",
            },
          }),
          makeAcpSession({
            sessionId: "fictional-cold-empty",
            messageCount: 0,
          }),
        ]),
      );
      await useChatSessionStore.getState().loadSessions();
      const store = useChatSessionStore.getState();
      expect(store.hasHydratedSessions).toBe(true);
      expect(
        getVisibleSessions(store.sessions, {}).map((session) => session.id),
      ).toEqual(["fictional-cold-task"]);
      expect(store.getSession("fictional-cold-task")?.executionOwner).toEqual({
        kind: "task",
        id: "task:fictional-cold-binding",
      });
      expect(isProtectedExecutionSession("fictional-cold-task")).toBe(true);
      expect(isBenchmarkExecutionSession("fictional-cold-task")).toBe(false);
      expect(isProtectedExecutionSession("fictional-cold-benchmark")).toBe(
        true,
      );
      expect(isProtectedExecutionSession("fictional-cold-empty")).toBe(false);
    });

    it("preserves active and archived scope filtering for visible application tasks", () => {
      const sessions = [
        makeSession({
          id: "fictional-active-task",
          messageCount: 2,
          executionOwner: { kind: "task", id: "task:fictional-active-binding" },
        }),
        makeSession({
          id: "fictional-archived-task",
          messageCount: 2,
          archivedAt: "2026-04-01T00:00:00Z",
          executionOwner: {
            kind: "task",
            id: "task:fictional-archived-binding",
          },
        }),
        makeSession({
          id: "fictional-archived-benchmark",
          messageCount: 2,
          archivedAt: "2026-04-01T00:00:00Z",
          executionOwner: {
            kind: "benchmark",
            id: "benchmark:fictional-archived-binding",
          },
        }),
      ];
      const visible = getVisibleSessions(sessions, {});
      expect(
        filterSessionsByScope(visible, "active").map((session) => session.id),
      ).toEqual(["fictional-active-task"]);
      expect(
        filterSessionsByScope(visible, "archived").map((session) => session.id),
      ).toEqual(["fictional-archived-task"]);
    });

    it("keeps application-owned wave children hidden by the existing nested executor filter including draft aliases", () => {
      const nodes: Record<string, SessionNode> = {
        "fictional-child-draft": {
          sessionId: "fictional-child-draft",
          projectId: "fictional-project",
          role: "worker",
          managedBy: "wave",
          parentSessionId: "fictional-conductor",
          rootConductorId: "fictional-conductor",
          runId: "fictional-wave-key",
          harnessId: "fixture-provider",
          displayName: "Fictional worker",
          status: "completed",
        },
      };
      const sessions = [
        makeSession({
          id: "fictional-standalone-task",
          messageCount: 2,
          executionOwner: {
            kind: "task",
            id: "task:fictional-standalone-binding",
          },
        }),
        makeSession({
          id: "fictional-native-child",
          clientSessionId: "fictional-child-draft",
          messageCount: 2,
          executionOwner: { kind: "task", id: "task:fictional-child-binding" },
        }),
        makeSession({ id: "fictional-conductor", messageCount: 1 }),
      ];
      const started = getVisibleSessions(sessions, {});
      expect(started.map((session) => session.id)).toContain(
        "fictional-native-child",
      );
      const nested = nestedExecutorSessionIdSet(nodes);
      expect(
        started
          .filter((session) => !isNestedExecutorSession(session, nested))
          .map((session) => session.id),
      ).toEqual(["fictional-standalone-task", "fictional-conductor"]);
    });
  });

  describe("removeSession", () => {
    it("takes the chats of the agents under it along, at every depth", () => {
      const row = (id: string, parentSessionId?: string): ChatSession => ({
        id,
        title: id,
        createdAt: "2026-12-24T20:00:00.000Z",
        updatedAt: "2026-12-24T20:00:00.000Z",
        messageCount: 1,
        harnessAgent:
          parentSessionId === undefined
            ? undefined
            : parseHarnessAgent({
                rootSessionId: "chat",
                parentSessionId,
                agentId: `${id}-agent`,
                state: "running",
              }),
      });
      useChatSessionStore.setState({
        sessions: [
          row("helper", "lead"),
          row("chat"),
          row("lead", "chat"),
          row("other-lead", "chat"),
          row("another-chat"),
        ],
        activeSessionId: "helper",
      });
      const ids = () =>
        useChatSessionStore.getState().sessions.map((session) => session.id);

      useChatSessionStore.getState().removeSession("lead");
      expect(ids()).toEqual(["chat", "other-lead", "another-chat"]);
      expect(useChatSessionStore.getState().activeSessionId).toBeNull();

      useChatSessionStore.getState().removeSession("chat");
      expect(ids()).toEqual(["another-chat"]);
    });
  });

  describe("archiveSession", () => {
    it("rolls back a refused automatic archive while preserving concurrent session changes", async () => {
      seedSession({ id: "session-1" });
      const store = useChatSessionStore.getState();
      const session = store.getSession("session-1");
      if (!session) throw new Error("Missing session fixture");
      const observed = {
        createdAt: session.createdAt,
        updatedAt: session.updatedAt,
        lastMessageAt: null,
        messageCount: session.messageCount,
        eventCursor: 1,
      };
      mocks.archiveSessionIfUnchanged.mockImplementationOnce(async () => {
        store.patchSession(session.id, { title: "New activity" });
        return false;
      });

      await expect(
        store.archiveSession(session.id, session, observed),
      ).resolves.toBe(false);
      expect(mocks.archiveSessionIfUnchanged).toHaveBeenCalledWith(
        session.id,
        observed,
      );
      expect(mocks.archiveSession).not.toHaveBeenCalled();
      const state = useChatSessionStore.getState();
      expect(state.getSession(session.id)?.title).toBe("New activity");
      expect(state.getSession(session.id)?.archivedAt).toBeUndefined();
      expect(state.archiveMutationBySessionId[session.id]).toBeUndefined();
    });

    it("rolls back to the backend-known archived state when overlapping unarchive and archive both fail", async () => {
      const priorArchivedAt = "2026-03-15T00:00:00.000Z";
      const unarchive = createDeferredPromise<void>();
      const archive = createDeferredPromise<void>();
      seedSession({ id: "session-1", archivedAt: priorArchivedAt });
      mocks.unarchiveSession.mockReturnValueOnce(unarchive.promise);
      mocks.archiveSession.mockReturnValueOnce(archive.promise);

      const unarchivePromise = useChatSessionStore
        .getState()
        .unarchiveSession("session-1");
      const archivePromise = useChatSessionStore
        .getState()
        .archiveSession("session-1");

      unarchive.reject(new Error("unarchive failed"));
      await expect(unarchivePromise).rejects.toThrow("unarchive failed");
      archive.reject(new Error("archive failed"));
      await expect(archivePromise).rejects.toThrow("archive failed");

      expect(
        useChatSessionStore.getState().getSession("session-1")?.archivedAt,
      ).toBe(priorArchivedAt);
    });
  });

  describe("unarchiveSession", () => {
    it("uses an older successful archive as rollback base when a newer unarchive fails", async () => {
      const archive = createDeferredPromise<void>();
      const unarchive = createDeferredPromise<void>();
      seedSession({ id: "session-1" });
      mocks.archiveSession.mockReturnValueOnce(archive.promise);
      mocks.unarchiveSession.mockReturnValueOnce(unarchive.promise);

      const archivePromise = useChatSessionStore
        .getState()
        .archiveSession("session-1");
      const archivedAt = useChatSessionStore
        .getState()
        .getSession("session-1")?.archivedAt;
      const unarchivePromise = useChatSessionStore
        .getState()
        .unarchiveSession("session-1");

      archive.resolve(undefined);
      await archivePromise;
      unarchive.reject(new Error("unarchive failed"));
      await expect(unarchivePromise).rejects.toThrow("unarchive failed");

      expect(
        useChatSessionStore.getState().getSession("session-1")?.archivedAt,
      ).toBe(archivedAt);
    });
  });

  describe("createSession", () => {
    it("promotes a pending draft session to the real ACP session id", () => {
      seedSession({
        id: "local-session",
        title: "New Chat",
        projectId: "project-1",
        executionTarget: {
          harnessId: "claude-acp",
          modelProviderId: "claude-acp",
        },
        workingDir: "/tmp/project",
        creationState: "pending",
      });
      useChatSessionStore.setState({
        activeSessionId: "local-session",
        activeWorkspaceBySession: {
          "local-session": { path: "/tmp/project", branch: "main" },
        },
      });

      useChatSessionStore
        .getState()
        .promoteDraftSession("local-session", "acp-session", {
          executionTarget: targetFromAgentModelSelection("claude-acp", {
            modelProviderId: "claude-acp",
            modelId: "gpt-4.1",
            modelName: "GPT-4.1",
          }),
        });

      const state = useChatSessionStore.getState();
      expect(state.getSession("local-session")).toBeUndefined();
      expect(state.getSession("acp-session")).toMatchObject({
        id: "acp-session",
        executionTarget: {
          modelId: "gpt-4.1",
          modelName: "GPT-4.1",
        },
        creationState: undefined,
        creationError: undefined,
      });
      expect(state.activeSessionId).toBe("acp-session");
      expect(state.activeWorkspaceBySession).toEqual({
        "acp-session": { path: "/tmp/project", branch: "main" },
      });
    });

    it("marks a pending draft session failed when ACP creation fails", () => {
      seedSession({
        id: "local-session",
        title: "New Chat",
        creationState: "pending",
      });

      useChatSessionStore
        .getState()
        .markSessionCreationFailed("local-session", "boom");

      expect(
        useChatSessionStore.getState().getSession("local-session"),
      ).toMatchObject({
        creationState: "failed",
        creationError: "boom",
      });
    });

    it("persists draft workspace attachments under the real ACP session id when promoting", () => {
      const draft = useChatSessionStore.getState().createDraftSession({
        title: "New Chat",
        executionTarget: {
          harnessId: "claude-acp",
          modelProviderId: "claude-acp",
        },
        workingDir: "/tmp/main",
        workspaceAttachments: [
          {
            id: workspaceAttachmentIdForPath("/tmp/main"),
            path: "/tmp/main",
            kind: "git-main-worktree",
            source: "inferred",
            branch: "main",
            usedByAgent: false,
          },
          {
            id: workspaceAttachmentIdForPath("/tmp/main-worktrees/feature"),
            path: "/tmp/main-worktrees/feature",
            kind: "git-linked-worktree",
            source: "created",
            branch: "feature",
            repositoryPath: "/tmp/main",
            worktreePath: "/tmp/main-worktrees/feature",
            usedByAgent: false,
          },
        ],
      });

      useChatSessionStore
        .getState()
        .promoteDraftSession(draft.id, "acp-session");

      const persisted = readPersistedWorkspaceMetadata();
      expect(persisted[draft.id]).toBeUndefined();
      expect(persisted["acp-session"]).toEqual({
        workspaceAttachments: useChatSessionStore
          .getState()
          .getSession("acp-session")?.workspaceAttachments,
        activeWorkspaceId: null,
        workingDir: "/tmp/main",
      });
    });
  });

  describe("run settings across a model change", () => {
    const opus = {
      harnessId: "claude-acp",
      modelProviderId: "claude-acp",
      modelId: "opus[1m]",
      modelName: "Opus 5",
    };
    const sonnet = { ...opus, modelId: "sonnet", modelName: "Sonnet 5" };
    const observedOnOpus: Partial<ChatSession> = {
      executionTarget: opus,
      executionTargetSource: "ui",
      reasoningEffort: {
        configId: "effort",
        currentValue: "xhigh",
        options: [
          { id: "high", name: "High" },
          { id: "xhigh", name: "Extra high" },
        ],
      },
      fastMode: { configId: "fast", enabled: true, kind: "select" },
      ultracodeArmed: true,
      runSettingsNotice: {
        kind: "effort",
        wanted: "max",
        actual: "xhigh",
        modelName: "Opus 5",
      },
      desiredRunSettings: { effort: "xhigh", fast: true },
    };

    it("keeps the operator's run settings and clears both observed menus when the model changes", () => {
      seedSession(observedOnOpus);

      useChatSessionStore
        .getState()
        .replaceSessionExecutionTarget("session-1", sonnet);

      const session = useChatSessionStore.getState().getSession("session-1");
      expect(session?.executionTarget?.modelId).toBe("sonnet");
      expect(session?.desiredRunSettings).toEqual({
        effort: "xhigh",
        fast: true,
      });
      expect(session?.reasoningEffort).toBeUndefined();
      expect(session?.fastMode).toBeUndefined();
      expect(session?.ultracodeArmed).toBeUndefined();
      expect(session?.runSettingsNotice).toBeUndefined();
    });
  });

  describe("loadSessions", () => {
    it("preserves a local persona tag when an ACP session row omits persona metadata", async () => {
      seedSession({
        id: "session-1",
        title: "Tagged chat",
        personaId: "persona-1",
        executionTarget: { harnessId: "claude-acp" },
        updatedAt: "2026-04-01T00:00:00.000Z",
      });

      mocks.acpListSessionsPage.mockResolvedValue(
        mockPage([
          makeAcpSession({
            sessionId: "session-1",
            title: "Tagged chat",
            providerId: "claude-acp",
            personaId: null,
            updatedAt: "2026-04-02T00:00:00.000Z",
          }),
        ]),
      );

      await useChatSessionStore.getState().loadSessions();

      expect(
        useChatSessionStore.getState().getSession("session-1"),
      ).toMatchObject({
        personaId: "persona-1",
        updatedAt: "2026-04-02T00:00:00.000Z",
      });
    });

    it("hydrates the first page without dropping local sessions or clearing active session", async () => {
      const draft = makeSession({
        id: "draft-session",
        title: "Draft",
        creationState: "pending",
        updatedAt: "2026-04-03T00:00:00.000Z",
      });
      useChatSessionStore.setState({
        sessions: [
          draft,
          makeSession({
            id: "older-loaded-session",
            title: "Older Loaded Session",
            updatedAt: "2026-03-01T00:00:00.000Z",
          }),
        ],
        activeSessionId: "older-loaded-session",
      });

      mocks.acpListSessionsPage.mockResolvedValue(
        mockPage(
          [
            makeAcpSession({
              sessionId: "acp-1",
              updatedAt: "2026-04-02",
              createdAt: "2026-04-02",
            }),
          ],
          "cursor-2",
        ),
      );

      await useChatSessionStore.getState().loadSessions();

      const state = useChatSessionStore.getState();
      expect(state.sessions.map((session) => session.id)).toEqual([
        "draft-session",
        "acp-1",
        "older-loaded-session",
      ]);
      expect(state.activeSessionId).toBe("older-loaded-session");
      expect(state.sessionPageCursor).toBe("cursor-2");
      expect(state.hasMoreSessions).toBe(true);
    });

    it("preserves a pending optimistic archive when ACP returns stale unarchived state", async () => {
      const archive = createDeferredPromise<void>();
      seedSession({ id: "session-1" });
      mocks.archiveSession.mockReturnValueOnce(archive.promise);

      const archivePromise = useChatSessionStore
        .getState()
        .archiveSession("session-1");
      const optimisticArchivedAt = useChatSessionStore
        .getState()
        .getSession("session-1")?.archivedAt;
      expect(optimisticArchivedAt).toEqual(expect.any(String));

      mocks.acpListSessionsPage.mockResolvedValueOnce(
        mockPage([
          makeAcpSession({ sessionId: "session-1", archivedAt: null }),
        ]),
      );
      await useChatSessionStore.getState().loadSessions();

      expect(
        useChatSessionStore.getState().getSession("session-1")?.archivedAt,
      ).toBe(optimisticArchivedAt);

      archive.resolve(undefined);
      await archivePromise;
    });

    it("rolls back a failed archive after a stale ACP page merged while pending", async () => {
      const priorArchivedAt = "2026-03-15T00:00:00.000Z";
      const archive = createDeferredPromise<void>();
      seedSession({ id: "session-1", archivedAt: priorArchivedAt });
      mocks.archiveSession.mockReturnValueOnce(archive.promise);

      const archivePromise = useChatSessionStore
        .getState()
        .archiveSession("session-1");
      const optimisticArchivedAt = useChatSessionStore
        .getState()
        .getSession("session-1")?.archivedAt;
      expect(optimisticArchivedAt).not.toBe(priorArchivedAt);

      mocks.acpListSessionsPage.mockResolvedValueOnce(
        mockPage([
          makeAcpSession({ sessionId: "session-1", archivedAt: null }),
        ]),
      );
      await useChatSessionStore.getState().loadSessions();
      expect(
        useChatSessionStore.getState().getSession("session-1")?.archivedAt,
      ).toBe(optimisticArchivedAt);

      archive.reject(new Error("backend down"));
      await expect(archivePromise).rejects.toThrow("backend down");

      expect(
        useChatSessionStore.getState().getSession("session-1")?.archivedAt,
      ).toBe(priorArchivedAt);
      expect(
        useChatSessionStore.getState().archiveMutationBySessionId,
      ).not.toHaveProperty("session-1");
    });

    it("appends the next page and advances the cursor", async () => {
      useChatSessionStore.setState({
        sessions: [
          makeSession({
            id: "acp-1",
            updatedAt: "2026-04-03T00:00:00.000Z",
          }),
        ],
        sessionPageCursor: "cursor-2",
        hasMoreSessions: true,
      });
      mocks.acpListSessionsPage.mockResolvedValue(
        mockPage(
          [
            makeAcpSession({
              sessionId: "acp-2",
              updatedAt: "2026-04-02T00:00:00.000Z",
            }),
          ],
          "cursor-3",
        ),
      );

      await useChatSessionStore.getState().loadMoreSessions();

      expect(mocks.acpListSessionsPage).toHaveBeenCalledWith({
        cursor: "cursor-2",
      });
      const state = useChatSessionStore.getState();
      expect(state.sessions.map((session) => session.id)).toEqual([
        "acp-1",
        "acp-2",
      ]);
      expect(state.sessionPageCursor).toBe("cursor-3");
      expect(state.hasMoreSessions).toBe(true);
    });

    it("stops pagination when the backend repeats a cursor", async () => {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      useChatSessionStore.setState({
        sessionPageCursor: "cursor-2",
        hasMoreSessions: true,
      });
      mocks.acpListSessionsPage.mockResolvedValue(
        mockPage(
          [
            makeAcpSession({
              sessionId: "acp-2",
              updatedAt: "2026-04-02T00:00:00.000Z",
            }),
          ],
          "cursor-2",
        ),
      );

      await useChatSessionStore.getState().loadMoreSessions();

      const state = useChatSessionStore.getState();
      expect(state.sessionPageCursor).toBeNull();
      expect(state.hasMoreSessions).toBe(false);
      expect(warnSpy).toHaveBeenCalledWith(
        "ACP session/list returned the same pagination cursor; stopping pagination to avoid an infinite loop.",
      );
      warnSpy.mockRestore();
    });

    it("keeps a page in flight when the list is refreshed meanwhile", async () => {
      const loadMore = createDeferredPromise<ReturnType<typeof mockPage>>();
      const refresh = createDeferredPromise<ReturnType<typeof mockPage>>();
      useChatSessionStore.setState({
        sessions: [
          makeSession({
            id: "existing-session",
            updatedAt: "2026-04-03T00:00:00.000Z",
          }),
        ],
        hasStartedSessionPaging: true,
        sessionPageCursor: "cursor-2",
        hasMoreSessions: true,
        hasMoreActiveSessions: true,
      });
      mocks.acpListSessionsPage
        .mockReturnValueOnce(loadMore.promise)
        .mockReturnValueOnce(refresh.promise);

      const loadMorePromise = useChatSessionStore.getState().loadMoreSessions();
      const refreshPromise = useChatSessionStore.getState().loadSessions();

      refresh.resolve(
        mockPage(
          [
            makeAcpSession({
              sessionId: "fresh-session",
              updatedAt: "2026-04-04T00:00:00.000Z",
            }),
          ],
          "cursor-2",
        ),
      );
      await refreshPromise;

      loadMore.resolve(
        mockPage(
          [
            makeAcpSession({
              sessionId: "older-session",
              updatedAt: "2026-04-02T00:00:00.000Z",
            }),
          ],
          "cursor-3",
        ),
      );
      await loadMorePromise;

      const state = useChatSessionStore.getState();
      expect(mocks.acpListSessionsPage).toHaveBeenNthCalledWith(1, {
        cursor: "cursor-2",
      });
      expect(mocks.acpListSessionsPage).toHaveBeenNthCalledWith(2);
      expect(state.sessions.map((session) => session.id)).toEqual([
        "fresh-session",
        "existing-session",
        "older-session",
      ]);
      expect(state.sessionPageCursor).toBe("cursor-3");
      expect(state.hasMoreSessions).toBe(true);
      expect(state.isLoadingMoreSessions).toBe(false);
    });

    it("refreshes the first page without sending the walk back to the second", async () => {
      mocks.acpListSessionsPage
        .mockResolvedValueOnce(
          mockPage([makeAcpSession({ sessionId: "acp-1" })], "cursor-2"),
        )
        .mockResolvedValueOnce(
          mockPage([makeAcpSession({ sessionId: "acp-2" })], null, true),
        )
        .mockResolvedValueOnce(
          mockPage(
            [
              makeAcpSession({ sessionId: "acp-0" }),
              makeAcpSession({ sessionId: "acp-1" }),
            ],
            "cursor-2",
          ),
        );

      await useChatSessionStore.getState().loadSessions();
      await useChatSessionStore.getState().loadMoreSessions();
      // The minute's refresh: the list is already read to its end, and a new
      // chat at the top of the first page does not make that untrue.
      await useChatSessionStore.getState().loadSessions();

      const state = useChatSessionStore.getState();
      expect(state.sessions.map((session) => session.id).sort()).toEqual([
        "acp-0",
        "acp-1",
        "acp-2",
      ]);
      expect(state.sessionPageCursor).toBeNull();
      expect(state.hasMoreSessions).toBe(false);
      expect(state.hasMoreActiveSessions).toBe(false);
      await useChatSessionStore.getState().loadMoreSessions();
      expect(mocks.acpListSessionsPage).toHaveBeenCalledTimes(3);
    });

    it("starts the walk on a later load when the first one failed", async () => {
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      mocks.acpListSessionsPage
        .mockRejectedValueOnce(new Error("host not ready"))
        .mockResolvedValueOnce(
          mockPage([makeAcpSession({ sessionId: "acp-1" })], "cursor-2"),
        );

      await useChatSessionStore.getState().loadSessions();
      expect(useChatSessionStore.getState().hasStartedSessionPaging).toBe(
        false,
      );
      await useChatSessionStore.getState().loadSessions();

      const state = useChatSessionStore.getState();
      expect(state.sessionPageCursor).toBe("cursor-2");
      expect(state.hasMoreSessions).toBe(true);
      expect(state.hasMoreActiveSessions).toBe(true);
      errorSpy.mockRestore();
    });

    it("knows the unarchived chats are all in before the archive is", async () => {
      useChatSessionStore.setState({
        hasStartedSessionPaging: true,
        sessionPageCursor: "cursor-2",
        hasMoreSessions: true,
        hasMoreActiveSessions: true,
      });
      mocks.acpListSessionsPage.mockResolvedValue(
        mockPage(
          [
            makeAcpSession({ sessionId: "last-kept" }),
            makeAcpSession({
              sessionId: "first-archived",
              archivedAt: "2026-04-01T00:00:00.000Z",
            }),
          ],
          "cursor-3",
          true,
        ),
      );

      await useChatSessionStore.getState().loadMoreSessions();

      const state = useChatSessionStore.getState();
      expect(state.hasMoreActiveSessions).toBe(false);
      expect(state.hasMoreSessions).toBe(true);
      expect(state.sessionPageCursor).toBe("cursor-3");
    });

    it("reads on to the end of the list when the host does not say where the archive starts", async () => {
      useChatSessionStore.setState({
        hasStartedSessionPaging: true,
        sessionPageCursor: "cursor-2",
        hasMoreSessions: true,
        hasMoreActiveSessions: true,
      });
      mocks.acpListSessionsPage
        .mockResolvedValueOnce(
          mockPage([makeAcpSession({ sessionId: "acp-2" })], "cursor-3"),
        )
        .mockResolvedValueOnce(
          mockPage([makeAcpSession({ sessionId: "acp-3" })]),
        );

      await useChatSessionStore.getState().loadMoreSessions();
      expect(useChatSessionStore.getState().hasMoreActiveSessions).toBe(true);
      await useChatSessionStore.getState().loadMoreSessions();
      expect(useChatSessionStore.getState().hasMoreActiveSessions).toBe(false);
    });
  });

  describe("patchSession", () => {
    it("persists Goose-created workspace cleanup metadata", () => {
      const mainAttachmentId = workspaceAttachmentIdForPath("/tmp/main");
      const featurePath = "/tmp/main-worktrees/feature";
      const session = seedSession({
        workingDir: "/tmp/main",
        workspaceAttachments: [
          {
            id: mainAttachmentId,
            path: "/tmp/main",
            kind: "git-main-worktree",
            source: "inferred",
            branch: "main",
            usedByAgent: false,
          },
        ],
        activeWorkspaceId: mainAttachmentId,
      });

      useChatSessionStore.getState().attachWorkspace(session.id, {
        path: featurePath,
        branch: "feature",
        kind: "git-linked-worktree",
        source: "created",
        repositoryPath: "/tmp/main",
        worktreePath: featurePath,
        lifecycle: {
          owner: "distill",
          cleanup: "worktree",
          branch: "feature",
          baseBranch: "main",
          repositoryPath: "/tmp/main",
          worktreePath: featurePath,
          createdBranch: true,
        },
      });

      const updated = useChatSessionStore.getState().getSession(session.id);
      expect(updated?.workspaceAttachments?.[1]).toMatchObject({
        path: featurePath,
        source: "created",
        lifecycle: {
          owner: "distill",
          cleanup: "worktree",
          branch: "feature",
          baseBranch: "main",
          repositoryPath: "/tmp/main",
          worktreePath: featurePath,
          createdBranch: true,
        },
      });
      expect(readPersistedWorkspaceMetadata()[session.id]).toEqual({
        workspaceAttachments: updated?.workspaceAttachments,
        activeWorkspaceId: mainAttachmentId,
        workingDir: "/tmp/main",
      });
    });

    it("marks every included workspace as used by the agent when sending", () => {
      const session = seedSession({
        workingDir: "/tmp/main",
        workspaceAttachments: [
          {
            id: workspaceAttachmentIdForPath("/tmp/main"),
            path: "/tmp/main",
            kind: "git-main-worktree",
            source: "inferred",
            branch: "main",
            usedByAgent: false,
          },
          {
            id: workspaceAttachmentIdForPath("/tmp/main-worktrees/feature"),
            path: "/tmp/main-worktrees/feature",
            kind: "git-linked-worktree",
            source: "selected",
            branch: "feature",
            usedByAgent: false,
          },
        ],
      });

      useChatSessionStore.getState().markWorkspaceUsedByAgent(session.id);

      const updated = useChatSessionStore.getState().getSession(session.id);
      expect(
        updated?.workspaceAttachments?.map((attachment) => ({
          path: attachment.path,
          usedByAgent: attachment.usedByAgent,
        })),
      ).toEqual([
        { path: "/tmp/main", usedByAgent: true },
        { path: "/tmp/main-worktrees/feature", usedByAgent: true },
      ]);
      expect(readPersistedWorkspaceMetadata()[session.id]).toEqual({
        workspaceAttachments: updated?.workspaceAttachments,
        activeWorkspaceId: null,
        workingDir: "/tmp/main",
      });
    });

    it("leaves the session and the stored metadata alone on a send that changes nothing", () => {
      const session = seedSession({
        workingDir: "/tmp/main",
        workspaceAttachments: [
          {
            id: workspaceAttachmentIdForPath("/tmp/main"),
            path: "/tmp/main",
            kind: "git-main-worktree",
            source: "inferred",
            branch: "main",
            usedByAgent: false,
          },
          {
            id: workspaceAttachmentIdForPath("/tmp/main-worktrees/feature"),
            path: "/tmp/main-worktrees/feature",
            kind: "git-linked-worktree",
            source: "selected",
            branch: "feature",
            usedByAgent: false,
          },
        ],
      });
      useChatSessionStore.getState().markWorkspaceUsedByAgent(session.id);
      const sessionsAfterFirstSend = useChatSessionStore.getState().sessions;
      const persistedAfterFirstSend = readPersistedWorkspaceMetadata();

      const setItem = vi.spyOn(Storage.prototype, "setItem");
      const changed = vi.fn();
      window.addEventListener(CHAT_WORKSPACE_METADATA_CHANGED_EVENT, changed);
      try {
        useChatSessionStore.getState().markWorkspaceUsedByAgent(session.id);

        expect(useChatSessionStore.getState().sessions).toBe(
          sessionsAfterFirstSend,
        );
        expect(
          setItem.mock.calls.filter(
            ([key]) => key === CHAT_WORKSPACE_METADATA_STORAGE_KEY,
          ),
        ).toEqual([]);
        expect(changed).not.toHaveBeenCalled();
        expect(readPersistedWorkspaceMetadata()).toEqual(
          persistedAfterFirstSend,
        );
      } finally {
        setItem.mockRestore();
        window.removeEventListener(
          CHAT_WORKSPACE_METADATA_CHANGED_EVENT,
          changed,
        );
      }
    });

    it("does not rewrite the active workspace's metadata on a repeat send", () => {
      const session = seedSession({ workingDir: "/tmp/main" });
      useChatSessionStore.setState({
        activeWorkspaceBySession: {
          [session.id]: { path: "/tmp/main", branch: "main" },
        },
      });
      useChatSessionStore.getState().markWorkspaceUsedByAgent(session.id);
      const afterFirstSend = useChatSessionStore
        .getState()
        .getSession(session.id);
      expect(afterFirstSend?.workspaceAttachments).toEqual([
        expect.objectContaining({ path: "/tmp/main", usedByAgent: true }),
      ]);
      expect(readPersistedWorkspaceMetadata()[session.id]).toBeDefined();

      const setItem = vi.spyOn(Storage.prototype, "setItem");
      try {
        useChatSessionStore.getState().markWorkspaceUsedByAgent(session.id);
        expect(useChatSessionStore.getState().getSession(session.id)).toBe(
          afterFirstSend,
        );
        expect(
          setItem.mock.calls.filter(
            ([key]) => key === CHAT_WORKSPACE_METADATA_STORAGE_KEY,
          ),
        ).toEqual([]);
      } finally {
        setItem.mockRestore();
      }
    });
  });
});
