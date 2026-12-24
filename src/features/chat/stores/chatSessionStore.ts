import type { ArchiveObservation } from "@/shared/api/hostTypes";
import { automationCopy } from "@/features/chat-automation/automationCopy";
import { create } from "zustand";
import { useChatGoalStore } from "@/features/chat-automation/goalStore";
import { useChatLoopStore } from "@/features/chat-automation/loopStore";
import type { ExecutionOwner } from "@/features/chat/lib/executionOwnership";
import { noteSessionWorkState } from "@/features/stats/lib/usageLedger";
import { acpCreateSession, acpListSessionsPage } from "@/shared/api/acp";
import type {
  AcpFastModeConfigSnapshot,
  AcpSessionConfigSelectOption,
} from "@/shared/api/acpSessionConfigSnapshots";
import type { HarnessAgent } from "@/shared/api/harnessAgents";
import type {
  WorkspaceAttachment,
  WorkspaceAttachmentLifecycle,
  WorkspaceAttachmentKind,
  WorkspaceAttachmentSource,
} from "@/shared/types/chat";
import { DEFAULT_CHAT_TITLE } from "@/features/chat/lib/sessionTitle";
import { messageSnippet } from "@/features/chat/lib/messageSnippet";
import {
  ensureWorkspaceAttachment,
  getWorkspaceAttachments,
  isSameWorkspacePath,
  removeWorkspaceAttachment,
  withWorkspaceBackfill,
} from "@/features/chat/lib/workspaceAttachments";
import {
  archiveSession as acpArchiveSession,
  archiveSessionIfUnchanged as acpArchiveSessionIfUnchanged,
  unarchiveSession as acpUnarchiveSession,
} from "@/shared/api/acpApi";
import {
  mergeAcpSessionPage,
  mergeAcpSessions,
} from "@/features/chat/lib/acpSessionMapping";
import { useChatStore } from "@/features/chat/stores/chatStore";
import {
  applyListedHostRuns,
  sessionRunSignalMark,
} from "@/features/chat/lib/hostRunAdoption";
import {
  logReasoningEffortInfo,
  reasoningEffortConfigLogFields,
  shortLogId,
} from "@/shared/lib/reasoningEffortDiagnostics";
import {
  migratePersistedChatWorkspaceMetadata,
  persistChatWorkspaceMetadata,
  removePersistedChatWorkspaceMetadata,
} from "./workspaceAttachmentPersistence";
import {
  materializeSessionExecutionModel,
  normalizeSessionExecutionTarget,
  sameSessionExecutionTarget,
  type SessionExecutionTarget,
} from "@/features/chat/lib/sessionExecutionTarget";
import { settleCreatedSessionOnHarnessModel } from "@/features/chat/lib/rejectedCreationModel";
import { DEFAULT_HARNESS_ID } from "@/features/providers/curatedProviders";
import {
  normalizeSessionRunSettings,
  type SessionRunSettings,
  type SessionRunSettingsNotice,
} from "@/features/chat/lib/sessionRunSettings";

const RIGHT_RAIL_OPEN_STORAGE_KEY = "flock:right-rail-open";
const LEGACY_CONTEXT_PANEL_OPEN_STORAGE_KEY = "flock:context-panel-open";

let sessionLoadEpoch = 0;
let archiveMutationOperationId = 0;

/** Thrown by archiveSession when the id matches no session in the store. */
export class SessionNotFoundError extends Error {
  constructor(readonly sessionId: string) {
    super(`No session "${sessionId}"`);
    this.name = "SessionNotFoundError";
  }
}

export interface ChatSession {
  executionOwner?: ExecutionOwner | null;
  /**
   * The agent whose own chat this is, for one that works inside the session
   * of another chat. Nothing is sent to it from here; the host keeps the chat.
   */
  harnessAgent?: HarnessAgent;
  id: string;
  title: string;
  projectId?: string | null;
  accountId?: string | null;
  executionTarget?: SessionExecutionTarget;
  executionTargetSource?: "ui" | "acp";
  /** UI target ownership also includes automatic persona defaults. */
  initialExecutorMode?: "automatic" | "manual";
  initialExecutorRequestKey?: string;
  personaId?: string;
  /**
   * OBSERVED: the effort menu the CURRENT model advertises and the value it is
   * running at. Cleared whenever the model identity changes, because the next
   * model answers with its own menu. The operator's choice lives in
   * `desiredRunSettings`.
   */
  reasoningEffort?: ChatSessionReasoningEffortConfig;
  /**
   * OBSERVED: the fast toggle the CURRENT model advertises. Absent means the
   * model has no fast mode — writing one anyway answers
   * `Unknown config option: fast`.
   */
  fastMode?: ChatSessionFastModeConfig;
  /** Live bridge selection, separate from the Flock persona. */
  nativeAgent?: AcpSessionConfigSelectOption;
  nativeAgentPending?: boolean;
  /**
   * INTENT: what the operator chose. It survives model switches; a model that
   * cannot honour a value keeps the intent and earns a `runSettingsNotice`, so
   * the value returns on the next model that offers it.
   */
  desiredRunSettings?: SessionRunSettings;
  /** Set when the current model is not running at the chosen value. */
  runSettingsNotice?: SessionRunSettingsNotice | null;
  /**
   * Client-held Ultracode arm state: while true (and the session still
   * qualifies — see supportsUltracode) every outgoing prompt carries the
   * SDK's per-turn `ultracode` keyword opt-in.
   */
  ultracodeArmed?: boolean;
  workingDir?: string | null;
  workspaceAttachments?: WorkspaceAttachment[];
  activeWorkspaceId?: string | null;
  createdAt: string;
  updatedAt: string;
  lastMessageAt?: string;
  archivedAt?: string;
  messageCount: number;
  /** First ~10 words of the session's latest real text message, or null. */
  subtitle?: string | null;
  /**
   * The host's run for this session as of the last `session/list` (or
   * `session/info`) response: a run id while a turn is in flight, `null` when
   * none is, `undefined` when no response has said. Kept because it is the only
   * thing an ordinary load can ask whether the transcript's last reply is still
   * being written; the list is refreshed every 60 s, so a local run in flight
   * always outranks it.
   */
  activeRunId?: string | null;
  userSetName?: boolean;
  creationState?: "pending" | "failed";
  creationError?: string;
  pinnedLoadState?: "loading" | "failed";
  clientSessionId?: string;
  intent?: "build-agent" | null;
  agentBuilderOpen?: boolean;
  agentBuilderContextState?: "autoClosed" | "userOpened";
  targetAgentPath?: string | null;
  targetAgentSlug?: string | null;
  targetAgentDraftState?: "preparing" | "failed" | null;
  targetAgentDraftSaved?: boolean;
  /**
   * Existing-agent edits open with chat collapsed, while new-agent sessions
   * retain the default split view. This only seeds per-session view state.
   */
  agentBuilderChatStartCollapsed?: boolean;
}

export interface ChatSessionReasoningEffortOption {
  id: string;
  name: string;
  description?: string;
}

