import { useAgentStore } from "@/features/agents/stores/agentStore";
import {
  needsInitialChatExecutor,
  prepareQueuedInitialChatExecutor,
} from "./chatExecutorDispatch";
import { listPersonas } from "@/shared/api/agents";
import type { Persona } from "@/shared/types/agents";
import { listProjects } from "@/features/projects/api/projects";
import { useProjectStore } from "@/features/projects/stores/projectStore";
import { resolveSessionCwd } from "@/features/projects/lib/sessionCwdSelection";
import { listSkills } from "@/features/skills/api/skills";
import { formatAvailableSkillsCatalogPrompt } from "@/features/skills/lib/skillChatPrompt";
import {
  composeSystemPrompt,
  formatPersonaSystemPrompt,
} from "@/features/projects/lib/chatProjectContext";

import { loadWorkspaceInstructionFiles } from "@/features/chat/api/workspaceContext";
import { deferForAccountQuota } from "@/features/chat/lib/accountQuotaWait";
import { sendPromptInBackground } from "@/features/chat/lib/backgroundSend";
import { composeBuilderSendOptions } from "@/features/chat/hooks/useBuilderSendInterceptor";
import { getAgentBuilderQueuePreparedTargetPath } from "@/features/chat/lib/agentBuilderQueueReadiness";
import { queuedMessageRequestKey } from "@/features/chat/lib/queuedMessageAttemptOwnership";
import { QueuedSessionNotReadyError } from "@/features/chat/lib/queuedMessageReadiness";
import { loadSessionMessages } from "@/features/chat/lib/sessionActivation";
import {
  SessionDispatchContentionError,
  SessionDispatchCreationIncompleteError,
  SessionDispatchMissingError,
  SessionDispatchUnresolvedError,
} from "@/features/chat/lib/sessionDispatchAcquisition";
import {
  acquireSessionDispatchTarget,
  throwIfPreparationFailed,
  transitionSessionTarget,
} from "@/features/chat/lib/sessionTargetCoordinator";
import { applyPendingSessionWorkspaceActivation } from "@/features/chat/lib/sessionWorkspaceActivation";
import {
  formatIncludedWorkspacesPrompt,
  getWorkspaceAttachments,
} from "@/features/chat/lib/workspaceAttachments";
import { formatWorkspaceInstructionsPrompt } from "@/features/chat/lib/workspaceContextPrompt";
import { sessionProjectInstructionsPrompt } from "@/features/chat/lib/projectInstructionsPrompt";
import {
  composeGatedMemorySection,
  getMemoryPreferences,
} from "@/features/memory/lib/memoryPreferences";
import { archivedCountForProject } from "@/features/memory/lib/memoryPrompt";
import { sessionProjectWikiPrompt } from "@/features/memory/lib/projectWikiPrompt";
import { sessionSpawnPolicyPrompt } from "@/features/conductor/spawnAcl";
import {
  isWaveExecutorSession,
  sessionMemoryWriteAccess,
} from "@/features/memory/lib/memoryWriteAccess";
import { useMemoryStore } from "@/features/memory/stores/memoryStore";
import {
  type ChatSession,
  useChatSessionStore,
} from "@/features/chat/stores/chatSessionStore";
import type { QueuedMessageRecord } from "@/features/chat/stores/chatStore";

import type { SessionExecutionTarget } from "@/features/chat/lib/sessionExecutionTarget";
import { hostSelectionFromExecutionTarget } from "@/features/chat/lib/hostExecutionTarget";
import { sameModelIdentity } from "@/shared/lib/foldedModelId";

