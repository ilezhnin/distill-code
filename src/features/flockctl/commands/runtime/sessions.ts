import { isSessionRunning } from "@/features/chat/lib/sessionActivity";
import {
  mergeAcpSessionInfo,
  mergeAcpSessions,
} from "@/features/chat/lib/acpSessionMapping";
import {
  type ChatSession,
  useChatSessionStore,
} from "@/features/chat/stores/chatSessionStore";
import { useChatStore } from "@/features/chat/stores/chatStore";
import {
  accountQuotaWaitData,
  providerWaitReason,
  type ProviderWaitReason,
  useAccountQuotaWaitStore,
} from "@/features/chat/lib/accountQuotaWait";
import {
  acpGetSessionInfo,
  acpListSessionsPage,
  type AcpSessionInfo,
  type AcpSessionsPage,
} from "@/shared/api/acp";
import { useAgentNodeStore } from "@/features/conductor/agentNodeStore";
import { isWorkingStatus } from "@/features/conductor/brigadeActivity";
import { sessionNotFoundMessage } from "../helpers";
import { resetTimeIso } from "./providers";
import { CommandError } from "../types";
import { DEFAULT_HARNESS_ID } from "@/features/providers/curatedProviders";

/** The host's own rows from the last read, keyed by session id. */
export type HostSessionInfoById = Map<string, AcpSessionInfo>;

/** Walks the whole session table. Only for reads that genuinely need it —
 *  `project get` counts a project's sessions and resolves group membership. */
export async function loadAllSessionsForFlockctl(): Promise<HostSessionInfoById> {
  return loadSessionsForFlockctl(null);
}

/**
 * Loads only as much of the session table as a `--limit`ed list can show:
 * paging stops once `rowLimit` unarchived rows have been fetched, or the host
 * says there are no more of them. An unlimited list passes `Infinity` and
 * reads every unarchived row, never the archived pages behind them.
 *
 * Safe because the host lists unarchived sessions first, `ORDER BY updated_at
 * DESC`, and the renderer ranks by last activity, which a session's
 * `updated_at` always covers — a session cannot rank above one we already
 * fetched without having been updated more recently. Only for an unfiltered
 * list: a `--query` or `--project-id` match can sit on any page, so those
 * still need the full table.
 */
export async function loadRecentSessionsForFlockctl(
  rowLimit: number,
): Promise<HostSessionInfoById> {
  return loadSessionsForFlockctl(rowLimit);
}

async function loadSessionsForFlockctl(
  rowLimit: number | null,
): Promise<HostSessionInfoById> {
  try {
    const rows: AcpSessionInfo[] = [];
    let cursor: string | null = null;
    let previousCursor: string | null = null;
    let unarchivedRows = 0;

    for (;;) {
      const page: AcpSessionsPage = await acpListSessionsPage({ cursor });
      rows.push(...page.sessions);
      unarchivedRows += page.sessions.filter(
        (session) => session.archivedAt == null,
      ).length;
      const nextCursor = page.nextCursor ?? null;
      // The same guard mergeAcpSessionPage applies when it computes
      // hasMoreSessions: a host that keeps handing back the cursor it was
      // given must not spin this loop forever.
      if (!nextCursor || nextCursor === previousCursor) break;
      if (
        rowLimit != null &&
        (unarchivedRows >= rowLimit || page.activeComplete === true)
      ) {
        break;
      }
      previousCursor = nextCursor;
      cursor = nextCursor;
    }

    // One setState for all pages. The sidebar subscribes to this store, so a
    // write per page made every `flockctl session list` cost one full sidebar
    // re-render per 200 sessions — visible as composer jank while an agent
    // polls and the operator types. The rows go in and the store's own place
    // in the list stays put: where this read stopped is not which pages the
    // store holds, and taking its cursor would send the sidebar back over
    // them after every poll.
    useChatSessionStore.setState((state) => ({
      ...mergeAcpSessions(state, rows),
      hasHydratedSessions: true,
      isLoading: false,
    }));
    // The chat store has no place for the host's acknowledged run settings of
    // a chat nobody opened, so the rows this read fetched are handed back to
    // the command that asked for them instead.
    return new Map(rows.map((session) => [session.sessionId, session]));
  } catch (error) {
    throw new CommandError(
      "backend_read_failed",
      `Failed to read sessions from the app backend: ${String(error)}`,
    );
  }
}

export async function loadSessionForFlockctl(
  sessionId: string,
): Promise<AcpSessionInfo> {
  try {
    const session = await acpGetSessionInfo(sessionId);
    useChatSessionStore.setState((state) =>
      mergeAcpSessionInfo(state, session),
    );
    return session;
  } catch (error) {
    if (isAcpResourceNotFound(error)) {
      throw new CommandError(
        "session_not_found",
        sessionNotFoundMessage(sessionId),
      );
    }
    throw new CommandError(
      "backend_read_failed",
      `Failed to read session from the app backend: ${String(error)}`,
    );
  }
}

function isAcpResourceNotFound(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === -32002
  );
}

export function requireSession(sessionId: string): ChatSession {
  const session = useChatSessionStore.getState().getSession(sessionId);
  if (!session) {
    throw new CommandError(
      "session_not_found",
      sessionNotFoundMessage(sessionId),
    );
  }
  return session;
}

/**
 * Refuses the chat of an agent that works inside another chat's session: it
 * has no session of its own to act on, and that other chat steers and stops it.
 */
export function refuseHarnessAgent(sessionId: string, verb: string): void {
  const agent = useChatSessionStore
    .getState()
    .getSession(sessionId)?.harnessAgent;
  if (!agent) return;
  throw new CommandError(
    "invalid_args",
    `Refusing to ${verb} session "${sessionId}": its agent works inside session "${agent.rootSessionId}" and has none of its own. Send the request to that session, which runs the agent.`,
  );
}