export interface ChatSessionReasoningEffortConfig {
  configId: string;
  currentValue: string;
  options: ChatSessionReasoningEffortOption[];
}

export type ChatSessionFastModeConfig = AcpFastModeConfigSnapshot;

type ArchiveMutationStatus = "pending" | "succeeded";

export type ArchiveSessionMutation =
  | {
      operationId: number;
      desiredState: "archived";
      optimisticArchivedAt: string;
      previousArchivedAt?: string;
      status: ArchiveMutationStatus;
    }
  | {
      operationId: number;
      desiredState: "unarchived";
      previousArchivedAt?: string;
      status: ArchiveMutationStatus;
    };

export type ArchiveMutationBySessionId = Record<string, ArchiveSessionMutation>;

export interface ActiveWorkspace {
  path: string;
  branch: string | null;
}

export function hasSessionStarted(
  session: Pick<
    ChatSession,
    "messageCount" | "intent" | "targetAgentDraftSaved"
  >,
  localMessages?: ArrayLike<unknown> | number,
): boolean {
  const localMessageCount =
    typeof localMessages === "number"
      ? localMessages
      : (localMessages?.length ?? 0);
  return (
    session.messageCount > 0 ||
    localMessageCount > 0 ||
    session.targetAgentDraftSaved === true
  );
}

export function getVisibleSessions<
  T extends Pick<
    ChatSession,
    | "id"
    | "messageCount"
    | "intent"
    | "targetAgentDraftSaved"
    | "executionOwner"
  >,
>(
  sessions: T[],
  messagesBySession: Record<string, ArrayLike<unknown> | number | undefined>,
  activeAutomationIds?: ReadonlySet<string>,
): T[] {
  return sessions.filter(
    (session) =>
      session.executionOwner?.kind !== "benchmark" &&
      (activeAutomationIds?.has(session.id) ||
        hasSessionStarted(session, messagesBySession[session.id])),
  );
}

interface ChatSessionStoreState {
  sessions: ChatSession[];
  activeSessionId: string | null;
  isLoading: boolean;
  isLoadingMoreSessions: boolean;
  hasHydratedSessions: boolean;
  /**
   * Whether the first page of the list has landed, so the walk through the
   * rest of it has a cursor to continue from. Every later `loadSessions` is a
   * refresh of that first page and leaves the walk where it is.
   */
  hasStartedSessionPaging: boolean;
  sessionPageCursor: string | null;
  /** More pages exist, the archive included. */
  hasMoreSessions: boolean;
  /**
   * A chat that is not archived may still be on a page not yet read. The
   * sidebar reads pages until this is false: a chat stays reachable until it
   * is archived, however long ago it was last used.
   */
  hasMoreActiveSessions: boolean;
  isRightRailOpen: boolean;
  activeWorkspaceBySession: Record<string, ActiveWorkspace>;
  archiveMutationBySessionId: ArchiveMutationBySessionId;
}

export interface CreateSessionOpts {
  initialExecutorMode?: "automatic" | "manual";
  title?: string;
  projectId?: string;
  executionTarget?: SessionExecutionTarget;
  /**
   * The effort and fast mode the operator chose for this chat. They are sent in
   * `session/new` with the model, so the first turn runs on them, and they
   * become the chat's `desiredRunSettings`, so they come back after a trip
   * through a model that cannot honour them.
   */
  runSettings?: SessionRunSettings;
  personaId?: string;
  workingDir?: string;
  workspaceAttachments?: WorkspaceAttachment[];
  deferProviderSetup?: boolean;
}

interface AttachWorkspaceOpts {
  path: string;
  branch?: string | null;
  kind?: WorkspaceAttachmentKind;
  source?: WorkspaceAttachmentSource;
  repositoryPath?: string | null;
  worktreePath?: string | null;
  lifecycle?: WorkspaceAttachmentLifecycle | null;
  usedByAgent?: boolean;
}

interface ReplaceWorkspaceAttachmentOpts extends AttachWorkspaceOpts {
  oldAttachmentId: string;
}

export type ChatSessionPatch = Partial<
  Omit<ChatSession, "executionTarget" | "executionTargetSource">
>;

type ChatSessionPromotionPatch = ChatSessionPatch & {
  executionTarget?: SessionExecutionTarget;
};

interface ChatSessionStoreActions {
  createSession: (opts?: CreateSessionOpts) => Promise<ChatSession>;
  createDraftSession: (opts?: CreateSessionOpts) => ChatSession;
  promoteDraftSession: (
    draftSessionId: string,
    backendSessionId: string,
    patch?: ChatSessionPromotionPatch,
  ) => void;
  markSessionCreationFailed: (id: string, error: string) => void;
  resetSessionCreation: (id: string) => void;
  ensurePinnedSessionPlaceholder: (id: string) => void;
  loadSessions: () => Promise<void>;
  loadMoreSessions: () => Promise<void>;
  patchSession: (id: string, patch: ChatSessionPatch) => void;
  updateSessionSubtitleFromText: (sessionId: string, text: string) => void;
  addSession: (session: ChatSession) => void;
  removeSession: (id: string) => void;
  /**
   * Archive a session optimistically (sets `archivedAt`), then awaits the
   * backend call. On backend failure `archivedAt` rolls back and the error is
   * rethrown. App-owned cleanup/navigation belongs in AppShell.
   * Throws {@link SessionNotFoundError} when the id matches no session.
   */
  archiveSession: (
    id: string,
    fallbackSession?: ChatSession,
    observed?: ArchiveObservation,
  ) => Promise<boolean | undefined>;
  /**
   * Unarchive a session optimistically (clears `archivedAt`), then awaits the
   * backend call. On backend failure `archivedAt` rolls back and the error is
   * rethrown.
   */
  unarchiveSession: (id: string) => Promise<void>;

  setActiveSession: (sessionId: string | null) => void;
  setRightRailOpen: (open: boolean) => void;
  setActiveWorkspace: (sessionId: string, context: ActiveWorkspace) => void;
  clearActiveWorkspace: (sessionId: string) => void;
  attachWorkspace: (sessionId: string, workspace: AttachWorkspaceOpts) => void;
  replaceWorkspaceAttachment: (
    sessionId: string,
    workspace: ReplaceWorkspaceAttachmentOpts,
  ) => void;
  removeWorkspaceAttachment: (sessionId: string, attachmentId: string) => void;
  markWorkspaceUsedByAgent: (
    sessionId: string,
    path?: string | null,
    source?: WorkspaceAttachmentSource,
  ) => void;
  replaceSessionExecutionTarget: (
    sessionId: string,
    target: SessionExecutionTarget | undefined,
  ) => void;
  hydrateSessionExecutionTarget: (
    sessionId: string,
    target: SessionExecutionTarget,
  ) => void;

  getSession: (id: string) => ChatSession | undefined;
  getActiveSession: () => ChatSession | null;
  getArchivedSessions: () => ChatSession[];
}

export type ChatSessionStore = ChatSessionStoreState & ChatSessionStoreActions;