async function findPersona(
  personaId: string,
  sessionId?: string,
): Promise<Persona> {
  const cached = useAgentStore.getState().getPersonaById(personaId);
  const projectId = sessionId
    ? useChatSessionStore.getState().getSession(sessionId)?.projectId
    : undefined;
  const root = projectId
    ? useProjectStore
        .getState()
        .projects.find((project) => project.id === projectId)?.workingDirs?.[0]
    : undefined;
  if (root && typeof window !== "undefined" && window.__TAURI_INTERNALS__) {
    const personas = await listPersonas(root);
    const persona =
      personas.find((candidate) => candidate.id === personaId) ??
      (cached
        ? personas.find(
            (candidate) => candidate.displayName === cached.displayName,
          )
        : undefined);
    if (persona) return persona;
  }
  if (cached) {
    return cached;
  }

  const personas = await listPersonas();
  useAgentStore.getState().setPersonas(personas);
  const persona = personas.find((candidate) => candidate.id === personaId);
  if (!persona) {
    throw new Error(`No agent "${personaId}".`);
  }
  return persona;
}

/**
 * Whether two targets name the same place to send a queued message.
 *
 * The model is compared by identity, not spelling. A session whose
 * `session/load` replays events recorded while the effort was folded into the
 * model id can report `gpt-5.6-sol[low]` for the `gpt-5.6-sol` a message was
 * leased on. That is the same model — effort is a run setting, not part of the
 * target — and reading it as a newer selection would park the message as
 * superseded.
 */
function sameDispatchTarget(
  left: SessionExecutionTarget | null | undefined,
  right: SessionExecutionTarget | null | undefined,
): boolean {
  return (
    left?.harnessId === right?.harnessId &&
    left?.modelProviderId === right?.modelProviderId &&
    sameModelIdentity(left?.modelId, right?.modelId)
  );
}

export function queuedDispatchTargetMatches(
  actual: SessionExecutionTarget | undefined,
  expected: SessionExecutionTarget,
): boolean {
  return (
    sameDispatchTarget(actual, expected) ||
    (expected.modelId === undefined &&
      actual?.harnessId === expected.harnessId &&
      actual.modelProviderId === expected.modelProviderId)
  );
}

function assertSessionExecutionTarget(
  sessionId: string,
  expectedTarget: SessionExecutionTarget,
): void {
  if (
    queuedDispatchTargetMatches(
      useChatSessionStore.getState().getSession(sessionId)?.executionTarget,
      expectedTarget,
    )
  ) {
    return;
  }
  throw new Error("Session preparation was superseded by a newer selection.");
}

function hasUiOwnedUnresolvedTarget(session?: ChatSession): boolean {
  return session?.executionTargetSource === "ui" && !session.executionTarget;
}

export {
  SessionDispatchContentionError,
  SessionDispatchCreationIncompleteError,
  SessionDispatchMissingError,
  SessionDispatchUnresolvedError,
} from "@/features/chat/lib/sessionDispatchAcquisition";

async function hydrateSessionForBackgroundSend(
  sessionId: string,
): Promise<boolean> {
  const loaded = await loadSessionMessages(sessionId);
  if (!loaded) {
    throw new Error("Failed to load the target session before sending.");
  }
  await applyPendingSessionWorkspaceActivation(sessionId);
  return Boolean(useChatSessionStore.getState().getSession(sessionId));
}

