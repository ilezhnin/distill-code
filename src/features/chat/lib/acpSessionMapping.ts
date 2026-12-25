import type { AcpSessionInfo, AcpSessionsPage } from "@/shared/api/acp";
import type {
  ArchiveMutationBySessionId,
  ArchiveSessionMutation,
  ChatSession,
} from "@/features/chat/stores/chatSessionStore";
import type { WorkspaceAttachment } from "@/shared/types/chat";
import { compareSessionsByActivityDesc } from "@/features/chat/lib/sessionActivity";
import { sameSessionExecutionTarget } from "@/features/chat/lib/sessionExecutionTarget";
import {
  DEFAULT_CHAT_TITLE,
  normalizeAcpTitle,
} from "@/features/chat/lib/sessionTitle";
import { withWorkspaceBackfill } from "@/features/chat/lib/workspaceAttachments";
import {
  loadPersistedChatWorkspaceMetadata,
  readAllPersistedChatWorkspaceMetadata,
  type PersistedChatWorkspaceMetadata,
} from "@/features/chat/stores/workspaceAttachmentPersistence";
import { executionTargetFromHostSession } from "@/features/chat/lib/hostExecutionTarget";

interface SessionPageState {
  sessions: ChatSession[];
  archiveMutationBySessionId: ArchiveMutationBySessionId;
  sessionPageCursor: string | null;
  hasMoreSessions: boolean;
  /**
   * Whether a chat that is not archived may still be on a page not yet read.
   * The host lists those chats first, so this turns false pages before
   * `hasMoreSessions` does: the rest of the list is the archive.
   */
  hasMoreActiveSessions: boolean;
}

export function acpSessionToChatSession(session: AcpSessionInfo): ChatSession {
  return mapAcpSessionToChatSession(session);
}

function mapAcpSessionToChatSession(
  session: AcpSessionInfo,
  batchContext?: {
    now: string;
    metadataBySession: Record<string, PersistedChatWorkspaceMetadata>;
  },
): ChatSession {
  const now = batchContext?.now ?? new Date().toISOString();
  const persistedWorkspaceMetadata = batchContext
    ? (batchContext.metadataBySession[session.sessionId] ?? null)
    : loadPersistedChatWorkspaceMetadata(session.sessionId);
  const executionTarget = executionTargetFromHostSession({
    providerId: session.providerId ?? undefined,
    modelId: session.modelId ?? undefined,
  });
  return withWorkspaceBackfill({
    id: session.sessionId,
    executionOwner: session.executionOwner,
    // An untitled chat is a default-titled one, so its first message still
    // names it (sendCore) instead of leaving a literal "Untitled" behind.
    title:
      (session.userSetName
        ? session.title
        : normalizeAcpTitle(session.title)) ?? DEFAULT_CHAT_TITLE,
    projectId: session.projectId ?? undefined,
    ...(session.accountId !== undefined
      ? { accountId: session.accountId }
      : {}),
    executionTarget,
    executionTargetSource: executionTarget ? "acp" : undefined,
    personaId: session.personaId ?? undefined,
    workingDir: session.workingDir ?? undefined,
    workspaceAttachments: persistedWorkspaceMetadata?.workspaceAttachments,
    activeWorkspaceId: persistedWorkspaceMetadata?.activeWorkspaceId,
    createdAt: session.createdAt ?? session.updatedAt ?? now,
    updatedAt: session.updatedAt ?? now,
    lastMessageAt: session.lastMessageAt ?? undefined,
    archivedAt: session.archivedAt ?? undefined,
    messageCount: session.messageCount,
    subtitle: session.subtitle ?? undefined,
    userSetName: session.userSetName,
    // `null` ("no run") is as meaningful as a run id here, so it is kept as
    // sent; only an absent field leaves the previous answer standing.
    ...(session.activeRunId !== undefined
      ? { activeRunId: session.activeRunId }
      : {}),
    ...(session.harnessAgent ? { harnessAgent: session.harnessAgent } : {}),
  });
}

function sameChatSessionField(
  key: keyof ChatSession,
  left: ChatSession,
  right: ChatSession,
): boolean {
  if (key === "executionOwner") {
    return (
      left.executionOwner?.kind === right.executionOwner?.kind &&
      left.executionOwner?.id === right.executionOwner?.id
    );
  }
  if (key === "executionTarget") {
    return sameSessionExecutionTarget(
      left.executionTarget,
      right.executionTarget,
    );
  }
  if (key === "workspaceAttachments") {
    return sameWorkspaceAttachmentLists(
      left.workspaceAttachments,
      right.workspaceAttachments,
    );
  }
  if (key === "harnessAgent") {
    return sameHarnessAgent(left.harnessAgent, right.harnessAgent);
  }
  return left[key] === right[key];
}