/**
 * True when the patch asks for nothing the session does not already have, and
 * touches no field whose merge has effects of its own (the workspace fields go
 * through `ensureWorkspaceAttachment`/`withWorkspaceBackfill` and persist, and
 * `reasoningEffort` compares by value and logs).
 */
function isPlainNoopSessionPatch(
  existing: ChatSession,
  patch: ChatSessionPatch,
): boolean {
  const keys = Object.keys(patch) as (keyof ChatSessionPatch)[];
  if (keys.length === 0) return true;
  for (const key of keys) {
    if (
      key === "workingDir" ||
      key === "workspaceAttachments" ||
      key === "activeWorkspaceId" ||
      key === "reasoningEffort"
    ) {
      return false;
    }
    if (patch[key] !== existing[key]) return false;
  }
  return true;
}

/**
 * True when marking workspaces as used by the agent left the session's
 * workspace fields as they were.
 *
 * Every send marks them, and after the first send of a chat there is nothing
 * left to mark; replacing the session anyway handed the sidebar a new sessions
 * array on every prompt. Attachments are compared by their text, which errs
 * toward "changed" when two equal lists were built in a different key order —
 * that only costs the update this exists to skip.
 */
function sameWorkspaceFields(
  existing: ChatSession,
  next: ChatSession,
): boolean {
  return (
    existing.activeWorkspaceId === next.activeWorkspaceId &&
    existing.workingDir === next.workingDir &&
    Array.isArray(existing.workspaceAttachments) &&
    JSON.stringify(existing.workspaceAttachments) ===
      JSON.stringify(next.workspaceAttachments)
  );
}

/**
 * Id lookup without a scan.
 *
 * `sessions` grows to thousands and `getSession` is called for every streamed
 * notification chunk (and again inside `patchSession`), which made session
 * lookup O(sessions) per chunk. The index is rebuilt only when the array
 * identity changes — every store write replaces it, so a stale index cannot
 * survive an update.
 */
let indexedSessions: readonly ChatSession[] | null = null;
let sessionIndex = new Map<string, ChatSession>();

function findSessionById(
  sessions: readonly ChatSession[],
  id: string,
): ChatSession | undefined {
  if (indexedSessions !== sessions) {
    sessionIndex = new Map(sessions.map((session) => [session.id, session]));
    indexedSessions = sessions;
  }
  return sessionIndex.get(id);
}

/**
 * A chat's id with those of the agents that run inside it, at every depth:
 * the host deletes their chats with it.
 */
function withAgentChatsUnder(
  sessions: readonly ChatSession[],
  id: string,
): ReadonlySet<string> {
  const ids = new Set([id]);
  let reached = 0;
  while (reached < ids.size) {
    reached = ids.size;
    for (const { id: chatId, harnessAgent } of sessions) {
      if (harnessAgent && ids.has(harnessAgent.parentSessionId)) {
        ids.add(chatId);
      }
    }
  }
  return ids;
}

function patchIncludesReasoningEffort(patch: Partial<ChatSession>): boolean {
  return Object.hasOwn(patch, "reasoningEffort");
}

/**
 * The session state that describes the model being left, not the chat: the
 * advertised menus, the Ultracode arming that rides on them, and any notice
 * about a value the old model refused. `desiredRunSettings` is not in here —
 * intent outlives the model it was chosen on.
 */
function clearedObservedRunState(
  patch: Partial<ChatSession>,
): Partial<ChatSession> {
  return {
    ...(Object.hasOwn(patch, "reasoningEffort")
      ? {}
      : { reasoningEffort: undefined }),
    ...(Object.hasOwn(patch, "fastMode") ? {} : { fastMode: undefined }),
    ...(Object.hasOwn(patch, "nativeAgent") ? {} : { nativeAgent: undefined }),
    ...(Object.hasOwn(patch, "ultracodeArmed")
      ? {}
      : { ultracodeArmed: undefined }),
    ...(Object.hasOwn(patch, "runSettingsNotice")
      ? {}
      : { runSettingsNotice: undefined }),
  };
}

export function sameReasoningEffortConfig(
  left: ChatSessionReasoningEffortConfig | undefined,
  right: ChatSessionReasoningEffortConfig | undefined,
): boolean {
  return (
    left === right ||
    (left !== undefined &&
      right !== undefined &&
      left.configId === right.configId &&
      left.currentValue === right.currentValue &&
      left.options.length === right.options.length &&
      left.options.every(
        (option, index) =>
          option.id === right.options[index]?.id &&
          option.name === right.options[index]?.name,
      ))
  );
}

function withExecutionTarget(
  session: ChatSession,
  executionTarget: SessionExecutionTarget | undefined,
  source: "ui" | "acp",
): ChatSession {
  const identityChanged = !sameSessionExecutionTarget(
    session.executionTarget,
    executionTarget,
  );
  if (
    !identityChanged &&
    session.executionTarget?.modelName === executionTarget?.modelName &&
    session.executionTargetSource === source
  ) {
    return session;
  }
  return {
    ...session,
    executionTarget,
    executionTargetSource: source,
    // A new model answers with its own menus, so every OBSERVED value goes —
    // effort, the fast toggle and the Claude-only Ultracode arming — along with
    // a notice that described the model being left. `desiredRunSettings` is
    // deliberately kept: it is the operator's intent, and the reconciler puts
    // it back on the new model as soon as that model says it can honour it.
    ...(identityChanged
      ? {
          reasoningEffort: undefined,
          fastMode: undefined,
          nativeAgent: undefined,
          ultracodeArmed: undefined,
          runSettingsNotice: undefined,
        }
      : {}),
  };
}

function getArchiveMutationDesiredArchivedAt(
  mutation: ArchiveSessionMutation,
): string | undefined {
  return mutation.desiredState === "archived"
    ? mutation.optimisticArchivedAt
    : undefined;
}

function getArchiveMutationRollbackArchivedAt(
  session: ChatSession,
  existingMutation?: ArchiveSessionMutation,
): string | undefined {
  if (!existingMutation) {
    return session.archivedAt;
  }
  return existingMutation.status === "succeeded"
    ? getArchiveMutationDesiredArchivedAt(existingMutation)
    : existingMutation.previousArchivedAt;
}

function recordArchiveMutationSuccess(
  state: ChatSessionStore,
  sessionId: string,
  completedMutation: ArchiveSessionMutation,
): Partial<ChatSessionStore> | ChatSessionStore {
  const currentMutation = state.archiveMutationBySessionId[sessionId];
  const completedSucceededMutation = {
    ...completedMutation,
    status: "succeeded" as const,
  };

  if (!currentMutation) {
    if (!findSessionById(state.sessions, sessionId)) {
      return state;
    }

    return {
      sessions: state.sessions.map((candidate) =>
        candidate.id === sessionId
          ? {
              ...candidate,
              archivedAt:
                getArchiveMutationDesiredArchivedAt(completedMutation),
            }
          : candidate,
      ),
      archiveMutationBySessionId: {
        ...state.archiveMutationBySessionId,
        [sessionId]: completedSucceededMutation,
      },
    };
  }

  if (currentMutation.operationId === completedMutation.operationId) {
    if (!findSessionById(state.sessions, sessionId)) {
      const { [sessionId]: _completed, ...archiveMutationBySessionId } =
        state.archiveMutationBySessionId;
      return { archiveMutationBySessionId };
    }
    return {
      archiveMutationBySessionId: {
        ...state.archiveMutationBySessionId,
        [sessionId]: { ...currentMutation, status: "succeeded" as const },
      },
    };
  }

  return {
    archiveMutationBySessionId: {
      ...state.archiveMutationBySessionId,
      [sessionId]: {
        ...currentMutation,
        previousArchivedAt:
          getArchiveMutationDesiredArchivedAt(completedMutation),
      },
    },
  };
}