export async function acquireExistingSessionForBackgroundSend(
  sessionId: string,
  initialQueuedMessage?: QueuedMessageRecord,
) {
  const sessionBeforeHydration = useChatSessionStore
    .getState()
    .getSession(sessionId);
  if (!sessionBeforeHydration) {
    return { status: "session-missing" } as const;
  }
  // Backend creation is still in flight (or has failed), so this id is a
  // renderer-local draft. `loadSessionMessages` reports success for it —
  // "nothing to load" is not a failure there — which would let preparation
  // walk on to `acpApi.loadSession` with an id the backend never issued.
  const { creationState } = sessionBeforeHydration;
  if (creationState) {
    return { status: "creation-incomplete", creationState } as const;
  }
  // Claim the dispatch target before hydrating, not after. Every notification
  // that arrives while `session/load` is in flight is classified as replay, so
  // a sender that dispatched during our hydration would have its live turn
  // buffered as history and then dropped when the load resolves and replaces
  // the transcript. Holding the lease across the load publishes that window:
  // other senders see contention and wait for the release instead of
  // dispatching into it. Hydration under a held lease is expected — the target
  // coordinator either absorbs a matching observation or defers it to release.
  const acquisition = acquireSessionDispatchTarget(sessionId);
  if (acquisition.status === "unresolved") {
    // The store holds no execution target yet, so there is nothing to lease:
    // the `session/load` replay is what hydrates the target for a session
    // this renderer has never activated (flockctl can address one directly).
    // Hydrate first and lease the replayed target. The unleased load this
    // reopens covers only targetless sessions, which no queued drain attempts
    // — `isQueuedMessageTargetAttemptable` requires an execution target.
    if (!(await hydrateSessionForBackgroundSend(sessionId))) {
      return { status: "session-missing" } as const;
    }
    if (initialQueuedMessage)
      await prepareQueuedInitialChatExecutor(sessionId, initialQueuedMessage);
    return acquireSessionDispatchTarget(sessionId);
  }
  if (acquisition.status !== "acquired") {
    return acquisition;
  }
  try {
    if (!(await hydrateSessionForBackgroundSend(sessionId))) {
      acquisition.release();
      return { status: "session-missing" } as const;
    }
    if (
      initialQueuedMessage &&
      needsInitialChatExecutor(sessionId, initialQueuedMessage)
    ) {
      // Hydration establishes whether this really has no history. Release its
      // old target lease before selecting, then lease the acknowledged choice.
      acquisition.release();
      await prepareQueuedInitialChatExecutor(sessionId, initialQueuedMessage);
      return acquireSessionDispatchTarget(sessionId);
    }
    return acquisition;
  } catch (error) {
    acquisition.release();
    throw error;
  }
}

export async function prepareExistingSessionForBackgroundSend(
  sessionId: string,
  options: {
    preserveWorkingDir?: boolean;
    executionTarget?: SessionExecutionTarget;
    dispatchToken?: symbol;
    skipPersonaLookup?: boolean;
  } = {},
): Promise<{
  providerId: string;
  executionTarget: SessionExecutionTarget;
  // `spawns` rides along so the drain's spawn-policy line reflects the
  // persona's own ACL override, not just its layer default.
  persona?: Pick<Persona, "id" | "displayName" | "systemPrompt" | "spawns">;
}> {
  const session = useChatSessionStore.getState().getSession(sessionId);
  if (!session) {
    throw new Error(`No session "${sessionId}".`);
  }
  const [project, persona] = await Promise.all([
    session.projectId
      ? listProjects().then((projects) => {
          useProjectStore.getState().replaceProjectsFromBackend(projects);
          const match = projects.find(
            (candidate) => candidate.id === session.projectId,
          );
          if (!match) {
            throw new Error(`No project "${session.projectId}".`);
          }
          return match;
        })
      : null,
    !options.skipPersonaLookup && session.personaId
      ? findPersona(session.personaId, sessionId)
      : null,
  ]);
  const activeWorkspacePath = options.preserveWorkingDir
    ? session.workingDir
    : (useChatSessionStore.getState().activeWorkspaceBySession[sessionId]
        ?.path ?? session.workingDir);
  const workingDir = await resolveSessionCwd(project, activeWorkspacePath);
  const liveSessionAtSubmit = useChatSessionStore
    .getState()
    .getSession(sessionId);
  const liveTargetAtSubmit = liveSessionAtSubmit?.executionTarget;
  if (
    options.executionTarget &&
    (hasUiOwnedUnresolvedTarget(liveSessionAtSubmit) ||
      (liveTargetAtSubmit &&
        !sameDispatchTarget(options.executionTarget, liveTargetAtSubmit)))
  ) {
    throw new Error("Session preparation was superseded by a newer selection.");
  }
  const executionTarget = options.executionTarget ?? liveTargetAtSubmit;
  if (!executionTarget) {
    throw new Error(
      "Select a model before sending to this unresolved session.",
    );
  }
  const { providerId } = hostSelectionFromExecutionTarget(executionTarget);
  if (!providerId) {
    throw new Error("Session execution target requires a provider boundary.");
  }

  const result = await transitionSessionTarget({
    sessionId,
    target: executionTarget,
    workingDir,
    dispatchToken: options.dispatchToken,
  }).catch((error) => {
    // The send core parks what fails once the prompt is on its way. A provider
    // that is down already here would otherwise be asked again at once.
    deferForAccountQuota(sessionId, error);
    throw error;
  });
  throwIfPreparationFailed(result);
  if (!result.applied) {
    throw new Error("Session preparation was superseded by a newer selection.");
  }
  const preparedExecutionTarget = result.target;
  const { providerId: resolvedProviderId } = hostSelectionFromExecutionTarget(
    preparedExecutionTarget,
  );
  if (!resolvedProviderId) {
    throw new Error("Session execution target requires a provider boundary.");
  }
  return {
    providerId: resolvedProviderId,
    executionTarget: preparedExecutionTarget,
    persona: persona ?? undefined,
  };
}