function sameHarnessAgent(
  left: ChatSession["harnessAgent"],
  right: ChatSession["harnessAgent"],
): boolean {
  if (!left || !right) return left === right;
  // Every row is read by one schema, so both have the same fields.
  return (Object.keys(left) as (keyof typeof left)[]).every(
    (key) => left[key] === right[key],
  );
}

/**
 * Whether two session rows say the same thing.
 *
 * `loadSessions` maps every listed session into a fresh object every 60 s (and
 * on every window focus). Handing those out replaces `sessions` and every
 * session object in it, so every list subscriber re-renders and every `useMemo`
 * keyed on a session recomputes — for data that is almost always identical.
 * Three fields are rebuilt by the mapping itself and so are compared by value:
 * `executionTarget` (built per row from the host's provider/model),
 * `workspaceAttachments` (normalized into new objects on every backfill) and
 * `harnessAgent` (read anew from every row).
 */
function sameChatSession(left: ChatSession, right: ChatSession): boolean {
  const leftKeys = Object.keys(left) as (keyof ChatSession)[];
  for (let i = 0; i < leftKeys.length; i += 1) {
    const key = leftKeys[i];
    if (!sameChatSessionField(key, left, right)) return false;
  }
  const rightKeys = Object.keys(right) as (keyof ChatSession)[];
  for (let i = 0; i < rightKeys.length; i += 1) {
    const key = rightKeys[i];
    if (!Object.hasOwn(left, key) && !sameChatSessionField(key, left, right)) {
      return false;
    }
  }
  return true;
}

function sameWorkspaceAttachmentLists(
  left: ChatSession["workspaceAttachments"],
  right: ChatSession["workspaceAttachments"],
): boolean {
  if (left === right) return true;
  if (!left || !right || left.length !== right.length) return false;
  return left.every((attachment, index) => {
    const other = right[index];
    if (attachment === other) return true;
    if (!other) return false;
    const leftKeys = Object.keys(attachment) as (keyof WorkspaceAttachment)[];
    for (let i = 0; i < leftKeys.length; i += 1) {
      const key = leftKeys[i];
      if (attachment[key] !== other[key]) return false;
    }
    const rightKeys = Object.keys(other) as (keyof WorkspaceAttachment)[];
    for (let i = 0; i < rightKeys.length; i += 1) {
      const key = rightKeys[i];
      if (!Object.hasOwn(attachment, key) && attachment[key] !== other[key]) {
        return false;
      }
    }
    return true;
  });
}

function mergeSessionMetadata(
  existingSessions: ChatSession[],
  loadedSessions: ChatSession[],
  archiveMutationBySessionId: ArchiveMutationBySessionId,
): Pick<SessionPageState, "sessions" | "archiveMutationBySessionId"> {
  const byId = new Map<string, ChatSession>();
  const mutationConfirmationBySessionId = new Map<string, boolean>();
  let anyRowChanged = false;

  for (const session of existingSessions) {
    byId.set(session.id, session);
  }

  for (const loadedSession of loadedSessions) {
    const mutation = archiveMutationBySessionId[loadedSession.id];
    const confirmed = mutation
      ? isArchiveMutationConfirmed(loadedSession, mutation)
      : false;
    const session = mutation
      ? reconcileArchiveMutation(loadedSession, mutation, confirmed)
      : loadedSession;
    if (mutation) {
      mutationConfirmationBySessionId.set(session.id, confirmed);
    }

    const existing = byId.get(loadedSession.id);
    // ACP list/get metadata is discovery state. Once the renderer owns a
    // provider/model selection, preserve the complete tuple so an older list
    // response cannot replace a newer picker choice. A selection-less pinned
    // placeholder still hydrates from ACP on first resolution.
    const preserveUiTarget = existing?.executionTargetSource === "ui";
    const executionTarget = preserveUiTarget
      ? existing.executionTarget
      : session.executionTarget;
    const executionTargetSource = preserveUiTarget
      ? existing.executionTargetSource
      : session.executionTargetSource;
    const personaId = session.personaId ?? existing?.personaId;
    const merged = withWorkspaceBackfill({
      ...existing,
      ...session,
      executionTarget,
      executionTargetSource,
      personaId,
      workspaceAttachments:
        existing?.workspaceAttachments ?? session.workspaceAttachments,
      activeWorkspaceId:
        existing?.activeWorkspaceId ?? session.activeWorkspaceId,
      creationState: undefined,
      creationError: undefined,
    });
    // Keeping the existing object when nothing changed is what keeps a refresh
    // that found no news from re-rendering every list subscriber.
    const resolved =
      existing && sameChatSession(existing, merged) ? existing : merged;
    if (resolved !== existing) {
      anyRowChanged = true;
    }
    byId.set(session.id, resolved);
  }

  let nextArchiveMutationBySessionId = archiveMutationBySessionId;
  for (const [sessionId, confirmed] of mutationConfirmationBySessionId) {
    if (!confirmed) continue;
    // Succeeded mutations stay until this exact row confirms, so paged-out
    // sessions remain protected from later stale loadMore rows.
    if (nextArchiveMutationBySessionId === archiveMutationBySessionId) {
      nextArchiveMutationBySessionId = { ...archiveMutationBySessionId };
    }
    delete nextArchiveMutationBySessionId[sessionId];
  }

  if (!anyRowChanged && byId.size === existingSessions.length) {
    return {
      sessions: existingSessions,
      archiveMutationBySessionId: nextArchiveMutationBySessionId,
    };
  }

  const sessions = [...byId.values()].sort(compareSessionsByActivityDesc);
  const unchanged =
    sessions.length === existingSessions.length &&
    sessions.every((session, index) => session === existingSessions[index]);

  return {
    // Same rows in the same order: hand back the array the store already has,
    // so `selectSessions` subscribers do not re-render for a refresh that found
    // nothing new.
    sessions: unchanged ? existingSessions : sessions,
    archiveMutationBySessionId: nextArchiveMutationBySessionId,
  };
}