function rollbackFailedArchiveMutation(
  state: ChatSessionStore,
  sessionId: string,
  operationId: number,
): Partial<ChatSessionStore> | ChatSessionStore {
  const mutation = state.archiveMutationBySessionId[sessionId];
  if (!mutation || mutation.operationId !== operationId) {
    return state;
  }

  const { [sessionId]: _mutation, ...archiveMutationBySessionId } =
    state.archiveMutationBySessionId;
  return {
    sessions: state.sessions.map((candidate) =>
      candidate.id === sessionId
        ? { ...candidate, archivedAt: mutation.previousArchivedAt }
        : candidate,
    ),
    archiveMutationBySessionId,
  };
}

function loadRightRailOpenPreference(): boolean {
  if (typeof window === "undefined") return false;

  try {
    const storedValue = window.localStorage.getItem(
      RIGHT_RAIL_OPEN_STORAGE_KEY,
    );
    if (storedValue !== null) return storedValue === "1";

    const legacyValue = window.localStorage.getItem(
      LEGACY_CONTEXT_PANEL_OPEN_STORAGE_KEY,
    );
    if (legacyValue !== null) {
      window.localStorage.setItem(RIGHT_RAIL_OPEN_STORAGE_KEY, legacyValue);
      return legacyValue === "1";
    }
    return false;
  } catch {
    return false;
  }
}

function persistRightRailOpenPreference(open: boolean): void {
  if (typeof window === "undefined") return;

  try {
    window.localStorage.setItem(RIGHT_RAIL_OPEN_STORAGE_KEY, open ? "1" : "0");
  } catch {
    // localStorage may be unavailable
  }
}

function persistWorkspaceMetadataForSession(session: ChatSession): void {
  persistChatWorkspaceMetadata(session.id, {
    workspaceAttachments: session.workspaceAttachments ?? [],
    activeWorkspaceId: session.activeWorkspaceId ?? null,
    workingDir: session.workingDir ?? null,
  });
}