export function refuseRunningTarget(sessionId: string, verb: string): void {
  const runtime = useChatStore.getState().getSessionRuntime(sessionId);
  if (isSessionRunning(runtime.chatState) || runtime.isRunCancellationPending) {
    throw new CommandError(
      "target_session_running",
      `Refusing to ${verb} session "${sessionId}" while its agent is running or cancellation is pending; wait for the turn to finish or ask the user.`,
    );
  }
}

/**
 * Refuses a flockctl mutation that would hide a chat still running shells.
 *
 * Archiving a chat in the app stops its terminals, because a shell under a
 * chat that has left the sidebar is a process with no UI to stop it. That is
 * an unrecoverable loss — a dev server, a build, a migration — and unarchiving
 * restores nothing, so only the operator may cause it. flockctl is declared
 * non-destructive and its help promises it never discards local work, so it
 * archives without the stop and refuses while shells are live instead of
 * leaving orphans behind.
 */
export async function refuseChatWithLiveTerminals(
  sessionId: string,
  verb: string,
): Promise<void> {
  const { getChatSessionIdsWithTerminals } = await import(
    "@/features/terminal/lib/terminalSessionManager"
  );
  if (!getChatSessionIdsWithTerminals().has(sessionId)) {
    return;
  }
  throw new CommandError(
    "session_has_terminals",
    `Refusing to ${verb} session "${sessionId}" because it still has running terminals; archiving hides the chat and flockctl will not stop the shells. Ask the user to close the terminals, or to archive the chat in the app.`,
  );
}

/**
 * Why a session's queue is held for its provider, or null when it is not:
 * "allowance_spent" until its account's allowance resets at `until` (null
 * when the provider gave no time), or "rate_limited" or "service_down" until
 * the app sends the message again at `until`. A message in that queue does not
 * run before then.
 */
export interface ProviderWait {
  reason: (typeof WAIT_REASON_WIRE)[ProviderWaitReason];
  until: string | null;
}

/** The commands' words for each reason a queue waits for its provider. */
export const WAIT_REASON_WIRE = {
  quota: "allowance_spent",
  rate_limit: "rate_limited",
  outage: "service_down",
} as const satisfies Record<ProviderWaitReason, string>;

export function sessionProviderWait(sessionId: string): ProviderWait | null {
  const wait = useAccountQuotaWaitStore.getState().waits[sessionId];
  if (!wait) return null;
  const until = wait.reason === "quota" ? wait.resetAt : wait.retryAt;
  return {
    reason: WAIT_REASON_WIRE[wait.reason],
    until: until ? new Date(until).toISOString() : null,
  };
}

/**
 * The wait a session's queue is held for, from the app's record of it, or
 * from the host's refusal `error` when the record is not there.
 */
export function providerWaitAfter(
  sessionId: string,
  error?: unknown,
): ProviderWait | null {
  const recorded = sessionProviderWait(sessionId);
  if (recorded) return recorded;
  const data = accountQuotaWaitData(error);
  if (!data) return null;
  const reason = providerWaitReason(data);
  return {
    reason: WAIT_REASON_WIRE[reason],
    until: reason === "quota" ? resetTimeIso(data.nextReset) : null,
  };
}

export function sessionMetadata(
  session: ChatSession,
  hostSession?: AcpSessionInfo,
) {
  const runtime = useChatStore.getState().getSessionRuntime(session.id);
  const queuedMessages =
    useChatStore.getState().queuedMessageBySession[session.id]?.length ?? 0;
  const node = useAgentNodeStore.getState().nodesById[session.id];
  // The window keeps no live state for an agent inside another chat until its
  // own chat is opened; its node says whether it works.
  const chatState =
    node?.managedBy === "harness" && isWorkingStatus(node.status)
      ? "streaming"
      : runtime.chatState;
  return {
    session_id: session.id,
    title: session.title,
    // The chat this session was started under — by a conductor's wave, by
    // `session create --parent-session-id` or as an agent inside that chat —
    // so a conductor can tell which sessions are its own workers. null is an
    // independent chat.
    parent_session_id: node?.parentSessionId ?? null,
    wave_id: node?.waveId ?? null,
    wave_step: typeof node?.stepIndex === "number" ? node.stepIndex + 1 : null,
    harness_id: session.executionTarget?.harnessId ?? DEFAULT_HARNESS_ID,
    model_id: session.executionTarget?.modelId ?? null,
    // The host's value is what the bridge last acknowledged for this chat, so
    // it answers even for a chat nobody has opened in this window. The
    // window's live menu only fills in for a host that does not say.
    effort:
      hostSession?.reasoningEffort ??
      session.reasoningEffort?.currentValue ??
      null,
    fast_mode: hostSession?.fastMode ?? session.fastMode?.enabled ?? null,
    agent_id: session.personaId ?? null,
    project_id: session.projectId ?? null,
    working_dir: session.workingDir ?? null,
    created_at: session.createdAt,
    updated_at: session.updatedAt,
    archived: session.archivedAt != null,
    is_running: isSessionRunning(chatState) || runtime.isRunCancellationPending,
    // Kept in the flockctl result shape; sessions only ever live in the main
    // window now that pop-out session windows are gone.
    is_open_in_window: false,
    chat_state: chatState,
    message_count: session.messageCount,
    // An idle chat with messages waiting is not finished: its queue may be
    // held for its provider (`provider_wait`) or about to send.
    queued_messages: queuedMessages,
    provider_wait: sessionProviderWait(session.id),
  };
}