export function mergeAcpSessionInfo(
  state: Pick<SessionPageState, "sessions" | "archiveMutationBySessionId">,
  session: AcpSessionInfo,
): Pick<SessionPageState, "sessions" | "archiveMutationBySessionId"> {
  return mergeAcpSessions(state, [session]);
}

/**
 * Folds rows the host listed into the store without touching how far the
 * store's own walk through the list has got.
 *
 * For every read that is not that walk: a refresh of the first page, a
 * `flockctl` read that pages on its own. Their cursors say where that read
 * stopped, not which pages the store holds, so taking one would send the
 * sidebar back over pages it already has.
 */
export function mergeAcpSessions(
  state: Pick<SessionPageState, "sessions" | "archiveMutationBySessionId">,
  sessions: AcpSessionInfo[],
): Pick<SessionPageState, "sessions" | "archiveMutationBySessionId"> {
  const batchContext = {
    now: new Date().toISOString(),
    metadataBySession: readAllPersistedChatWorkspaceMetadata(),
  };
  return mergeSessionMetadata(
    state.sessions,
    sessions.map((session) =>
      mapAcpSessionToChatSession(session, batchContext),
    ),
    state.archiveMutationBySessionId,
  );
}

function isArchiveMutationConfirmed(
  session: ChatSession,
  mutation: ArchiveSessionMutation,
): boolean {
  if (mutation.status !== "succeeded") {
    return false;
  }
  if (mutation.desiredState === "archived") {
    return session.archivedAt !== undefined;
  }
  return session.archivedAt === undefined;
}

function reconcileArchiveMutation(
  session: ChatSession,
  mutation: ArchiveSessionMutation,
  confirmed: boolean,
): ChatSession {
  if (confirmed) {
    return session;
  }
  // Local intent wins over conflicting ACP list data; ACP does not expose a
  // version that distinguishes stale pages from another client flipping state.
  return {
    ...session,
    archivedAt:
      mutation.desiredState === "archived"
        ? mutation.optimisticArchivedAt
        : undefined,
  };
}

export function mergeAcpSessionPage(
  state: Pick<SessionPageState, "sessions" | "archiveMutationBySessionId">,
  page: AcpSessionsPage,
  previousCursor: string | null,
): SessionPageState {
  const { nextCursor } = page;
  const repeatedCursor =
    nextCursor != null &&
    previousCursor != null &&
    nextCursor === previousCursor;
  if (repeatedCursor) {
    console.warn(
      "ACP session/list returned the same pagination cursor; stopping pagination to avoid an infinite loop.",
    );
  }
  const hasMoreSessions = nextCursor != null && !repeatedCursor;
  const merged = mergeAcpSessions(state, page.sessions);

  return {
    sessions: merged.sessions,
    archiveMutationBySessionId: merged.archiveMutationBySessionId,
    sessionPageCursor: hasMoreSessions ? nextCursor : null,
    hasMoreSessions,
    // Without the host's word that the unarchived chats are all in, only the
    // end of the list proves it.
    hasMoreActiveSessions: hasMoreSessions && page.activeComplete !== true,
  };
}