export const useChatSessionStore = create<ChatSessionStore>((set, get) => ({
  sessions: [],
  activeSessionId: null,
  isLoading: false,
  isLoadingMoreSessions: false,
  hasHydratedSessions: false,
  hasStartedSessionPaging: false,
  sessionPageCursor: null,
  hasMoreSessions: false,
  hasMoreActiveSessions: false,
  isRightRailOpen: loadRightRailOpenPreference(),
  activeWorkspaceBySession: {},
  archiveMutationBySessionId: {},

  createSession: async (opts) => {
    if (!opts?.workingDir) {
      throw new Error("createSession requires a working directory");
    }
    const now = new Date().toISOString();
    const requestedExecutionTarget = normalizeSessionExecutionTarget(
      opts.executionTarget ?? { harnessId: DEFAULT_HARNESS_ID },
    );
    const providerId = requestedExecutionTarget.harnessId;
    const requestedModelId = requestedExecutionTarget.modelId;
    const desiredRunSettings = normalizeSessionRunSettings(opts.runSettings);
    const { sessionId, accountId, configOptionsSnapshot, rejectedModel } =
      await acpCreateSession(providerId, opts.workingDir, {
        personaId: opts.personaId,
        modelId: requestedModelId,
        projectId: opts.projectId,
        ...(desiredRunSettings?.effort
          ? { reasoningEffort: desiredRunSettings.effort }
          : {}),
        ...(desiredRunSettings?.fast !== undefined
          ? { fastMode: desiredRunSettings.fast }
          : {}),
      });
    logReasoningEffortInfo("createSession acp resolved", {
      sessionId: shortLogId(sessionId),
      providerId,
      modelId: requestedModelId ?? null,
      hasReasoningEffort: Boolean(configOptionsSnapshot?.reasoningEffort),
    });
    const executionTarget = rejectedModel
      ? settleCreatedSessionOnHarnessModel({
          harnessId: providerId,
          requestedTarget: requestedExecutionTarget,
          model: configOptionsSnapshot?.model,
          rejected: rejectedModel,
        })
      : !requestedModelId && configOptionsSnapshot?.model
        ? (materializeSessionExecutionModel(
            requestedExecutionTarget,
            configOptionsSnapshot.model,
          ) ?? requestedExecutionTarget)
        : requestedExecutionTarget;
    const chatSession: ChatSession = withWorkspaceBackfill({
      id: sessionId,
      ...(accountId !== undefined ? { accountId } : {}),
      title: opts.title ?? DEFAULT_CHAT_TITLE,
      projectId: opts.projectId,
      executionTarget,
      executionTargetSource: "ui",
      initialExecutorMode: opts.initialExecutorMode,
      personaId: opts.personaId,
      reasoningEffort: configOptionsSnapshot?.reasoningEffort ?? undefined,
      // The toggle the model answered with. Without it the fast control reads
      // as "this model has no fast mode" until some later snapshot arrives, and
      // a reconcile in that window would report a notice about a model that
      // does have one.
      fastMode: configOptionsSnapshot?.fastMode ?? undefined,
      nativeAgent: configOptionsSnapshot?.agent,
      ...(desiredRunSettings ? { desiredRunSettings } : {}),
      workingDir: opts.workingDir,
      workspaceAttachments: opts.workspaceAttachments,
      createdAt: now,
      updatedAt: now,
      messageCount: 0,
      intent: null,
      agentBuilderOpen: false,
      agentBuilderContextState: undefined,
      targetAgentPath: null,
      targetAgentSlug: null,
      targetAgentDraftState: null,
      targetAgentDraftSaved: false,
    });
    set((state) => ({ sessions: [chatSession, ...state.sessions] }));
    logReasoningEffortInfo("createSession inserted", {
      sessionId: shortLogId(sessionId),
      providerId,
      modelId: requestedModelId ?? null,
      hasReasoningEffort: Boolean(chatSession.reasoningEffort),
    });
    persistWorkspaceMetadataForSession(chatSession);
    return chatSession;
  },

  createDraftSession: (opts) => {
    if (!opts?.workingDir) {
      throw new Error("createDraftSession requires a working directory");
    }
    const now = new Date().toISOString();
    const executionTarget = normalizeSessionExecutionTarget(
      opts.executionTarget ?? { harnessId: DEFAULT_HARNESS_ID },
    );
    const id = crypto.randomUUID();
    const desiredRunSettings = normalizeSessionRunSettings(opts.runSettings);
    const chatSession: ChatSession = withWorkspaceBackfill({
      id,
      title: opts.title ?? DEFAULT_CHAT_TITLE,
      projectId: opts.projectId,
      executionTarget,
      executionTargetSource: "ui",
      // Held on the draft until its backend session is created, which reads
      // them back from here — so a choice made while creation is in flight is
      // the one that reaches session/new.
      ...(desiredRunSettings ? { desiredRunSettings } : {}),
      personaId: opts.personaId,
      workingDir: opts.workingDir,
      workspaceAttachments: opts.workspaceAttachments,
      createdAt: now,
      updatedAt: now,
      messageCount: 0,
      creationState: "pending",
      initialExecutorMode: opts.initialExecutorMode,
      clientSessionId: id,
      intent: null,
      agentBuilderOpen: false,
      agentBuilderContextState: undefined,
      targetAgentPath: null,
      targetAgentSlug: null,
      targetAgentDraftState: null,
      targetAgentDraftSaved: false,
    });
    set((state) => ({ sessions: [chatSession, ...state.sessions] }));
    return chatSession;
  },

  promoteDraftSession: (draftSessionId, backendSessionId, patch = {}) => {
    let promotedForPersistence: ChatSession | null = null;
    set((state) => {
      const existingIndex = state.sessions.findIndex(
        (session) => session.id === draftSessionId,
      );
      if (existingIndex < 0) {
        logReasoningEffortInfo("promoteDraftSession missing draft", {
          draftSessionId: shortLogId(draftSessionId),
          backendSessionId: shortLogId(backendSessionId),
          patchIncludesReasoningEffort: patchIncludesReasoningEffort(patch),
        });
        return state;
      }

      const existing = state.sessions[existingIndex];
      const executionTargetWasPatched = Object.hasOwn(patch, "executionTarget");
      const executionTarget = executionTargetWasPatched
        ? patch.executionTarget
          ? normalizeSessionExecutionTarget(patch.executionTarget)
          : undefined
        : existing.executionTarget;
      const executionTargetChanged = !sameSessionExecutionTarget(
        existing.executionTarget,
        executionTarget,
      );
      let executionTargetSource = existing.executionTargetSource;
      if (executionTargetWasPatched) {
        executionTargetSource = "ui";
      }
      const promotedBase: ChatSession = {
        ...existing,
        ...patch,
        executionTarget,
        executionTargetSource,
        // Same rule as withExecutionTarget: a model change drops what the
        // previous model advertised, and keeps what the operator chose. A patch
        // that names one of these fields wins — it is describing the session
        // the draft is being promoted into.
        ...(executionTargetChanged
          ? clearedObservedRunState(patch)
          : ({} as Partial<ChatSession>)),
        id: backendSessionId,
        creationState: undefined,
        creationError: undefined,
        intent: patch.intent ?? existing.intent,
        agentBuilderOpen:
          patch.agentBuilderOpen !== undefined
            ? patch.agentBuilderOpen
            : existing.agentBuilderOpen,
        agentBuilderContextState: Object.hasOwn(
          patch,
          "agentBuilderContextState",
        )
          ? patch.agentBuilderContextState
          : existing.agentBuilderContextState,
        targetAgentPath:
          patch.targetAgentPath !== undefined
            ? patch.targetAgentPath
            : existing.targetAgentPath,
        targetAgentSlug:
          patch.targetAgentSlug !== undefined
            ? patch.targetAgentSlug
            : existing.targetAgentSlug,
        targetAgentDraftState:
          patch.targetAgentDraftState !== undefined
            ? patch.targetAgentDraftState
            : existing.targetAgentDraftState,
        targetAgentDraftSaved:
          patch.targetAgentDraftSaved !== undefined
            ? patch.targetAgentDraftSaved
            : existing.targetAgentDraftSaved,
        updatedAt: patch.updatedAt ?? existing.updatedAt,
      };
      const promoted: ChatSession =
        patch.workingDir !== undefined
          ? ensureWorkspaceAttachment(promotedBase, {
              path: patch.workingDir,
              source: "inferred",
              makeActive: true,
            })
          : withWorkspaceBackfill(promotedBase);
      promotedForPersistence = promoted;
      const sessions = state.sessions
        .filter((session) => session.id !== backendSessionId)
        .map((session) => (session.id === draftSessionId ? promoted : session));
      const { [draftSessionId]: workspace, ...remainingWorkspaces } =
        state.activeWorkspaceBySession;

      logReasoningEffortInfo("promoteDraftSession applied", {
        draftSessionId: shortLogId(draftSessionId),
        backendSessionId: shortLogId(backendSessionId),
        harnessId: promoted.executionTarget?.harnessId ?? null,
        modelProviderId: promoted.executionTarget?.modelProviderId ?? null,
        modelId: promoted.executionTarget?.modelId ?? null,
        patchIncludesReasoningEffort: patchIncludesReasoningEffort(patch),
        ...reasoningEffortConfigLogFields("previous", existing.reasoningEffort),
        ...reasoningEffortConfigLogFields("promoted", promoted.reasoningEffort),
      });
      return {
        sessions,
        activeSessionId:
          state.activeSessionId === draftSessionId
            ? backendSessionId
            : state.activeSessionId,
        activeWorkspaceBySession: workspace
          ? {
              ...remainingWorkspaces,
              [backendSessionId]: workspace,
            }
          : remainingWorkspaces,
      };
    });
    if (promotedForPersistence) {
      migratePersistedChatWorkspaceMetadata(draftSessionId, backendSessionId);
      persistWorkspaceMetadataForSession(promotedForPersistence);
    }
  },

  markSessionCreationFailed: (id, error) => {
    set((state) => ({
      sessions: state.sessions.map((session) =>
        session.id === id
          ? {
              ...session,
              creationState: "failed" as const,
              creationError: error,
              updatedAt: new Date().toISOString(),
            }
          : session,
      ),
    }));
  },

  resetSessionCreation: (id) => {
    set((state) => ({
      sessions: state.sessions.map((session) =>
        session.id === id && session.creationState === "failed"
          ? {
              ...session,
              creationState: "pending" as const,
              creationError: undefined,
              updatedAt: new Date().toISOString(),
            }
          : session,
      ),
    }));
  },

  ensurePinnedSessionPlaceholder: (id) => {
    set((state) => {
      const existing = state.sessions.find((session) => session.id === id);
      if (existing) {
        if (existing.creationState || existing.pinnedLoadState === "loading") {
          return state;
        }
        return {
          sessions: state.sessions.map((session) =>
            session.id === id
              ? { ...session, pinnedLoadState: "loading" as const }
              : session,
          ),
        };
      }

      const now = new Date().toISOString();
      const placeholder: ChatSession = {
        id,
        title: DEFAULT_CHAT_TITLE,
        createdAt: now,
        updatedAt: now,
        messageCount: 0,
        pinnedLoadState: "loading",
      };
      return { sessions: [placeholder, ...state.sessions] };
    });
  },

  loadSessions: async () => {
    const loadEpoch = ++sessionLoadEpoch;
    set({ isLoading: true });
    try {
      const runSignalMark = sessionRunSignalMark();
      const page = await acpListSessionsPage();
      if (sessionLoadEpoch !== loadEpoch) return;
      set((state) =>
        state.hasStartedSessionPaging
          ? // A refresh: the first page again, for what changed since. Taking
            // its cursor would send the walk back to the second page every
            // minute, over pages the store already holds.
            mergeAcpSessions(state, page.sessions)
          : {
              ...mergeAcpSessionPage(state, page, null),
              hasStartedSessionPaging: true,
            },
      );
      // Before the sessions read as hydrated: a queue drain that wakes on
      // that must already see the chats the host is still running a turn in.
      applyListedHostRuns(page.sessions, runSignalMark);
      const { sessions, hasMoreSessions } = get();
      if (!hasMoreSessions) {
        // With the whole list in hand, an unread flag for an id the host does
        // not list belongs to a session that was archived away or deleted (in
        // this window or another one): nothing can ever open it to mark it
        // read, so it would sit in `flock:unread-sessions` forever. Only done
        // when there is no further page — a partial list would clear flags of
        // sessions that simply have not been loaded yet.
        useChatStore
          .getState()
          .pruneUnreadSessions(sessions.map((session) => session.id));
      }
    } catch (error) {
      if (sessionLoadEpoch === loadEpoch) {
        console.error("Failed to load sessions from ACP:", error);
      }
    } finally {
      if (sessionLoadEpoch === loadEpoch) {
        set({ isLoading: false, hasHydratedSessions: true });
      }
    }
  },

  loadMoreSessions: async () => {
    const { sessionPageCursor, hasMoreSessions, isLoadingMoreSessions } = get();
    if (isLoadingMoreSessions || !hasMoreSessions) {
      return;
    }

    set({ isLoadingMoreSessions: true });
    try {
      // A refresh that starts meanwhile leaves the cursor alone, so this page
      // is still the next one when it lands.
      const runSignalMark = sessionRunSignalMark();
      const page = await acpListSessionsPage({ cursor: sessionPageCursor });
      set((state) => mergeAcpSessionPage(state, page, sessionPageCursor));
      applyListedHostRuns(page.sessions, runSignalMark);
    } catch (error) {
      console.error("Failed to load more sessions from ACP:", error);
    } finally {
      set({ isLoadingMoreSessions: false });
    }
  },

  patchSession: (id, patch) => {
    if (Object.hasOwn(patch, "executionTarget")) {
      throw new Error(
        "Use replaceSessionExecutionTarget to change session execution state.",
      );
    }
    const includesReasoningEffort = patchIncludesReasoningEffort(patch);
    let sessionForWorkspacePersistence: ChatSession | null = null;
    set((state) => {
      const existing = findSessionById(state.sessions, id);
      if (!existing) {
        if (includesReasoningEffort) {
          logReasoningEffortInfo("patchSession missing session", {
            sessionId: shortLogId(id),
            patchHasReasoningEffort: patch.reasoningEffort !== undefined,
            ...reasoningEffortConfigLogFields("patch", patch.reasoningEffort),
          });
        }
        return state;
      }
      const reasoningEffortUnchanged =
        includesReasoningEffort &&
        sameReasoningEffortConfig(
          existing.reasoningEffort,
          patch.reasoningEffort,
        );
      if (reasoningEffortUnchanged && Object.keys(patch).length === 1) {
        return state;
      }
      // The live-subtitle path patches the streaming session once a second
      // with a value that is often the one it already has. Answering that
      // before merging skips a session-sized object spread and the workspace
      // backfill on every one of them.
      if (isPlainNoopSessionPatch(existing, patch)) {
        return state;
      }
      const effectivePatch = reasoningEffortUnchanged
        ? { ...patch, reasoningEffort: existing.reasoningEffort }
        : patch;
      const mergedBase: ChatSession = {
        ...existing,
        ...effectivePatch,
        updatedAt: patch.updatedAt ?? existing.updatedAt,
      };
      const merged =
        patch.workingDir !== undefined
          ? ensureWorkspaceAttachment(mergedBase, {
              path: patch.workingDir,
              source: "inferred",
              makeActive: true,
            })
          : withWorkspaceBackfill(mergedBase);
      let changed = false;
      for (const key of Object.keys(merged) as (keyof ChatSession)[]) {
        if (merged[key] !== existing[key]) {
          changed = true;
          break;
        }
      }
      if (!changed) {
        if (includesReasoningEffort) {
          logReasoningEffortInfo("patchSession unchanged", {
            sessionId: shortLogId(id),
            patchHasReasoningEffort: patch.reasoningEffort !== undefined,
            ...reasoningEffortConfigLogFields(
              "existing",
              existing.reasoningEffort,
            ),
            ...reasoningEffortConfigLogFields("patch", patch.reasoningEffort),
          });
        }
        return state;
      }
      if (includesReasoningEffort) {
        logReasoningEffortInfo("patchSession applied", {
          sessionId: shortLogId(id),
          patchHasReasoningEffort: patch.reasoningEffort !== undefined,
          ...reasoningEffortConfigLogFields(
            "previous",
            existing.reasoningEffort,
          ),
          ...reasoningEffortConfigLogFields("next", merged.reasoningEffort),
        });
      }
      if (
        patch.workingDir !== undefined ||
        patch.workspaceAttachments !== undefined ||
        patch.activeWorkspaceId !== undefined
      ) {
        sessionForWorkspacePersistence = merged;
      }
      return {
        sessions: state.sessions.map((session) =>
          session.id === id ? merged : session,
        ),
      };
    });
    if (sessionForWorkspacePersistence) {
      persistWorkspaceMetadataForSession(sessionForWorkspacePersistence);
    }
  },

  // Update a session's sidebar subtitle in place from raw message text, mirroring
  // the backend's last-message-snippet append path. Lets the subtitle track live
  // streamed text without an extra session/list load; the next full loadSessions()
  // still reconciles to the backend's canonical snippet.
  updateSessionSubtitleFromText: (sessionId, text) => {
    const snippet = messageSnippet(text);
    // Tool-only / thinking-only / image-only / whitespace-only messages produce
    // no snippet — leave the prior subtitle intact, never clear it. patchSession
    // guards an unknown id and compare-and-skips when the subtitle is unchanged.
    if (snippet === null) return;
    get().patchSession(sessionId, { subtitle: snippet });
  },

  addSession: (session) => {
    set((state) => {
      const existing = state.sessions.findIndex(
        (candidate) => candidate.id === session.id,
      );
      const backfilledSession = withWorkspaceBackfill(session);
      if (existing >= 0) {
        const updated = [...state.sessions];
        updated[existing] = withWorkspaceBackfill({
          ...updated[existing],
          ...backfilledSession,
          workspaceAttachments:
            updated[existing].workspaceAttachments ??
            backfilledSession.workspaceAttachments,
          activeWorkspaceId:
            updated[existing].activeWorkspaceId ??
            backfilledSession.activeWorkspaceId,
        });
        return { sessions: updated };
      }
      return { sessions: [backfilledSession, ...state.sessions] };
    });
  },

  removeSession: (id) => {
    noteSessionWorkState(id, "idle");
    set((state) => {
      const removed = withAgentChatsUnder(state.sessions, id);
      const nextSessions = state.sessions.filter(
        (session) => !removed.has(session.id),
      );
      const hasMutation = id in state.archiveMutationBySessionId;
      if (nextSessions.length === state.sessions.length && !hasMutation) {
        return state;
      }

      const { [id]: _workspace, ...activeWorkspaceBySession } =
        state.activeWorkspaceBySession;
      const { [id]: _mutation, ...archiveMutationBySessionId } =
        state.archiveMutationBySessionId;

      return {
        sessions: nextSessions,
        activeSessionId:
          state.activeSessionId && removed.has(state.activeSessionId)
            ? null
            : state.activeSessionId,
        activeWorkspaceBySession,
        archiveMutationBySessionId,
      };
    });
    useChatGoalStore.getState().clear(id);
    useChatLoopStore.getState().clear(id, automationCopy("chatDeleted"));
    void import("@/features/cron/cronRuntime").then(
      ({ handleSessionClosedForCron }) =>
        handleSessionClosedForCron(id, "deleted"),
    );
    removePersistedChatWorkspaceMetadata(id);
  },

  archiveSession: async (id, fallbackSession, observed) => {
    const storedSession = get().sessions.find(
      (candidate) => candidate.id === id,
    );
    const session = storedSession ?? fallbackSession;
    if (!session || session.id !== id) {
      throw new SessionNotFoundError(id);
    }
    const optimisticArchivedAt = new Date().toISOString();
    const operationId = ++archiveMutationOperationId;
    const mutation: ArchiveSessionMutation = {
      operationId,
      desiredState: "archived",
      optimisticArchivedAt,
      previousArchivedAt: getArchiveMutationRollbackArchivedAt(
        session,
        get().archiveMutationBySessionId[id],
      ),
      status: "pending",
    };
    set((state) => ({
      sessions: state.sessions.map((candidate) =>
        candidate.id === id
          ? { ...candidate, archivedAt: optimisticArchivedAt }
          : candidate,
      ),
      archiveMutationBySessionId: {
        ...state.archiveMutationBySessionId,
        [id]: mutation,
      },
    }));
    try {
      if (observed) {
        if (!(await acpArchiveSessionIfUnchanged(id, observed))) {
          set((state) => rollbackFailedArchiveMutation(state, id, operationId));
          return false;
        }
      } else {
        await acpArchiveSession(id);
      }
      if (get().archiveMutationBySessionId[id]?.operationId === operationId) {
        useChatGoalStore.getState().clear(id);
        useChatLoopStore.getState().clear(id, automationCopy("chatArchived"));
        void import("@/features/cron/cronRuntime").then(
          ({ handleSessionClosedForCron }) =>
            handleSessionClosedForCron(id, "archived"),
        );
      }
      set((state) => recordArchiveMutationSuccess(state, id, mutation));
      return observed ? true : undefined;
    } catch (error) {
      // Roll back only the archive flag; navigation/window cleanup is owned by
      // AppShell's archive transaction.
      set((state) => rollbackFailedArchiveMutation(state, id, operationId));
      throw error;
    }
  },

  unarchiveSession: async (id) => {
    const session = get().sessions.find((candidate) => candidate.id === id);
    if (!session) {
      return;
    }
    const operationId = ++archiveMutationOperationId;
    const mutation: ArchiveSessionMutation = {
      operationId,
      desiredState: "unarchived",
      previousArchivedAt: getArchiveMutationRollbackArchivedAt(
        session,
        get().archiveMutationBySessionId[id],
      ),
      status: "pending",
    };
    set((state) => ({
      sessions: state.sessions.map((candidate) =>
        candidate.id === id
          ? { ...candidate, archivedAt: undefined }
          : candidate,
      ),
      archiveMutationBySessionId: {
        ...state.archiveMutationBySessionId,
        [id]: mutation,
      },
    }));
    // The chat exists again, so a reply arriving before anyone opens it must
    // mark it unread; archiving had told the chat store to ignore its updates.
    const wasCleanedUp = useChatStore.getState().isSessionCleanedUp(id);
    useChatStore.getState().setSessionCleanedUp(id, false);
    try {
      await acpUnarchiveSession(session.id);
      set((state) => recordArchiveMutationSuccess(state, id, mutation));
    } catch (error) {
      set((state) => rollbackFailedArchiveMutation(state, id, operationId));
      useChatStore.getState().setSessionCleanedUp(id, wasCleanedUp);
      throw error;
    }
  },

  setActiveSession: (sessionId) => {
    if (get().activeSessionId === sessionId) return;
    set({ activeSessionId: sessionId });
  },

  setRightRailOpen: (open) => {
    persistRightRailOpenPreference(open);
    set({ isRightRailOpen: open });
  },

  setActiveWorkspace: (sessionId, context) => {
    set((state) => {
      const existing = state.activeWorkspaceBySession[sessionId];
      if (
        existing &&
        existing.path === context.path &&
        existing.branch === context.branch
      ) {
        return state;
      }
      return {
        activeWorkspaceBySession: {
          ...state.activeWorkspaceBySession,
          [sessionId]: context,
        },
      };
    });
  },

  clearActiveWorkspace: (sessionId) => {
    set((state) => {
      if (!(sessionId in state.activeWorkspaceBySession)) return state;
      const { [sessionId]: _, ...rest } = state.activeWorkspaceBySession;
      return { activeWorkspaceBySession: rest };
    });
  },

  attachWorkspace: (sessionId, workspace) => {
    let sessionForWorkspacePersistence: ChatSession | null = null;
    set((state) => {
      const existing = state.sessions.find(
        (session) => session.id === sessionId,
      );
      if (!existing) return state;

      const nextSession = ensureWorkspaceAttachment(existing, {
        path: workspace.path,
        source: workspace.source ?? "selected",
        kind: workspace.kind,
        branch: workspace.branch,
        repositoryPath: workspace.repositoryPath,
        worktreePath: workspace.worktreePath,
        lifecycle: workspace.lifecycle,
        usedByAgent: workspace.usedByAgent,
        makeActive: false,
      });
      sessionForWorkspacePersistence = nextSession;

      return {
        sessions: state.sessions.map((session) =>
          session.id === sessionId ? nextSession : session,
        ),
      };
    });
    if (sessionForWorkspacePersistence) {
      persistWorkspaceMetadataForSession(sessionForWorkspacePersistence);
    }
  },

  replaceWorkspaceAttachment: (sessionId, workspace) => {
    let sessionForWorkspacePersistence: ChatSession | null = null;
    set((state) => {
      const existing = state.sessions.find(
        (session) => session.id === sessionId,
      );
      if (!existing) return state;
      const attachments = getWorkspaceAttachments(existing);
      const oldIndex = attachments.findIndex(
        (attachment) => attachment.id === workspace.oldAttachmentId,
      );
      if (oldIndex < 0) return state;

      const replacementSession: ChatSession = ensureWorkspaceAttachment(
        { ...existing, workspaceAttachments: [] as WorkspaceAttachment[] },
        {
          path: workspace.path,
          source: workspace.source ?? "selected",
          kind: workspace.kind,
          branch: workspace.branch,
          repositoryPath: workspace.repositoryPath,
          worktreePath: workspace.worktreePath,
          lifecycle: workspace.lifecycle,
          usedByAgent: workspace.usedByAgent,
          makeActive: false,
        },
      );
      const replacement = replacementSession.workspaceAttachments?.[0];
      if (!replacement) return state;
      const duplicateBeforeOld = attachments
        .slice(0, oldIndex)
        .filter((attachment) =>
          isSameWorkspacePath(attachment.path, replacement.path),
        ).length;
      const remaining = attachments.filter(
        (attachment, index) =>
          index === oldIndex ||
          !isSameWorkspacePath(attachment.path, replacement.path),
      );
      const replacementIndex = oldIndex - duplicateBeforeOld;
      const nextAttachments = [...remaining];
      nextAttachments[replacementIndex] = replacement;
      const nextSession = withWorkspaceBackfill({
        ...existing,
        workspaceAttachments: nextAttachments,
        activeWorkspaceId:
          existing.activeWorkspaceId === workspace.oldAttachmentId
            ? replacement.id
            : existing.activeWorkspaceId,
      });
      sessionForWorkspacePersistence = nextSession;
      const active = state.activeWorkspaceBySession[sessionId];
      return {
        sessions: state.sessions.map((session) =>
          session.id === sessionId ? nextSession : session,
        ),
        activeWorkspaceBySession:
          active &&
          isSameWorkspacePath(active.path, attachments[oldIndex]?.path)
            ? {
                ...state.activeWorkspaceBySession,
                [sessionId]: {
                  path: replacement.path,
                  branch: replacement.branch ?? null,
                },
              }
            : state.activeWorkspaceBySession,
      };
    });
    if (sessionForWorkspacePersistence) {
      persistWorkspaceMetadataForSession(sessionForWorkspacePersistence);
    }
  },

  removeWorkspaceAttachment: (sessionId, attachmentId) => {
    let sessionForWorkspacePersistence: ChatSession | null = null;
    set((state) => {
      const existing = state.sessions.find(
        (session) => session.id === sessionId,
      );
      if (!existing) return state;

      const removedWorkspacePath =
        getWorkspaceAttachments(existing).find(
          (attachment) => attachment.id === attachmentId,
        )?.path ??
        (attachmentId.startsWith("path:")
          ? attachmentId.slice("path:".length)
          : null);
      const nextSession = removeWorkspaceAttachment(existing, { attachmentId });
      sessionForWorkspacePersistence = nextSession;
      const activeWorkspace = state.activeWorkspaceBySession[sessionId];
      const shouldClearActiveWorkspace =
        activeWorkspace &&
        isSameWorkspacePath(activeWorkspace.path, removedWorkspacePath);
      const activeWorkspaceBySession = shouldClearActiveWorkspace
        ? Object.fromEntries(
            Object.entries(state.activeWorkspaceBySession).filter(
              ([activeSessionId]) => activeSessionId !== sessionId,
            ),
          )
        : state.activeWorkspaceBySession;

      return {
        sessions: state.sessions.map((session) =>
          session.id === sessionId ? nextSession : session,
        ),
        activeWorkspaceBySession,
      };
    });
    if (sessionForWorkspacePersistence) {
      persistWorkspaceMetadataForSession(sessionForWorkspacePersistence);
    }
  },

  markWorkspaceUsedByAgent: (sessionId, path, source) => {
    let sessionForWorkspacePersistence: ChatSession | null = null;
    set((state) => {
      const existing = state.sessions.find(
        (session) => session.id === sessionId,
      );
      if (!existing) return state;

      const activeWorkspacePath =
        state.activeWorkspaceBySession[sessionId]?.path;
      const workspacePath = path ?? activeWorkspacePath ?? null;
      if (!workspacePath) {
        const workspaceAttachments = getWorkspaceAttachments(existing);
        if (workspaceAttachments.length === 0) {
          return state;
        }
        const nextSession = withWorkspaceBackfill({
          ...existing,
          workspaceAttachments: workspaceAttachments.map((attachment) => ({
            ...attachment,
            usedByAgent: true,
          })),
        });
        // Persisting is still asked for: it is a no-op when the stored copy
        // matches, and it repairs one that went missing.
        sessionForWorkspacePersistence = nextSession;
        if (sameWorkspaceFields(existing, nextSession)) return state;

        return {
          sessions: state.sessions.map((session) =>
            session.id === sessionId ? nextSession : session,
          ),
        };
      }

      const nextSession = ensureWorkspaceAttachment(existing, {
        path: workspacePath,
        source: source ?? (activeWorkspacePath ? "selected" : "inferred"),
        usedByAgent: true,
        makeActive: true,
      });
      sessionForWorkspacePersistence = nextSession;
      if (sameWorkspaceFields(existing, nextSession)) return state;

      return {
        sessions: state.sessions.map((session) =>
          session.id === sessionId ? nextSession : session,
        ),
      };
    });
    if (sessionForWorkspacePersistence) {
      persistWorkspaceMetadataForSession(sessionForWorkspacePersistence);
    }
  },

  replaceSessionExecutionTarget: (sessionId, target) => {
    const normalizedTarget = target
      ? normalizeSessionExecutionTarget(target)
      : undefined;
    set((state) => {
      const existing = state.sessions.find(
        (session) => session.id === sessionId,
      );
      if (!existing) {
        return state;
      }
      const replacement = withExecutionTarget(existing, normalizedTarget, "ui");
      if (replacement === existing) {
        return state;
      }
      return {
        sessions: state.sessions.map((session) =>
          session.id === sessionId ? replacement : session,
        ),
      };
    });
  },

  hydrateSessionExecutionTarget: (sessionId, target) => {
    const normalizedTarget = normalizeSessionExecutionTarget(target);
    set((state) => {
      const existing = state.sessions.find(
        (session) => session.id === sessionId,
      );
      if (!existing || existing.executionTargetSource === "ui") {
        return state;
      }
      const replacement = withExecutionTarget(
        existing,
        normalizedTarget,
        "acp",
      );
      if (replacement === existing) return state;
      return {
        sessions: state.sessions.map((session) =>
          session.id === sessionId ? replacement : session,
        ),
      };
    });
  },

  getSession: (id) => findSessionById(get().sessions, id),

  getActiveSession: () => {
    const { activeSessionId, sessions } = get();
    if (!activeSessionId) return null;
    return findSessionById(sessions, activeSessionId) ?? null;
  },

  getArchivedSessions: () =>
    get().sessions.filter((session) => !!session.archivedAt),
}));