export async function sendQueuedPromptToExistingSessionInBackground(
  sessionId: string,
  queuedMessage: QueuedMessageRecord & { kind: "transport-ready" },
  beforeUserMessageCommitted?: () => void,
  onPromptDispatched?: () => void,
  onPromptWithdrawn?: (error: unknown) => void,
): Promise<void> {
  let preparedBuilderTargetPath: string | undefined;
  const assertAgentBuilderPreparationReady = () => {
    const targetPath = getAgentBuilderQueuePreparedTargetPath(
      queuedMessage,
      useChatSessionStore.getState().getSession(sessionId),
    );
    if (
      targetPath === null ||
      (preparedBuilderTargetPath !== undefined &&
        targetPath !== preparedBuilderTargetPath)
    ) {
      throw new QueuedSessionNotReadyError();
    }
    return targetPath;
  };
  assertAgentBuilderPreparationReady();
  const acquisition = await acquireExistingSessionForBackgroundSend(
    sessionId,
    queuedMessage,
  );
  if (acquisition.status === "contended") {
    throw new SessionDispatchContentionError(acquisition.waiter);
  }
  if (acquisition.status === "unresolved") {
    throw new SessionDispatchUnresolvedError();
  }
  if (acquisition.status === "session-missing") {
    throw new SessionDispatchMissingError(sessionId);
  }
  if (acquisition.status === "creation-incomplete") {
    throw new SessionDispatchCreationIncompleteError(acquisition.creationState);
  }
  const targetLease = acquisition;
  try {
    const { payload } = queuedMessage;
    const payloadPersonaIntent = payload.persona;
    const payloadPersona =
      payloadPersonaIntent.kind === "persona"
        ? await findPersona(payloadPersonaIntent.id, sessionId).catch(
            (error) => {
              if (!payloadPersonaIntent.name) throw error;
              return {
                id: payloadPersonaIntent.id,
                displayName: payloadPersonaIntent.name,
                systemPrompt: "",
                isBuiltin: false,
                writable: false,
              } satisfies Persona;
            },
          )
        : undefined;
    // Effort and fast mode are read at dispatch: preparation reconciles the
    // chat's `desiredRunSettings` as they are now, not `payload.runSettings`,
    // which only records what was in force when the message was queued.
    // LAWS/CHAT.md leaves that choice open; pinning a queued message would
    // hand `payload.runSettings` to this preparation as the intent to apply.
    const {
      providerId,
      executionTarget: preparedExecutionTarget,
      persona: sessionPersona,
    } = await prepareExistingSessionForBackgroundSend(sessionId, {
      preserveWorkingDir: queuedMessage.releasedFromDeferred,
      skipPersonaLookup: payload.persona.kind !== "inherit",
      executionTarget: targetLease.target,
      dispatchToken: targetLease.token,
    });
    const persona =
      payloadPersonaIntent.kind === "none"
        ? undefined
        : payloadPersona
          ? {
              ...payloadPersona,
              displayName:
                payloadPersonaIntent.kind === "persona"
                  ? (payloadPersonaIntent.name ?? payloadPersona.displayName)
                  : payloadPersona.displayName,
            }
          : sessionPersona;
    const session = useChatSessionStore.getState().getSession(sessionId);
    const workspacePaths = session
      ? getWorkspaceAttachments(session)
          .filter((attachment) => attachment.source !== "excluded")
          .map((attachment) => attachment.path)
      : [];
    const [instructionFiles, skills] = await Promise.all([
      loadWorkspaceInstructionFiles(workspacePaths).catch((error) => {
        console.warn(
          "Failed to load workspace instructions for queued send:",
          error,
        );
        return [];
      }),
      listSkills(workspacePaths, { providerId }).catch((error) => {
        console.warn("Failed to list skills for queued send:", error);
        return [];
      }),
    ]);
    // A wave child is scheduled and reported by its conductor, and its own
    // prompt already ends "with this report block and no extra commentary
    // after it". Handing it the memory protocols would ask it to
    // contradict that, and would give a one-shot task runner write access to
    // the operator's list and memory — both belong to the conductor's loop.
    const memory = useMemoryStore.getState();
    // `isWaveExecutorSession`, not the graph alone: the conductor evicts a
    // finished child's node, and after that only the memory store's record
    // still knows the chat was one of the engine's.
    const operatorProtocols = isWaveExecutorSession(sessionId)
      ? undefined
      : composeSystemPrompt(
          composeGatedMemorySection(
            getMemoryPreferences(),
            memory.entries,
            archivedCountForProject(
              memory.archived,
              session?.projectId ?? null,
            ),
            session?.projectId ?? null,
            // Read-only under the memory ACL (a worker node, an ungranted
            // orchestrator) still sees the facts but is not taught the
            // fence the scanner would refuse.
            sessionMemoryWriteAccess(sessionId).allowed,
          ),
        );
    const workspaceContextPrompt = session
      ? composeSystemPrompt(
          formatIncludedWorkspacesPrompt(session),
          sessionProjectInstructionsPrompt(sessionId),
          formatWorkspaceInstructionsPrompt(instructionFiles),
          // Beside the AGENTS.md files and for the same reason: what this
          // repository already knows about itself. Outside `operatorProtocols`
          // deliberately — a wave child is cut off from the operator's memory
          // but not from the project's own knowledge.
          sessionProjectWikiPrompt(sessionId),
          formatAvailableSkillsCatalogPrompt(skills),
          operatorProtocols,
        )
      : undefined;
    const sessionBeforeSend = useChatSessionStore
      .getState()
      .getSession(sessionId);
    preparedBuilderTargetPath = assertAgentBuilderPreparationReady();
    const sendOptions = composeBuilderSendOptions(
      sessionBeforeSend,
      payload.sendOptions ?? {},
    );
    const personaSystemPrompt =
      sendOptions.capturedPersonaSystemPrompt ??
      formatPersonaSystemPrompt(persona);
    const executionSystemPrompt =
      sendOptions.executionSystemPrompt ??
      composeSystemPrompt(
        personaSystemPrompt,
        // The session's spawn permissions, generated from the ACL the spawn
        // chokepoint enforces. This is the path wave children's first
        // message goes through, so a personaless worker still gets the
        // prohibition sentence its role's file can no longer hardcode.
        sessionSpawnPolicyPrompt(sessionId, persona),
        sendOptions.systemPrompt ?? workspaceContextPrompt,
      );
    assertSessionExecutionTarget(sessionId, preparedExecutionTarget);
    // Loading and preparing the session takes a while. A message stopped or
    // removed meanwhile must not start its prompt at all.
    beforeUserMessageCommitted?.();
    await sendPromptInBackground(
      sessionId,
      payload.text,
      providerId,
      persona ?? undefined,
      {
        ...sendOptions,
        executionSystemPrompt,
        executorRequestKey: queuedMessageRequestKey(sessionId, queuedMessage),
        onPromptWithdrawn,
      },
      payload.attachments,
      () => {
        assertAgentBuilderPreparationReady();
        beforeUserMessageCommitted?.();
      },
      undefined,
      () => assertSessionExecutionTarget(sessionId, preparedExecutionTarget),
      onPromptDispatched,
    );
  } finally {
    targetLease.release();
  }
}
