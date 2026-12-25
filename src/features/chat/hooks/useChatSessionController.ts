import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { QueryClientContext } from "@tanstack/react-query";
import type { ChatAttachmentDraft } from "@/shared/types/messages";
import type { ChatSendOptions, ChatSkillDraft, ModelOption } from "../types";
import { INITIAL_TOKEN_STATE } from "@/shared/types/chat";
import { useChat } from "./useChat";
import { useMessageQueue } from "./useMessageQueue";
import { useChatStore, type QueuedMessagePayload } from "../stores/chatStore";
import { personaIntentFromComposer } from "../lib/admittedSend";
import {
  hasSessionStarted,
  useChatSessionStore,
  type ChatSession,
} from "../stores/chatSessionStore";
import { useAgentStore } from "@/features/agents/stores/agentStore";
import { selectPersonas } from "@/features/agents/stores/agentSelectors";
import { useProjectPersonas } from "@/features/agents/hooks/useProjectPersonas";
import { useProviderSelection } from "@/features/agents/hooks/useProviderSelection";
import { useProjectStore } from "@/features/projects/stores/projectStore";
import { isAskWorktreeStartupMode } from "@/features/projects/api/projects";
import { selectProjects } from "@/features/projects/stores/projectSelectors";
import { resolveAgentProviderCatalogIdStrictFromEntries } from "@/features/providers/providerCatalog";
import { useProviderCatalogStore } from "@/features/providers/stores/providerCatalogStore";
import { resolveSelectedAgentId } from "@/features/chat/lib/agentProviderResolution";
import {
  composeSystemPrompt,
  formatArtifactFolderInstructions,
  formatPersonaSystemPrompt,
  resolveProjectDefaultArtifactRoot,
} from "@/features/projects/lib/chatProjectContext";
import { formatIncludedWorkspacesPrompt } from "@/features/chat/lib/workspaceAttachments";
import { useWorkspaceRepository } from "@/features/workspaces/workspaceRepository";
import { loadWorkspaceInstructionFiles } from "@/features/chat/api/workspaceContext";
import { formatWorkspaceInstructionsPrompt } from "@/features/chat/lib/workspaceContextPrompt";
import { formatProjectInstructionsPrompt } from "@/features/chat/lib/projectInstructionsPrompt";
import {
  composeGatedMemorySection,
  useMemoryPreferences,
} from "@/features/memory/lib/memoryPreferences";
import { archivedCountForProject } from "@/features/memory/lib/memoryPrompt";
import { projectMemoryRoot } from "@/features/memory/lib/projectMemoryDocuments";
import {
  formatProjectWikiPrompt,
  knownProjectWikiPresence,
  refreshProjectWikiPresence,
} from "@/features/memory/lib/projectWikiPrompt";
import { decideMemoryWrite } from "@/features/memory/lib/memoryWriteAccess";
import {
  historyKeeperOf,
  usePluginStore,
} from "@/features/plugins/stores/pluginStore";
import {
  onPluginOperatorSubmit,
  reportPluginSubmission,
  type PluginDraftText,
} from "@/features/plugins/api/plugins";
import { useMemoryStore } from "@/features/memory/stores/memoryStore";
import { useConductorGraphStore } from "@/features/conductor/conductorGraphStore";
import { formatSessionSpawnPolicyPrompt } from "@/features/conductor/spawnAcl";
import { getSkillProviderCapabilities } from "@/features/chat/lib/skillProviderCapabilities";
import { supportsSteeringHarness } from "@/features/chat/lib/steeringSupport";
import {
  collectQueuedMessageBatch,
  queuedMessageBatchSend,
} from "@/features/chat/lib/queuedMessageBatch";
import {
  fetchFlockAppSkills,
  fetchSkillsList,
} from "@/features/skills/api/skillsQuery";
import { listenSkillsChanged } from "@/features/skills/lib/skillsEvents";
import { formatAvailableSkillsCatalogPrompt } from "@/features/skills/lib/skillChatPrompt";
import {
  setStoredModelPreference,
  setStoredModelRunSettings,
} from "../lib/modelPreferences";
import {
  replaceSessionTargetAfterDispatch,
  throwIfPreparationFailed,
  transitionSessionTarget,
} from "../lib/sessionTargetCoordinator";
import { applyPendingSessionWorkspaceActivation } from "../lib/sessionWorkspaceActivation";
import { resolveSessionCwd } from "@/features/projects/lib/sessionCwdSelection";
import {
  acceptFirstSend,
  prepareExistingFirstSend,
  chooseDeferredWorkspaceSetup,
  cancelDeferredWorkspaceNaming,
  createDeferredWorkspaces,
  provisionPreSendProjectWorkspaces,
  releaseDeferredWorkspaceSend,
  workspaceAttachmentsEqualConfiguration,
  UNRESOLVED_DEFERRED_SEND_ERROR,
  type DeferredWorkspaceSend,
  type WorkspaceNameRequest,
} from "../lib/firstWorkspaceSend";
export type { WorkspaceNameRequest } from "../lib/firstWorkspaceSend";
import { activateSession } from "../lib/sessionActivation";
import {
  captureInitialChatExecutorIntent,
  selectInitialChatExecutor,
} from "../lib/chatExecutorDispatch";
import type { ApplicationExecutorOption } from "@/features/benchmarks/lib/applicationExecutor";
import {
  previewChatExecutor,
  type ChatExecutorSuggestionSource,
} from "../lib/chatExecutorSuggestion";
import { useResolvedAgentModelPicker } from "./useResolvedAgentModelPicker";
import { retryDraftSessionCreation } from "@/features/chat/lib/draftSessionRetry";
import { composeBuilderSendOptions } from "./useBuilderSendInterceptor";
import { moveSessionToProject } from "../stores/chatSessionOperations";
import {
  applySessionSpeed,
  reconcileSessionRunSettings,
} from "../lib/runSettingsReconciler";
import {
  normalizeSessionRunSettings,
  sameSessionRunSettings,
  type SessionRunSettings,
} from "../lib/sessionRunSettings";
import { updateSessionProject } from "@/shared/api/acpApi";
import {
  markAgentBuilderSessionPreparationFailed,
  preSeedDraftAgent,
} from "@/features/agents/lib/agentBuilderSession";
import {
  personaExecutionTarget,
  personaRunSettings,
} from "@/features/agents/lib/personaExecutionTarget";
import { rankedPersonaExecutionTarget } from "@/features/agents/lib/rankedPersonaTarget";
import {
  getRoutingPolicy,
  useRoutingPolicyStore,
} from "@/features/agents/stores/routingPolicyStore";
import { useProviderRateLimitsStore } from "@/features/status/stores/providerRateLimitsStore";
import { toast } from "sonner";
import { i18n } from "@/shared/i18n";
import { deletePersonaSource } from "@/shared/api/agents";
import type { Persona } from "@/shared/types/agents";
import {
  ensureAgentBuilderSkillDraft,
  hasAgentBuilderSkillDraft,
  isAgentBuilderSkillSendOptions,
} from "../lib/agentBuilderSkill";
import {
  beginModelSelectionIntent,
  clearCurrentModelSelectionIntent,
  getModelSelectionIntent,
  createModelSelectionRequestId,
  isCurrentModelSelectionIntent,
  rollbackToPreviousModel,
  showModelSwitchErrorToast,
  type ApplySessionModelSelection,
  type ModelSelectionApplyOptions,
  type PreferredModelSelection,
} from "../model-selection/modelSelectionIntent";
import {
  collectStrandedComposerText,
  recoverStrandedProviderSession,
  type RecreateSessionForProvider,
} from "../model-selection/strandedProviderRecovery";
import {
  isModelExecutionTarget,
  normalizeSessionExecutionTarget,
  sameSessionExecutionTarget,
  targetFromAgentModelSelection,
  type SessionExecutionTarget,
} from "../lib/sessionExecutionTarget";
import {
  executionTargetFromHostBoundary,
  hostSelectionFromExecutionTarget,
} from "../lib/hostExecutionTarget";

interface UseChatSessionControllerOptions {
  sessionId: string | null;
  isHomeSession?: boolean;
  readOnly?: boolean;
  onMessageAccepted?: (sessionId: string) => void;
  onCreatePersonaRequested?: () => void;
  onWorkspaceNameRequest?: (request: WorkspaceNameRequest) => void;
}

const DRAFT_STORE_UPDATE_DEBOUNCE_MS = 300;
const PENDING_HOME_SESSION_ID = "__home_pending__";
const EMPTY_SKILL_DRAFTS: ChatSkillDraft[] = [];
const EMPTY_ATTACHMENT_DRAFTS: ChatAttachmentDraft[] = [];
const AGENT_BUILDER_MENTION_INVOCATION = /^@agent-builder\s*$/i;
const EMPTY_PROMPT_STATE: { key: string; prompt: string | undefined } = {
  key: "",
  prompt: undefined,
};

function nextPromptState(
  current: { key: string; prompt: string | undefined },
  next: { key: string; prompt: string | undefined },
) {
  return current.key === next.key && current.prompt === next.prompt
    ? current
    : next;
}

function isAgentBuilderMentionOnlyDraft(text: string): boolean {
  return AGENT_BUILDER_MENTION_INVOCATION.test(text.trim());
}

/** The dictated messages already sent, so two views of a chat send one. */
const claimedPluginSubmissions = new Set<string>();

function claimPluginSubmission(dictated: PluginDraftText): boolean {
  const key = `${dictated.sessionId}:${dictated.capture}:${dictated.revision}`;
  if (claimedPluginSubmissions.has(key)) return false;
  if (claimedPluginSubmissions.size >= 256) claimedPluginSubmissions.clear();
  claimedPluginSubmissions.add(key);
  return true;
}

function movePendingHomeQueuedMessages(sessionId: string): string[] {
  const chatState = useChatStore.getState();
  const recordIds = (
    chatState.queuedMessageBySession[PENDING_HOME_SESSION_ID] ?? []
  ).map((record) => record.recordId);
  const movedRecordIds: string[] = [];
  for (const recordId of recordIds) {
    if (
      !useChatStore
        .getState()
        .moveQueuedMessage(PENDING_HOME_SESSION_ID, sessionId, recordId)
    ) {
      break;
    }
    movedRecordIds.push(recordId);
  }
  return movedRecordIds;
}

type SessionCwdProject = Parameters<typeof resolveSessionCwd>[0];
type ProviderCatalogEntries = Parameters<
  typeof resolveAgentProviderCatalogIdStrictFromEntries
>[0];

interface PendingHomeModelSyncArgs {
  sessionId: string;
  nextWireProviderId: string;
  nextProject: SessionCwdProject;
  workspacePath?: string | null;
  homePendingModel: PreferredModelSelection | null;
  homePendingModelProviderId: string;
  selectionRequestId: string;
  previousTarget?: SessionExecutionTarget;
  catalogEntries: ProviderCatalogEntries;
  prepareCurrentSession: (
    wireProviderId: string,
    nextProject?: SessionCwdProject,
    nextWorkspacePath?: string | null,
    requestId?: string,
  ) => Promise<boolean>;
  applySessionModelSelection: ApplySessionModelSelection;
  setGlobalSelectedProvider: (providerId: string) => void;
  recreateSessionForProvider?: RecreateSessionForProvider;
}

async function syncPendingHomeModelSelection({
  sessionId,
  nextWireProviderId,
  nextProject,
  workspacePath,
  homePendingModel,
  homePendingModelProviderId,
  selectionRequestId,
  previousTarget,
  catalogEntries,
  prepareCurrentSession,
  applySessionModelSelection,
  setGlobalSelectedProvider,
  recreateSessionForProvider,
}: PendingHomeModelSyncArgs): Promise<void> {
  try {
    const applied = homePendingModel?.id
      ? await applySessionModelSelection(
          homePendingModelProviderId,
          homePendingModel,
          selectionRequestId,
          {
            nextProject,
            nextWorkspacePath: workspacePath,
          },
        )
      : await prepareCurrentSession(
          nextWireProviderId,
          nextProject,
          workspacePath,
          selectionRequestId,
        );
    const intentStillMatches =
      getModelSelectionIntent(sessionId)?.requestId === selectionRequestId;
    if (!intentStillMatches) {
      return;
    }
    clearCurrentModelSelectionIntent(sessionId, selectionRequestId);
    if (applied && homePendingModel?.source === "explicit") {
      const agentId =
        resolveAgentProviderCatalogIdStrictFromEntries(
          catalogEntries,
          homePendingModelProviderId,
        ) ?? homePendingModelProviderId;
      setStoredModelPreference(agentId, {
        modelId: homePendingModel.id,
        modelName: homePendingModel.name,
        providerId: homePendingModelProviderId,
      });
    }
  } catch (error) {
    const selectionStillCurrent = () =>
      getModelSelectionIntent(sessionId)?.requestId === selectionRequestId;
    if (!selectionStillCurrent()) {
      return;
    }

    // A pending Home choice can land here after the real session is born. If
    // its inherited provider is unusable, recreate directly on the UI-owned
    // target. Keep the intent alive across the await so a newer pick can
    // supersede this recovery.
    if (
      await recoverStrandedProviderSession({
        error,
        sessionId,
        providerId: homePendingModel?.id
          ? homePendingModelProviderId
          : nextWireProviderId,
        modelSelection: homePendingModel,
        recreateSessionForProvider,
        isSelectionCurrent: selectionStillCurrent,
        onRecovered: () => {
          if (homePendingModel?.source !== "explicit") {
            return;
          }
          const agentId =
            resolveAgentProviderCatalogIdStrictFromEntries(
              catalogEntries,
              homePendingModelProviderId,
            ) ?? homePendingModelProviderId;
          setStoredModelPreference(agentId, {
            modelId: homePendingModel.id,
            modelName: homePendingModel.name,
            providerId: homePendingModelProviderId,
          });
        },
      })
    ) {
      clearCurrentModelSelectionIntent(sessionId, selectionRequestId);
      return;
    }
    if (!selectionStillCurrent()) {
      return;
    }
    clearCurrentModelSelectionIntent(sessionId, selectionRequestId);
    console.error("Failed to sync pending Home state:", error);
    if (!homePendingModel?.id) {
      replaceSessionTargetAfterDispatch(sessionId, previousTarget);
      if (previousTarget) {
        setGlobalSelectedProvider(previousTarget.harnessId);
      }
      showModelSwitchErrorToast({
        modelName: nextWireProviderId,
        fallbackModelName:
          hostSelectionFromExecutionTarget(previousTarget).providerId ?? null,
      });
      return;
    }
    rollbackToPreviousModel({
      sessionId,
      failedModelName: homePendingModel.name,
      previousTarget,
      applySessionModelSelection,
      prepareSelectedProvider: (providerId, options) =>
        prepareCurrentSession(
          providerId,
          options?.nextProject,
          options?.nextWorkspacePath,
          options?.requestId,
        ),
      setGlobalSelectedProvider,
      options: {
        nextProject,
        nextWorkspacePath: workspacePath,
      },
      restoreErrorMessage:
        "Failed to restore previous model after Home model sync failure:",
    });
  }
}

export function useChatSessionController({
  sessionId,
  isHomeSession,
  readOnly = false,
  onMessageAccepted,
  onCreatePersonaRequested,
  onWorkspaceNameRequest,
}: UseChatSessionControllerOptions) {
  const stateSessionId = sessionId ?? PENDING_HOME_SESSION_ID;
  const {
    providers,
    providersLoading,
    selectedProvider: globalSelectedProvider,
    setSelectedProvider: setGlobalSelectedProvider,
  } = useProviderSelection();
  const globalPersonas = useAgentStore(selectPersonas);
  const session = useChatSessionStore((s) =>
    sessionId
      ? s.sessions.find((candidate) => candidate.id === sessionId)
      : undefined,
  );
  const activeWorkspace = useChatSessionStore((s) =>
    sessionId ? s.activeWorkspaceBySession[sessionId] : undefined,
  );
  const clearActiveWorkspace = useChatSessionStore(
    (s) => s.clearActiveWorkspace,
  );
  const projects = useProjectStore(selectProjects);
  const projectsLoading = useProjectStore((s) => s.loading);
  const catalogEntries = useProviderCatalogStore((s) => s.entries);
  const catalogLoaded = useProviderCatalogStore((s) => s.loaded);
  const [pendingPersonaId, setPendingPersonaId] = useState<string | null>();
  const [pendingProjectId, setPendingProjectId] = useState<string | null>();
  const [pendingExecutionTarget, setPendingExecutionTarget] =
    useState<SessionExecutionTarget | null>();
  const [pendingModelSelection, setPendingModelSelection] =
    useState<PreferredModelSelection | null>();
  // Effort and fast chosen before this composer has a session. They are the
  // other half of the pending selection: without them a choice made on Home in
  // the moment before its session exists would be dropped on the floor.
  const [pendingRunSettings, setPendingRunSettings] =
    useState<SessionRunSettings>();
  // The picked persona's effort and fast mode while there is no session, kept
  // apart from the composer's own choices above so the composer's win and a
  // second persona pick replaces the first persona's values, not the
  // operator's.
  const [pendingPersonaRunSettings, setPendingPersonaRunSettings] =
    useState<SessionRunSettings>();
  // What the operator chose in this composer themselves, per session. A
  // persona pick fills in only what is not in here.
  const explicitRunSettingsBySessionRef = useRef<
    Record<string, SessionRunSettings>
  >({});
  const personaTargetEpochRef = useRef(0);
  useEffect(() => {
    void stateSessionId;
    return () => {
      personaTargetEpochRef.current += 1;
    };
  }, [stateSessionId]);
  // What a composer with no session shows and later hands to its session:
  // the persona's values under the operator's own.
  const pendingRunSettingsForDisplay = useMemo(
    () =>
      normalizeSessionRunSettings({
        ...pendingPersonaRunSettings,
        ...pendingRunSettings,
      }),
    [pendingPersonaRunSettings, pendingRunSettings],
  );
  const preSendWorkspaceOperationRef = useRef(0);
  const [preSendWorkspaceSetup, setPreSendWorkspaceSetup] = useState<{
    sessionId: string;
    status: "choice" | "naming" | "creating" | "selected";
    startupName?: string | null;
    error?: string;
  } | null>(null);
  const reasoningEffortRefreshKeyBySessionRef = useRef<Record<string, string>>(
    {},
  );
  const sessionHasStarted = useChatStore((s) =>
    Boolean(
      session &&
        (hasSessionStarted(session) ||
          s.messagesBySession[session.id]?.some(
            (message) => message.role !== "system",
          )),
    ),
  );
  const pendingDraftValue = useChatStore(
    isHomeSession
      ? (s) => s.draftsBySession[PENDING_HOME_SESSION_ID] ?? ""
      : () => "",
  );
  const pendingSkillDrafts = useChatStore(
    isHomeSession
      ? (s) =>
          s.skillDraftsBySession[PENDING_HOME_SESSION_ID] ?? EMPTY_SKILL_DRAFTS
      : () => EMPTY_SKILL_DRAFTS,
  );
  const pendingDraftAttachments = useChatStore(
    isHomeSession
      ? (s) =>
          s.draftAttachmentsBySession[PENDING_HOME_SESSION_ID] ??
          EMPTY_ATTACHMENT_DRAFTS
      : () => EMPTY_ATTACHMENT_DRAFTS,
  );
  const pendingQueuedMessage = useChatStore(
    isHomeSession
      ? (s) => s.queuedMessageBySession[PENDING_HOME_SESSION_ID]?.[0] ?? null
      : () => null,
  );
  const effectiveProjectId =
    pendingProjectId !== undefined
      ? pendingProjectId
      : (session?.projectId ?? null);
  const storedProject = useProjectStore((s) =>
    effectiveProjectId
      ? s.projects.find((candidate) => candidate.id === effectiveProjectId)
      : undefined,
  );
  const project = storedProject ?? null;
  const { personas, ready: projectPersonasReady } = useProjectPersonas(
    project?.workingDirs?.[0],
    globalPersonas,
  );
  const hasContextUsageSnapshot = useChatStore(
    (s) => s.sessionStateById[stateSessionId]?.hasUsageSnapshot ?? false,
  );
  const selectedProvider =
    pendingExecutionTarget?.harnessId ??
    session?.executionTarget?.harnessId ??
    globalSelectedProvider;
  const selectedPersonaId =
    pendingPersonaId !== undefined
      ? pendingPersonaId
      : (session?.personaId ?? null);
  const [selectedPersonaSnapshot, setSelectedPersonaSnapshot] =
    useState<Persona | null>(null);
  const liveSelectedPersona =
    personas.find((persona) => persona.id === selectedPersonaId) ??
    personas.find(
      (persona) =>
        persona.displayName ===
        globalPersonas.find((candidate) => candidate.id === selectedPersonaId)
          ?.displayName,
    );
  const nextSelectedPersonaSnapshot = !selectedPersonaId
    ? null
    : (liveSelectedPersona ??
      (selectedPersonaSnapshot?.id === selectedPersonaId
        ? selectedPersonaSnapshot
        : null));
  if (selectedPersonaSnapshot !== nextSelectedPersonaSnapshot) {
    setSelectedPersonaSnapshot(nextSelectedPersonaSnapshot);
  }
  const selectedPersona =
    liveSelectedPersona ?? nextSelectedPersonaSnapshot ?? undefined;
  const displayedPersonas = useMemo(() => {
    if (
      selectedPersona &&
      !personas.some((persona) => persona.id === selectedPersona.id)
    ) {
      return [selectedPersona, ...personas];
    }
    return personas;
  }, [personas, selectedPersona]);
  const workspaceRepository = useWorkspaceRepository();
  const chatWorkspaceSet = useMemo(
    () =>
      workspaceRepository.chatWorkspaces(session, {
        activePath: activeWorkspace?.path,
      }),
    [activeWorkspace?.path, session, workspaceRepository],
  );
  const sessionWorkspacePath = chatWorkspaceSet.primary?.path;
  const sessionCwd =
    sessionWorkspacePath ?? resolveProjectDefaultArtifactRoot(project);
  const projectDefaultArtifactRoot = useMemo(
    () => resolveProjectDefaultArtifactRoot(project),
    [project],
  );
  const projectMetadataPending = Boolean(
    effectiveProjectId && !projectDefaultArtifactRoot && projectsLoading,
  );
  const sessionArtifactCwd = useMemo(
    () => sessionCwd?.trim() || null,
    [sessionCwd],
  );
  const availableProjects = useMemo(
    () =>
      [...projects]
        .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
        .map((projectInfo) => ({
          id: projectInfo.id,
          name: projectInfo.name,
          workingDirs: projectInfo.workingDirs,
          icon: projectInfo.icon,
          color: projectInfo.color,
        })),
    [projects],
  );
  const includedWorkspacesPrompt =
    workspaceRepository.mode === "multi"
      ? formatIncludedWorkspacesPrompt(session)
      : undefined;
  const projectInstructionsPrompt = formatProjectInstructionsPrompt(project);
  const includedWorkspacePaths = useMemo(
    () =>
      workspaceRepository.mode === "multi"
        ? chatWorkspaceSet.workspaces.map((workspace) => workspace.path)
        : [],
    [chatWorkspaceSet.workspaces, workspaceRepository.mode],
  );
  const workspaceContextKey = useMemo(
    () => includedWorkspacePaths.join("\0"),
    [includedWorkspacePaths],
  );
  const skillProviderId = useMemo(
    () =>
      resolveSelectedAgentId({
        catalogEntries,
        catalogLoaded,
        selectedProvider,
      }),
    [catalogEntries, catalogLoaded, selectedProvider],
  );
  const skillsCatalogKey = useMemo(
    () => `${skillProviderId}\0${workspaceContextKey}`,
    [skillProviderId, workspaceContextKey],
  );
  const hasIncludedWorkspacePaths = includedWorkspacePaths.length > 0;
  // Optional so tests and provider-less mounts fall back to direct fetches;
  // with a client, skill/workspace reads share react-query entries with the
  // other chat surfaces that load the same data on mount.
  const queryClient = useContext(QueryClientContext);
  const [workspaceInstructionsState, setWorkspaceInstructionsState] =
    useState(EMPTY_PROMPT_STATE);
  const [availableSkillsCatalogState, setAvailableSkillsCatalogState] =
    useState(EMPTY_PROMPT_STATE);
  const [appSkillsCatalogState, setAppSkillsCatalogState] =
    useState(EMPTY_PROMPT_STATE);
  const workspaceInstructionsReady =
    !hasIncludedWorkspacePaths ||
    workspaceInstructionsState.key === workspaceContextKey;
  const appSkillsCatalogReady = appSkillsCatalogState.key === "app";
  const availableSkillsCatalogReady =
    !hasIncludedWorkspacePaths ||
    availableSkillsCatalogState.key === skillsCatalogKey;
  const workspaceFilesReady =
    workspaceInstructionsReady &&
    appSkillsCatalogReady &&
    availableSkillsCatalogReady;
  const skillProjectDirs =
    workspaceRepository.mode === "multi" ? includedWorkspacePaths : undefined;
  const fileMentionProjectDirs =
    workspaceRepository.mode === "multi"
      ? includedWorkspacePaths
      : sessionCwd
        ? [sessionCwd]
        : undefined;
  const workspaceInstructionsPrompt =
    workspaceInstructionsState.key === workspaceContextKey
      ? workspaceInstructionsState.prompt
      : undefined;
  const availableSkillsCatalogPrompt =
    availableSkillsCatalogState.key === skillsCatalogKey
      ? availableSkillsCatalogState.prompt
      : undefined;
  const appSkillsCatalogPrompt =
    appSkillsCatalogState.key === "app"
      ? appSkillsCatalogState.prompt
      : undefined;
  const artifactFolderInstructions = useMemo(() => {
    if (project) return undefined;
    return formatArtifactFolderInstructions(sessionArtifactCwd);
  }, [project, sessionArtifactCwd]);
  useEffect(() => {
    let cancelled = false;

    if (includedWorkspacePaths.length === 0) {
      setWorkspaceInstructionsState((current) =>
        nextPromptState(current, {
          key: workspaceContextKey,
          prompt: undefined,
        }),
      );
      return;
    }

    void loadWorkspaceInstructionFiles(includedWorkspacePaths, { queryClient })
      .then((instructionFiles) => {
        if (cancelled) return;
        setWorkspaceInstructionsState((current) =>
          nextPromptState(current, {
            key: workspaceContextKey,
            prompt: formatWorkspaceInstructionsPrompt(instructionFiles),
          }),
        );
      })
      .catch((error) => {
        if (cancelled) return;
        console.error("Failed to load workspace instructions:", error);
        setWorkspaceInstructionsState((current) =>
          nextPromptState(current, {
            key: workspaceContextKey,
            prompt: undefined,
          }),
        );
      });

    return () => {
      cancelled = true;
    };
  }, [includedWorkspacePaths, queryClient, workspaceContextKey]);
  // Both catalog effects below subscribe to skills-changed and reload fresh,
  // mirroring useMentionHandlers: the mention/search consumers share these
  // query keys and their fresh reloads cancel any in-flight fetch on them, so
  // without a listener a mount fetch cancelled mid-flight would reject into
  // the catch and leave the session's catalog missing until remount. The
  // requestId guard drops that superseded rejection (and any late settle) —
  // listeners run synchronously in the event sweep, so the guard is bumped
  // before the cancelled fetch's rejection lands — while this effect's own
  // fresh reload coalesces with the siblings' onto one post-event refetch.
  useEffect(() => {
    let cancelled = false;
    let requestId = 0;

    const loadAppSkillsCatalog = (options: { fresh?: boolean } = {}) => {
      const currentRequestId = requestId + 1;
      requestId = currentRequestId;

      void fetchFlockAppSkills(queryClient, options)
        .then((skills) => {
          if (cancelled || currentRequestId !== requestId) return;
          setAppSkillsCatalogState((current) =>
            nextPromptState(current, {
              key: "app",
              prompt: formatAvailableSkillsCatalogPrompt(skills),
            }),
          );
        })
        .catch((error) => {
          if (cancelled || currentRequestId !== requestId) return;
          console.error("Failed to load Flock app skills catalog:", error);
          setAppSkillsCatalogState((current) =>
            nextPromptState(current, {
              key: "app",
              prompt: undefined,
            }),
          );
        });
    };

    loadAppSkillsCatalog();
    const cleanup = listenSkillsChanged(() =>
      loadAppSkillsCatalog({ fresh: true }),
    );

    return () => {
      cancelled = true;
      cleanup();
    };
  }, [queryClient]);
  useEffect(() => {
    let cancelled = false;
    let requestId = 0;

    if (!hasIncludedWorkspacePaths) {
      setAvailableSkillsCatalogState((current) =>
        nextPromptState(current, {
          key: skillsCatalogKey,
          prompt: undefined,
        }),
      );
      return;
    }

    const loadAvailableSkillsCatalog = (options: { fresh?: boolean } = {}) => {
      const currentRequestId = requestId + 1;
      requestId = currentRequestId;

      // The app-skills catalog effect above owns the Flock app skills; skip
      // them here instead of fetching a copy just to filter it out.
      void fetchSkillsList(queryClient, includedWorkspacePaths, {
        providerId: skillProviderId,
        includeAppSkills: false,
        fresh: options.fresh,
      })
        .then((skills) => {
          if (cancelled || currentRequestId !== requestId) return;
          setAvailableSkillsCatalogState((current) =>
            nextPromptState(current, {
              key: skillsCatalogKey,
              prompt: formatAvailableSkillsCatalogPrompt(skills),
            }),
          );
        })
        .catch((error) => {
          if (cancelled || currentRequestId !== requestId) return;
          console.error("Failed to load available skills catalog:", error);
          setAvailableSkillsCatalogState((current) =>
            nextPromptState(current, {
              key: skillsCatalogKey,
              prompt: undefined,
            }),
          );
        });
    };

    loadAvailableSkillsCatalog();
    const cleanup = listenSkillsChanged(() =>
      loadAvailableSkillsCatalog({ fresh: true }),
    );

    return () => {
      cancelled = true;
      cleanup();
    };
  }, [
    hasIncludedWorkspacePaths,
    includedWorkspacePaths,
    queryClient,
    skillProviderId,
    skillsCatalogKey,
  ]);
  // The project's own wiki (M12), carried beside the AGENTS.md files and for
  // the same reason: what this repository already knows about itself. Only
  // the pointer travels — the pages stay on disk.
  const projectWikiRoot = useMemo(
    () => (project ? projectMemoryRoot(project) : null),
    [project],
  );
  const [projectWikiPromptState, setProjectWikiPromptState] =
    useState(EMPTY_PROMPT_STATE);
  // Refresh optional project knowledge when a new turn updates the session.
  const sessionTurnStamp = session?.updatedAt;
  // biome-ignore lint/correctness/useExhaustiveDependencies: A new turn refreshes the external wiki listing.
  useEffect(() => {
    let cancelled = false;
    if (!projectWikiRoot) {
      setProjectWikiPromptState((current) =>
        nextPromptState(current, { key: "", prompt: undefined }),
      );
      return () => {
        cancelled = true;
      };
    }
    void refreshProjectWikiPresence(projectWikiRoot).then((present) => {
      if (cancelled) return;
      setProjectWikiPromptState((current) =>
        nextPromptState(current, {
          key: projectWikiRoot,
          prompt: formatProjectWikiPrompt(present),
        }),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [projectWikiRoot, sessionTurnStamp]);
  const projectWikiPrompt =
    projectWikiPromptState.key === (projectWikiRoot ?? "")
      ? projectWikiPromptState.prompt
      : formatProjectWikiPrompt(knownProjectWikiPresence(projectWikiRoot));
  const workspaceContextReady = projectPersonasReady && workspaceFilesReady;
  // What this session already knows, and how it keeps more. Scoped by the
  // session's own project: a fact learned in one codebase must not follow the
  // operator into an unrelated chat.
  const memoryEntries = useMemoryStore((state) => state.entries);
  const memoryArchived = useMemoryStore((state) => state.archived);
  // A wave child answers to its conductor, not to the operator's list: its
  // own prompt ends "with this report block and no extra commentary after
  // it", and a one-shot task runner has no business writing to memory.
  const isWaveChild = useConductorGraphStore((state) =>
    sessionId ? state.nodesById[sessionId]?.managedBy === "wave" : false,
  );
  // The graph drops a wave child's node when the conductor is done with it,
  // and the chat then presents as an ordinary one. The memory store's own
  // record is the half that still knows — subscribed, so an eviction reaches
  // the next send of a chat that is already open.
  const wasWaveExecutor = useMemoryStore((state) =>
    sessionId ? state.waveExecutorSessionIds.includes(sessionId) : false,
  );
  const isWaveExecutorChat = isWaveChild || wasWaveExecutor;
  // The session's conductor-graph layer, for the spawn-policy prompt insert
  // and the memory write ACL below. Undefined for a session outside the
  // graph (an ordinary chat). Primitive selectors on purpose — the node
  // object itself changes on every status flip.
  const sessionNodeRole = useConductorGraphStore((state) =>
    sessionId ? state.nodesById[sessionId]?.role : undefined,
  );
  // The memory ACL's other half: a conductor-graph session that may not
  // *write* memory still reads the facts, but is not taught the fence the
  // scanner would refuse.
  const graphNodePersonaId = useConductorGraphStore((state) =>
    sessionId ? state.nodesById[sessionId]?.personaId : undefined,
  );
  // A chat whose history a plugin keeps is not taught the fence either.
  const historyKept = usePluginStore(
    (state) => historyKeeperOf(state, sessionId) !== undefined,
  );
  const memoryWriteAllowed = useMemo(
    () =>
      !historyKept &&
      // No short-circuit for a session outside the graph: an evicted wave
      // child is exactly that, and `decideMemoryWrite` answers ALLOWED for an
      // absent node itself once the record has had its say.
      decideMemoryWrite(
        sessionNodeRole === undefined
          ? undefined
          : {
              role: sessionNodeRole,
              managedBy: isWaveChild ? "wave" : "ui",
              ...(graphNodePersonaId ? { personaId: graphNodePersonaId } : {}),
            },
        (personaId) =>
          personas.some(
            (persona) =>
              persona.id === personaId && persona.memoryWrite === true,
          ),
        wasWaveExecutor,
      ).allowed,
    [
      historyKept,
      sessionNodeRole,
      graphNodePersonaId,
      isWaveChild,
      wasWaveExecutor,
      personas,
    ],
  );
  // The operator's read switch. Subscribed rather than read inside the
  // composer below, because this prompt is memoised: a switch flipped in
  // settings has to reach an open chat's next send, not the one after it.
  const memoryPreferences = useMemoryPreferences();
  const operatorProtocols = useMemo(
    () =>
      isWaveExecutorChat
        ? undefined
        : composeSystemPrompt(
            composeGatedMemorySection(
              memoryPreferences,
              memoryEntries,
              archivedCountForProject(memoryArchived, effectiveProjectId),
              effectiveProjectId,
              memoryWriteAllowed,
            ),
          ),
    [
      effectiveProjectId,
      isWaveExecutorChat,
      memoryArchived,
      memoryEntries,
      memoryPreferences,
      memoryWriteAllowed,
    ],
  );
  const effectiveSystemPrompt = useMemo(
    () =>
      composeSystemPrompt(
        formatPersonaSystemPrompt(selectedPersona),
        // The session's spawn permissions, generated from the same ACL the
        // spawn chokepoint enforces (see spawnAcl.ts). Sits right after the
        // persona, where the agent files used to hardcode the sentence.
        formatSessionSpawnPolicyPrompt(sessionNodeRole, selectedPersona),
        includedWorkspacesPrompt,
        projectInstructionsPrompt,
        workspaceInstructionsPrompt,
        // Beside the instruction files and outside `operatorProtocols`: the
        // project's knowledge is not the operator's memory, so a wave child
        // reading this session's context is welcome to it. Same position the
        // queued and background send paths give it.
        projectWikiPrompt,
        appSkillsCatalogPrompt,
        availableSkillsCatalogPrompt,
        operatorProtocols,
      ),
    [
      selectedPersona,
      sessionNodeRole,
      includedWorkspacesPrompt,
      projectInstructionsPrompt,
      workspaceInstructionsPrompt,
      projectWikiPrompt,
      appSkillsCatalogPrompt,
      availableSkillsCatalogPrompt,
      operatorProtocols,
    ],
  );
  const skillProviderCapabilities = useMemo(
    () => getSkillProviderCapabilities(skillProviderId),
    [skillProviderId],
  );

  const prepareCurrentSession = useCallback(
    async (
      providerId: string,
      nextProject = project,
      nextWorkspacePath: string | null | undefined = sessionWorkspacePath,
      requestId?: string,
    ) => {
      if (!sessionId) {
        return false;
      }
      const workingDir = await resolveSessionCwd(
        nextProject,
        nextWorkspacePath,
      );
      if (requestId && !isCurrentModelSelectionIntent(sessionId, requestId)) {
        return false;
      }
      const target = executionTargetFromHostBoundary({ providerId });
      const result = await transitionSessionTarget({
        sessionId,
        target,
        workingDir,
        requestId,
      });
      if (!result.applied) {
        return result.applied;
      }
      if (requestId && !isCurrentModelSelectionIntent(sessionId, requestId)) {
        return false;
      }

      return true;
    },
    [project, sessionId, sessionWorkspacePath],
  );
  const prepareCurrentSessionTarget = useCallback(
    async (
      requestedTarget: SessionExecutionTarget,
      nextProject = project,
      nextWorkspacePath: string | null | undefined = sessionWorkspacePath,
    ) => {
      if (!sessionId) {
        return false;
      }
      const sessionStore = useChatSessionStore.getState();
      const liveSession = sessionStore.getSession(sessionId);
      const selectionIntent = getModelSelectionIntent(sessionId);
      let targetToApply: {
        target: SessionExecutionTarget;
        requestId?: string;
      } = { target: requestedTarget };
      if (liveSession?.executionTarget) {
        targetToApply = { target: liveSession.executionTarget };
      }
      if (selectionIntent) {
        targetToApply = {
          target: selectionIntent.target,
          requestId: selectionIntent.requestId,
        };
      }
      const wireProviderId = hostSelectionFromExecutionTarget(
        targetToApply.target,
      ).providerId;
      if (!wireProviderId) return false;
      const workingDir = await resolveSessionCwd(
        nextProject,
        nextWorkspacePath,
      );
      if (!targetToApply.target.modelId) {
        const result = await transitionSessionTarget({
          sessionId,
          target: targetToApply.target,
          workingDir,
          requestId: targetToApply.requestId,
        });
        throwIfPreparationFailed(result);
        return result.applied;
      }

      const modelStillCurrent = () => {
        const liveStore = useChatSessionStore.getState();
        const liveIntent = getModelSelectionIntent(sessionId);
        if (targetToApply.requestId) {
          if (liveIntent) {
            return liveIntent.requestId === targetToApply.requestId;
          }
          const latestSession = liveStore.getSession(sessionId);
          return sameSessionExecutionTarget(
            latestSession?.executionTarget,
            targetToApply.target,
          );
        }
        if (liveIntent) {
          return false;
        }
        const latestSession = liveStore.getSession(sessionId);
        return sameSessionExecutionTarget(
          latestSession?.executionTarget,
          targetToApply.target,
        );
      };
      if (!modelStillCurrent()) {
        return false;
      }
      const result = await transitionSessionTarget({
        sessionId,
        target: targetToApply.target,
        workingDir,
        requestId: targetToApply.requestId,
      });
      throwIfPreparationFailed(result);
      if (!result.applied) {
        return result.applied;
      }
      if (!modelStillCurrent()) {
        return false;
      }
      return true;
    },
    [project, sessionWorkspacePath, sessionId],
  );
  const prepareSelectedProvider = useCallback(
    (wireProviderId: string, options?: ModelSelectionApplyOptions) =>
      prepareCurrentSession(
        wireProviderId,
        options?.nextProject ?? project,
        options?.nextWorkspacePath ?? sessionWorkspacePath,
        options?.requestId,
      ),
    [prepareCurrentSession, project, sessionWorkspacePath],
  );

  const applySessionModelSelection = useCallback<ApplySessionModelSelection>(
    async (
      modelProviderId: string,
      modelSelection: PreferredModelSelection,
      requestId: string,
      options?: ModelSelectionApplyOptions,
    ) => {
      if (!sessionId) {
        return false;
      }
      // Bail before local async work if a newer selection already owns the
      // session.
      if (!isCurrentModelSelectionIntent(sessionId, requestId)) {
        return false;
      }
      const intent = getModelSelectionIntent(sessionId);
      if (
        !intent ||
        !isModelExecutionTarget(intent.target) ||
        intent.requestId !== requestId ||
        intent.target.modelId !== modelSelection.id ||
        hostSelectionFromExecutionTarget(intent.target).providerId !==
          modelProviderId
      ) {
        return false;
      }
      const target = intent.target;
      const workingDir = await resolveSessionCwd(
        options?.nextProject ?? project,
        options?.nextWorkspacePath ?? sessionWorkspacePath,
      );
      // resolveSessionCwd can yield while the user changes models; do not send
      // a stale provider/model pair to ACP after that happens.
      if (!isCurrentModelSelectionIntent(sessionId, requestId)) {
        return false;
      }
      const result = await transitionSessionTarget({
        sessionId,
        target,
        workingDir,
        requestId,
      });
      // The coordinator owns latest-only work. A newer request may
      // have superseded this one while ACP was being prepared, so only the
      // owning intent may continue with caller-specific preference updates.
      if (!isCurrentModelSelectionIntent(sessionId, requestId)) {
        return false;
      }
      if (!result.applied) {
        return false;
      }
      let effectiveTarget = result.resolvedTarget ?? target;
      let configOptionsSnapshot = result.configOptionsSnapshot;
      if (isHomeSession && !configOptionsSnapshot?.reasoningEffort) {
        const refreshResult = await transitionSessionTarget({
          sessionId,
          target: effectiveTarget,
          workingDir,
          requireReasoningEffort: true,
          requestId,
        });
        if (!isCurrentModelSelectionIntent(sessionId, requestId)) {
          return false;
        }
        if (refreshResult.applied) {
          effectiveTarget = refreshResult.resolvedTarget ?? effectiveTarget;
          configOptionsSnapshot = refreshResult.configOptionsSnapshot;
        }
      }
      return true;
    },
    [isHomeSession, project, sessionId, sessionWorkspacePath],
  );

  // Escape hatch for the "Provider not set" trap. When an in-place provider or
  // model switch fails because the session's live provider never constructed,
  // the backend's switch handlers reject before they can install the target
  // provider — they read the current (dead) provider first. Rather than roll
  // back onto the corpse, recreate an empty session directly on the target
  // provider: newSession installs the provider at birth, bypassing the
  // read-current gate, so the fresh session is born healthy. Navigation follows
  // the store's active session automatically. Resolves true when it navigated
  // onto the fresh session, false when a newer pick superseded it mid-flight —
  // the caller uses this to persist the recovered model preference only for the
  // selection that actually won.
  const recreateSessionForProvider = useCallback(
    async (
      providerId: string,
      modelSelection?: PreferredModelSelection | null,
      isSelectionCurrent?: () => boolean,
    ): Promise<boolean> => {
      const store = useChatSessionStore.getState();
      const current = sessionId ? store.getSession(sessionId) : undefined;
      const workingDir = await resolveSessionCwd(
        project,
        activeWorkspace?.path ?? current?.workingDir ?? session?.workingDir,
      );
      const modelId =
        modelSelection?.id &&
        modelSelection.id !== "current" &&
        modelSelection.id !== "default"
          ? modelSelection.id
          : undefined;
      // Capture the user's typed-but-unsent text (failed prompts + composer
      // draft) before creating the fresh session: recovery now also covers
      // sessions where a prompt failed to send on the dead provider, and that
      // text must survive the hop rather than be archived with the corpse.
      const strandedComposerText = sessionId
        ? collectStrandedComposerText(sessionId)
        : "";
      const strandedSessionId = current?.id ?? sessionId;
      const strandedComposerAttachments = strandedSessionId
        ? useChatStore.getState().draftAttachmentsBySession[strandedSessionId]
        : undefined;
      const created = await store.createSession({
        title: current?.title,
        projectId: current?.projectId ?? undefined,
        personaId: current?.personaId,
        executionTarget: executionTargetFromHostBoundary({
          providerId,
          modelId,
          modelName: modelId ? (modelSelection?.name ?? undefined) : undefined,
        }),
        workingDir,
        // Force provider construction at session birth so the fresh session
        // cannot re-enter the deferred/broken-provider bootstrap that stranded
        // the old one.
        deferProviderSetup: false,
      });

      // The caller's version guard ran before this detached recreate began, but
      // createSession just awaited. If a newer provider/model pick superseded
      // this selection during that window, do not navigate onto a stale target
      // — the newer pick owns activation. Archive the empty session we just
      // created so it does not orphan (best-effort), then bail before touching
      // the active session or the stranded corpse (the newer recreate retires
      // that one).
      if (isSelectionCurrent && !isSelectionCurrent()) {
        try {
          await store.archiveSession(created.id);
        } catch (error) {
          console.error(
            "Failed to archive superseded recreated session:",
            error,
          );
        }
        return false;
      }

      // Seed the recovered draft into the fresh session's composer before
      // navigating so the user lands with their prompt ready to resend on the
      // healthy provider.
      if (strandedComposerText) {
        useChatStore.getState().setDraft(created.id, strandedComposerText);
      }
      if (strandedComposerAttachments?.length) {
        useChatStore
          .getState()
          .setDraftAttachments(created.id, strandedComposerAttachments);
      }

      activateSession(created.id);

      // Retire the stranded corpse now that we've migrated off it. Recovery
      // only routes sessions with no committed backend turns and no assistant
      // content here, and any typed-but-failed prompt text was just carried
      // into the new composer, so nothing is lost — but left in place
      // the dead session lingers in the list, re-triggers the same trap when
      // re-entered, and accumulates a new empty each time the user retries.
      // Archive rather than drop locally: the session exists on the backend, so
      // a local removal would reappear on the next loadSessions(). Best-effort —
      // recovery already succeeded, so a failed cleanup must not surface as a
      // recovery failure.
      if (strandedSessionId && strandedSessionId !== created.id) {
        try {
          await store.archiveSession(strandedSessionId);
        } catch (error) {
          console.error(
            "Failed to archive stranded session after provider recovery:",
            error,
          );
        }
      }

      return true;
    },
    [activeWorkspace?.path, project, session?.workingDir, sessionId],
  );

  const prevProjectIdRef = useRef(session?.projectId);
  useEffect(() => {
    if (!sessionId) {
      return;
    }
    const previousProjectId = prevProjectIdRef.current;
    prevProjectIdRef.current = session?.projectId;
    if (
      previousProjectId !== undefined &&
      previousProjectId !== session?.projectId
    ) {
      clearActiveWorkspace(sessionId);
    }
  }, [clearActiveWorkspace, session?.projectId, sessionId]);

  const {
    selectedAgentId,
    pickerAgents,
    availableModels,
    getModelsForAgent,
    getInstalledModelsForAgent,
    modelsLoading,
    modelStatusMessage,
    handleProviderChange,
    handleModelChange,
    handlePickerOpen,
    effectiveModelSelection,
    effectiveModelOption,
  } = useResolvedAgentModelPicker({
    providers,
    selectedProvider,
    sessionId,
    session,
    sessionHasStarted,
    pendingModelSelection,
    setPendingModelSelection,
    setPendingExecutionTarget,
    setGlobalSelectedProvider,
    prepareSelectedProvider,
    applySessionModelSelection,
    recreateSessionForProvider,
  });

  const refreshMissingReasoningEffort = useCallback(async () => {
    if (!sessionId || readOnly || session?.reasoningEffort) {
      return;
    }

    const localTargetAtStart = session?.executionTarget;
    const refreshTarget =
      localTargetAtStart && isModelExecutionTarget(localTargetAtStart)
        ? localTargetAtStart
        : session?.executionTargetSource !== "ui" &&
            effectiveModelSelection?.id &&
            effectiveModelSelection.modelProviderId
          ? targetFromAgentModelSelection(selectedAgentId, {
              modelProviderId: effectiveModelSelection.modelProviderId,
              modelId: effectiveModelSelection.id,
              modelName: effectiveModelSelection.name,
            })
          : null;
    if (!refreshTarget || !isModelExecutionTarget(refreshTarget)) {
      return;
    }

    const refreshKey = [
      refreshTarget.harnessId,
      refreshTarget.modelProviderId,
      refreshTarget.modelId,
      session?.workingDir ?? activeWorkspace?.path ?? "",
    ].join("\u0000");
    if (
      reasoningEffortRefreshKeyBySessionRef.current[sessionId] === refreshKey
    ) {
      return;
    }
    reasoningEffortRefreshKeyBySessionRef.current[sessionId] = refreshKey;

    try {
      const workingDir = await resolveSessionCwd(
        project,
        activeWorkspace?.path ?? session?.workingDir,
      );
      const liveSessionBeforeRefresh = useChatSessionStore
        .getState()
        .getSession(sessionId);
      if (
        !liveSessionBeforeRefresh ||
        liveSessionBeforeRefresh.reasoningEffort ||
        getModelSelectionIntent(sessionId) ||
        !sameSessionExecutionTarget(
          liveSessionBeforeRefresh.executionTarget,
          localTargetAtStart,
        )
      ) {
        return;
      }
      await transitionSessionTarget({
        sessionId,
        target: refreshTarget,
        workingDir,
        requireReasoningEffort: true,
      });
    } catch (error) {
      if (
        reasoningEffortRefreshKeyBySessionRef.current[sessionId] === refreshKey
      ) {
        delete reasoningEffortRefreshKeyBySessionRef.current[sessionId];
      }
      console.error("Failed to refresh reasoning effort config:", error);
    }
  }, [
    activeWorkspace?.path,
    effectiveModelSelection?.id,
    effectiveModelSelection?.modelProviderId,
    effectiveModelSelection?.name,
    project,
    readOnly,
    selectedAgentId,
    session?.executionTarget,
    session?.executionTargetSource,
    session?.reasoningEffort,
    session?.workingDir,
    sessionId,
  ]);

  const handlePickerOpenWithReasoningRefresh = useCallback(() => {
    handlePickerOpen();
    void refreshMissingReasoningEffort();
  }, [handlePickerOpen, refreshMissingReasoningEffort]);

  const resolvePersonaTarget = useCallback(
    (
      persona: Persona,
      options?: {
        /**
         * Apply the ranked model preference. Only pass this when the
         * resolution ESTABLISHES a target — a new or pending session, or an
         * explicit persona pick by the operator. Display-only resolutions
         * (capability checks, previews) must leave it off so an existing
         * chat's target is never re-routed as a side effect of rendering.
         */
        applyRanking?: boolean;
        /** Surface a rank>0 fallback to the operator (D5). */
        notify?: boolean;
      },
    ) => {
      // A ranked preference outranks the single saved model: the ranking is
      // how the operator asked models to be chosen by preference and limits.
      // A rank>0 pick is surfaced (D5 — no silent substitution); rank 0 is
      // the preference itself, not a downgrade.
      const ranked = options?.applyRanking
        ? rankedPersonaExecutionTarget(persona, {
            providers,
            // Deliberately the authority-filtered list, not the picker's.
            // A ranking match hands the session a concrete model id, and the
            // cache keeps serving a provider's last known models after a
            // discovery refresh comes back empty. Matching "sol" against that
            // leftover pins the chat to an id codex no longer advertises, and
            // every send then dies on "Failed to set ACP model option".
            getModelsForHarness: getInstalledModelsForAgent,
            rateLimits:
              useProviderRateLimitsStore.getState().snapshot?.providers ?? [],
            // The operator's own class order and their chat threshold — a
            // chat is one session with a person in front of it, so it may run
            // closer to a limit than an unattended wave step (P36/P38).
            classOverrides: getRoutingPolicy().classOverrides,
            nearLimitPercent: getRoutingPolicy().chatNearLimitPercent,
          })
        : undefined;
      if (ranked) {
        const { resolution } = ranked;
        if (options?.notify && resolution.choice) {
          const skipped = resolution.skipped[0];
          const reasonKey =
            skipped?.reason === "at-limit"
              ? "agents:modelRanking.fallbackAtLimit"
              : skipped?.reason === "near-limit"
                ? "agents:modelRanking.fallbackNearLimit"
                : "agents:modelRanking.fallbackMissing";
          // Settling for a near-limit model is its own thing to say: nothing
          // was skipped over, the whole ranking is simply that full, and the
          // operator should know the run may be cut off (D5).
          const key = resolution.choice.nearLimit
            ? "agents:modelRanking.pickedNearLimit"
            : resolution.choice.rankIndex > 0
              ? reasonKey
              : null;
          if (key) {
            toast.info(
              i18n.t(key, {
                agent: persona.displayName,
                skipped: skipped?.label ?? "",
                picked: resolution.choice.label,
              }),
            );
          }
        }
        // The ranked candidate's effort and fast mode travel with its target:
        // "Opus 5 at xhigh" is one choice, and a target without its effort
        // would run the model at whatever the bridge defaults to.
        return {
          target: ranked.target,
          runSettings: normalizeSessionRunSettings(ranked.runSettings),
        };
      }
      const target = personaExecutionTarget(
        persona,
        {
          providers,
          models: [],
          getModelsForHarness: getModelsForAgent,
          catalogEntries,
        },
        // This resolution establishes a session target, so a saved model the
        // harness does not report must not be forced onto it.
        { requireInstalledModel: true },
      );
      return target
        ? { target, runSettings: personaRunSettings(persona) }
        : undefined;
    },
    [catalogEntries, getInstalledModelsForAgent, getModelsForAgent, providers],
  );
  const prepareSessionForCurrentSelection = useCallback(
    async (
      _personaId?: string,
      sessionSelection?: ChatSendOptions["sessionSelection"],
      sessionSelectionToken?: ChatSendOptions["sessionSelectionToken"],
    ) => {
      const activatedWorkspacePath =
        await applyPendingSessionWorkspaceActivation(stateSessionId, {
          allowRunning: true,
        });
      const sessionStore = useChatSessionStore.getState();
      const liveSession = sessionStore.getSession(stateSessionId);
      const preparationWorkspacePath =
        activatedWorkspacePath ??
        sessionStore.activeWorkspaceBySession[stateSessionId]?.path ??
        liveSession?.workingDir;
      const target = sessionSelection ?? liveSession?.executionTarget;
      if (!target) {
        return false;
      }
      if (
        sessionSelection &&
        !sessionSelectionToken &&
        !sameSessionExecutionTarget(liveSession?.executionTarget, target)
      ) {
        return false;
      }
      if (sessionSelection) {
        const selectionIsCurrent = () =>
          sessionSelectionToken !== undefined ||
          sameSessionExecutionTarget(
            useChatSessionStore.getState().getSession(stateSessionId)
              ?.executionTarget,
            sessionSelection,
          );
        const workingDir = await resolveSessionCwd(
          project,
          preparationWorkspacePath,
        );
        if (!selectionIsCurrent()) {
          return false;
        }
        const result = await transitionSessionTarget({
          sessionId: stateSessionId,
          target: sessionSelection,
          workingDir,
          dispatchToken: sessionSelectionToken,
        });
        throwIfPreparationFailed(result);
        if (!result.applied || !selectionIsCurrent()) {
          return false;
        }
        return true;
      }
      return prepareCurrentSessionTarget(
        target,
        project,
        preparationWorkspacePath,
      );
    },
    [prepareCurrentSessionTarget, project, stateSessionId],
  );
  const supportsSteering = supportsSteeringHarness(selectedAgentId);

  const prevWorkspaceRef = useRef(activeWorkspace);
  useEffect(() => {
    const previousWorkspace = prevWorkspaceRef.current;
    if (
      !sessionId ||
      !activeWorkspace ||
      !selectedProvider ||
      activeWorkspace === previousWorkspace
    ) {
      return;
    }
    prevWorkspaceRef.current = activeWorkspace;
    if (previousWorkspace?.path === activeWorkspace.path) {
      return;
    }
    const target = useChatSessionStore
      .getState()
      .getSession(sessionId)?.executionTarget;
    if (!target) {
      return;
    }
    void prepareCurrentSessionTarget(
      target,
      project,
      activeWorkspace?.path,
    ).catch((error) => {
      console.error("Failed to prepare ACP session:", error);
    });
  }, [
    activeWorkspace,
    prepareCurrentSessionTarget,
    project,
    selectedProvider,
    sessionId,
  ]);

  const explicitInitialPinsRef = useRef(new Set<string>());
  const markInitialExecutorPinned = useCallback(() => {
    explicitInitialPinsRef.current.add(stateSessionId);
    if (sessionId) {
      useChatSessionStore
        .getState()
        .patchSession(sessionId, { initialExecutorMode: "manual" });
    }
    // A manual selection also replaces any still-queued automatic intent.
    // updateQueuedMessage gives this explicit edit a new accepted request key.
    const store = useChatStore.getState();
    for (const record of store.queuedMessageBySession[stateSessionId] ?? []) {
      if (record.editing || !record.payload.sendOptions?.initialExecutorIntent)
        continue;
      store.updateQueuedMessage(stateSessionId, record.recordId, {
        ...record.payload,
        sendOptions: {
          ...record.payload.sendOptions,
          initialExecutorIntent: undefined,
        },
      });
    }
  }, [sessionId, stateSessionId]);

  const handleProviderChangeWithContextReset = useCallback(
    (providerId: string) => {
      markInitialExecutorPinned();
      personaTargetEpochRef.current += 1;
      if (providerId === selectedProvider) {
        return;
      }

      useChatStore.getState().resetTokenState(stateSessionId);
      handleProviderChange(providerId);
    },
    [
      handleProviderChange,
      selectedProvider,
      stateSessionId,
      markInitialExecutorPinned,
    ],
  );

  const handleModelChangeWithContextReset = useCallback(
    (modelId: string, model?: ModelOption) => {
      markInitialExecutorPinned();
      personaTargetEpochRef.current += 1;
      const nextModelProviderId = model?.providerId;
      if (
        modelId === effectiveModelSelection?.id &&
        (!nextModelProviderId ||
          nextModelProviderId === effectiveModelSelection?.modelProviderId)
      ) {
        return;
      }
      useChatStore.getState().resetTokenState(stateSessionId);
      handleModelChange(modelId, model);
    },
    [
      effectiveModelSelection?.id,
      effectiveModelSelection?.modelProviderId,
      handleModelChange,
      markInitialExecutorPinned,
      stateSessionId,
    ],
  );

  const handleUltracodeArmedChange = useCallback(
    (armed: boolean) => {
      if (!sessionId) {
        return;
      }
      useChatSessionStore.getState().patchSession(sessionId, {
        ultracodeArmed: armed || undefined,
      });
    },
    [sessionId],
  );

  // A run setting chosen before the chat has started is remembered for this
  // agent and model, the same moment the model choice itself is remembered, so
  // the next new chat on that model opens on it.
  const rememberRunSettingsChoice = useCallback(
    (settings: { reasoningEffort?: string; fastMode?: boolean }) => {
      if (sessionHasStarted || !effectiveModelSelection?.id) {
        return;
      }
      setStoredModelRunSettings(
        selectedAgentId,
        {
          modelId: effectiveModelSelection.id,
          modelName: effectiveModelSelection.name,
          providerId: effectiveModelSelection.modelProviderId,
        },
        settings,
      );
    },
    [
      effectiveModelSelection?.id,
      effectiveModelSelection?.modelProviderId,
      effectiveModelSelection?.name,
      selectedAgentId,
      sessionHasStarted,
    ],
  );

  // Both run-setting handlers write the INTENT first and apply second. The
  // intent is what survives a model switch, so it is recorded even when the
  // current model is already running at the chosen value — and, when the write
  // is refused, it is rolled back together with the optimistic value.
  const handleReasoningEffortChange = useCallback(
    (value: string) => {
      markInitialExecutorPinned();
      if (!sessionId) {
        // No session to write to yet: the choice joins the pending selection
        // and is applied the moment one exists.
        setPendingRunSettings((previous) =>
          normalizeSessionRunSettings({ ...previous, effort: value }),
        );
        rememberRunSettingsChoice({ reasoningEffort: value });
        return;
      }
      const current = session?.reasoningEffort;
      if (!current) {
        // The write addresses the session's own config id, so with no config
        // there is nothing to send to — say so instead of returning into
        // silence, which reads as a dead slider from the outside.
        console.warn(
          "[reasoning-effort] session advertises no writable config; selection ignored",
          { sessionId, value },
        );
        return;
      }
      const previousDesired = session?.desiredRunSettings;
      const desiredRunSettings = normalizeSessionRunSettings({
        ...previousDesired,
        effort: value,
      });
      const offered = current.options.some((option) => option.id === value);
      const alreadyRunning = current.currentValue === value;
      useChatSessionStore.getState().patchSession(sessionId, {
        desiredRunSettings,
        ...(offered && !alreadyRunning
          ? { reasoningEffort: { ...current, currentValue: value } }
          : {}),
      });
      explicitRunSettingsBySessionRef.current[sessionId] = {
        ...explicitRunSettingsBySessionRef.current[sessionId],
        effort: value,
      };
      rememberRunSettingsChoice({ reasoningEffort: value });
      if (alreadyRunning) {
        return;
      }

      const targetAtRequest = session?.executionTarget;
      void reconcileSessionRunSettings({
        sessionId,
        desired: desiredRunSettings,
        // The menus as they were BEFORE the optimistic patch above, so the
        // chosen value still reads as one that has to be written.
        menus: {
          reasoningEffort: current,
          fastMode: session?.fastMode ?? null,
        },
      })
        .then((result) => {
          if (!result.error) {
            return;
          }
          const liveSession = useChatSessionStore
            .getState()
            .getSession(sessionId);
          if (
            !sameSessionExecutionTarget(
              liveSession?.executionTarget,
              targetAtRequest,
            ) ||
            liveSession?.reasoningEffort?.currentValue !== value
          ) {
            return;
          }
          useChatSessionStore.getState().patchSession(sessionId, {
            reasoningEffort: current,
            desiredRunSettings: previousDesired,
          });
        })
        .catch((error) => {
          console.error("Failed to set reasoning effort:", error);
        });
    },
    [
      rememberRunSettingsChoice,
      markInitialExecutorPinned,
      session?.desiredRunSettings,
      session?.executionTarget,
      session?.fastMode,
      session?.reasoningEffort,
      sessionId,
    ],
  );

  const handleFastModeChange = useCallback(
    (choice: boolean | "ultrafast") => {
      markInitialExecutorPinned();
      if (!sessionId) {
        if (choice === "ultrafast") {
          toast.error(i18n.t("chat:toolbar.fastModeFailed"));
          return;
        }
        setPendingRunSettings((previous) =>
          normalizeSessionRunSettings({ ...previous, fast: choice }),
        );
        rememberRunSettingsChoice({ fastMode: choice });
        return;
      }
      // Ultrafast belongs to this live model. Never save it as the Fast
      // preference of a different model, persona, or future chat.
      const enabled = choice === "ultrafast" ? undefined : choice;
      explicitRunSettingsBySessionRef.current[sessionId] = {
        ...explicitRunSettingsBySessionRef.current[sessionId],
        fast: enabled,
      };
      if (enabled !== undefined)
        rememberRunSettingsChoice({ fastMode: enabled });
      void applySessionSpeed(sessionId, choice).then((applied) => {
        if (!applied) toast.error(i18n.t("chat:toolbar.fastModeFailed"));
      });
    },
    [rememberRunSettingsChoice, markInitialExecutorPinned, sessionId],
  );

  const handleProjectChange = useCallback(
    (projectId: string | null) => {
      if (!sessionId) {
        setPendingProjectId(projectId);
        return;
      }
      void moveSessionToProject(sessionId, projectId).catch((error) => {
        console.error("Failed to move session to project:", error);
      });
    },
    [sessionId],
  );

  const handlePersonaChange = useCallback(
    async (personaId: string | null) => {
      const selectionEpoch = ++personaTargetEpochRef.current;
      if (personaId === selectedPersonaId) {
        return;
      }

      const persona = personas.find((candidate) => candidate.id === personaId);
      // The ranking only ESTABLISHES targets: a brand-new chat, a session
      // still pending creation, or one with no target yet. An existing chat
      // keeps the target the operator already has — switching personas there
      // follows the persona's own saved model (legacy path) and never lets
      // the ranking re-route a live session (D5: no surprise substitution).
      const establishesTarget =
        !sessionId ||
        session?.creationState === "pending" ||
        session?.creationState === "failed" ||
        !session?.executionTarget;
      let personaResolution: ApplicationExecutorOption | undefined = persona
        ? resolvePersonaTarget(persona, {
            applyRanking: establishesTarget,
            notify: true,
          })
        : undefined;
      if (persona && establishesTarget) {
        const targetAtRequest = useChatSessionStore
          .getState()
          .getSession(stateSessionId)?.executionTarget;
        try {
          personaResolution = await selectInitialChatExecutor({
            contextId: stateSessionId,
            // Only context actually available now: a draft or the role's own
            // instructions. Empty context preserves the existing manual path.
            prompt:
              useChatStore.getState().draftsBySession[stateSessionId] ??
              persona.systemPrompt,
            persona,
            fallback: personaResolution,
            context: {
              providers,
              getModelsForHarness: getInstalledModelsForAgent,
              rateLimits:
                useProviderRateLimitsStore.getState().snapshot?.providers ?? [],
              classOverrides: getRoutingPolicy().classOverrides,
              nearLimitPercent: getRoutingPolicy().chatNearLimitPercent,
            },
          });
        } catch (error) {
          // Initial lookup is advisory until a task is accepted. A local
          // selection-store failure must not disable the operator's persona.
          console.warn(
            "Initial chat executor lookup failed; preserving persona target",
            error,
          );
        }
        const liveSession = useChatSessionStore
          .getState()
          .getSession(stateSessionId);
        if (
          selectionEpoch !== personaTargetEpochRef.current ||
          !sameSessionExecutionTarget(
            liveSession?.executionTarget,
            targetAtRequest,
          ) ||
          (sessionId &&
            liveSession?.creationState == null &&
            liveSession?.executionTarget)
        )
          return;
      }
      const personaTarget = personaResolution?.target;
      // A persona's effort and fast mode describe the model it names, so they
      // come along only with a concrete model. They are intent, never a
      // clamp: a value the model does not offer stays desired and the
      // reconciler says what runs instead. Whatever the operator chose in this
      // composer themselves still wins over the persona's.
      const personaRunSettingsForTarget = personaTarget?.modelId
        ? personaResolution?.runSettings
        : undefined;
      if (!sessionId) {
        setPendingPersonaRunSettings(personaRunSettingsForTarget);
      } else if (
        personaRunSettingsForTarget ||
        (establishesTarget && personaTarget)
      ) {
        // Recorded before the model apply below starts, so the reconcile that
        // follows its acknowledgement already judges against this intent.
        const liveSession = useChatSessionStore
          .getState()
          .getSession(sessionId);
        const desiredRunSettings = normalizeSessionRunSettings({
          ...(!establishesTarget ? liveSession?.desiredRunSettings : undefined),
          ...personaRunSettingsForTarget,
          ...explicitRunSettingsBySessionRef.current[sessionId],
        });
        if (
          !sameSessionRunSettings(
            liveSession?.desiredRunSettings,
            desiredRunSettings,
          )
        ) {
          useChatSessionStore
            .getState()
            .patchSession(sessionId, { desiredRunSettings });
          // No model moves when the persona names the one already running, so
          // no acknowledgement will reconcile; do it now, once the model has
          // reported its menus (silence would read as "no control").
          if (
            sameSessionExecutionTarget(
              liveSession?.executionTarget,
              personaTarget,
            ) &&
            (liveSession?.reasoningEffort || liveSession?.fastMode)
          ) {
            void reconcileSessionRunSettings({ sessionId });
          }
        }
      }

      if (personaTarget) {
        const harnessId = personaTarget.harnessId;
        if (!personaTarget.modelId) {
          if (!sessionId) {
            setPendingExecutionTarget(personaTarget);
            setPendingModelSelection(undefined);
            setGlobalSelectedProvider(harnessId);
          } else if (
            session?.creationState === "pending" ||
            session?.creationState === "failed"
          ) {
            // A draft has no host session to write to; a failed one is
            // created again on the persona's agent.
            clearCurrentModelSelectionIntent(sessionId);
            replaceSessionTargetAfterDispatch(sessionId, personaTarget);
            setGlobalSelectedProvider(harnessId);
            if (session.creationState === "failed") {
              retryDraftSessionCreation(sessionId);
            }
          } else {
            const previousTarget = session?.executionTarget;
            const requestId = createModelSelectionRequestId();
            clearCurrentModelSelectionIntent(sessionId);
            beginModelSelectionIntent(sessionId, {
              requestId,
              target: personaTarget,
              previousTarget,
            });
            setGlobalSelectedProvider(harnessId);
            void prepareCurrentSessionTarget(personaTarget)
              .then(() => {
                clearCurrentModelSelectionIntent(sessionId, requestId);
              })
              .catch((error) => {
                if (!isCurrentModelSelectionIntent(sessionId, requestId)) {
                  return;
                }
                clearCurrentModelSelectionIntent(sessionId, requestId);
                console.error("Failed to apply persona target:", error);
              });
          }
        } else {
          const personaModelProviderId = personaTarget.modelProviderId;
          const personaModelSelection: PreferredModelSelection = {
            id: personaTarget.modelId,
            name: personaTarget.modelName,
            modelProviderId: personaModelProviderId,
            source: "explicit",
          };

          if (!sessionId) {
            setPendingExecutionTarget(personaTarget);
            setPendingModelSelection(personaModelSelection);
            setGlobalSelectedProvider(harnessId);
          } else {
            const previousTarget = session?.executionTarget;
            const requestId = createModelSelectionRequestId();

            clearCurrentModelSelectionIntent(sessionId);
            beginModelSelectionIntent(sessionId, {
              requestId,
              target: personaTarget,
              previousTarget,
            });
            setGlobalSelectedProvider(harnessId);

            void applySessionModelSelection(
              personaModelProviderId,
              personaModelSelection,
              requestId,
            )
              .then(() => {
                clearCurrentModelSelectionIntent(sessionId, requestId);
              })
              .catch(async (error) => {
                const selectionStillCurrent = () =>
                  getModelSelectionIntent(sessionId)?.requestId === requestId;
                if (!selectionStillCurrent()) return;
                if (
                  await recoverStrandedProviderSession({
                    error,
                    sessionId,
                    providerId: personaModelProviderId,
                    modelSelection: personaModelSelection,
                    recreateSessionForProvider,
                    isSelectionCurrent: selectionStillCurrent,
                  })
                ) {
                  clearCurrentModelSelectionIntent(sessionId, requestId);
                  return;
                }
                if (!selectionStillCurrent()) return;
                clearCurrentModelSelectionIntent(sessionId, requestId);
                console.error("Failed to apply persona model:", error);
                rollbackToPreviousModel({
                  sessionId,
                  failedModelName: personaModelSelection.name,
                  previousTarget,
                  applySessionModelSelection,
                  prepareSelectedProvider,
                  setGlobalSelectedProvider,
                  restoreErrorMessage:
                    "Failed to restore previous model after persona model failure:",
                });
              });
          }
        }
      }
      const agentStore = useAgentStore.getState();
      const matchingAgent = agentStore.agents.find(
        (agent) => agent.personaId === personaId,
      );
      if (matchingAgent) {
        agentStore.setActiveAgent(matchingAgent.id);
      }
      if (!sessionId) {
        setPendingPersonaId(personaId);
        return;
      }
      useChatSessionStore
        .getState()
        .patchSession(sessionId, { personaId: personaId ?? undefined });
    },
    [
      applySessionModelSelection,
      personas,
      prepareCurrentSessionTarget,
      prepareSelectedProvider,
      recreateSessionForProvider,
      resolvePersonaTarget,
      providers,
      getInstalledModelsForAgent,
      stateSessionId,
      session?.creationState,
      session?.executionTarget,
      sessionId,
      selectedPersonaId,
      setGlobalSelectedProvider,
    ],
  );

  const personaInfo = selectedPersona
    ? { id: selectedPersona.id, name: selectedPersona.displayName }
    : undefined;
  const pendingDraftStoreWriteRef = useRef<{
    sessionId: string;
    text: string;
    generation: number;
  } | null>(null);
  const draftStoreWriteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const draftGenerationRef = useRef(0);
  const submittedDraftsBySessionRef = useRef<
    Record<string, Array<{ text: string; generation: number }>>
  >({});
  const draftPreservingSubmissionsBySessionRef = useRef<
    Record<string, string[]>
  >({});
  const cancelPendingDraftStoreWrite = useCallback(
    (targetSessionId: string, targetGeneration?: number) => {
      const pending = pendingDraftStoreWriteRef.current;
      if (!pending || pending.sessionId !== targetSessionId) {
        return;
      }
      if (
        targetGeneration !== undefined &&
        pending.generation !== targetGeneration
      ) {
        return;
      }
      if (draftStoreWriteTimerRef.current !== null) {
        clearTimeout(draftStoreWriteTimerRef.current);
        draftStoreWriteTimerRef.current = null;
      }
      pendingDraftStoreWriteRef.current = null;
    },
    [],
  );
  const flushPendingDraftStoreWrite = useCallback(() => {
    if (draftStoreWriteTimerRef.current !== null) {
      clearTimeout(draftStoreWriteTimerRef.current);
      draftStoreWriteTimerRef.current = null;
    }
    const pending = pendingDraftStoreWriteRef.current;
    if (!pending) {
      return;
    }
    pendingDraftStoreWriteRef.current = null;
    useChatStore.getState().setDraft(pending.sessionId, pending.text);
  }, []);
  const recordDraftPreservingSubmission = useCallback(
    (targetSessionId: string, text: string) => {
      const preservedSubmissions =
        draftPreservingSubmissionsBySessionRef.current[targetSessionId] ?? [];
      preservedSubmissions.push(text);
      draftPreservingSubmissionsBySessionRef.current[targetSessionId] =
        preservedSubmissions.slice(-10);
    },
    [],
  );
  const recordSubmittedDraft = useCallback(
    (targetSessionId: string, text: string) => {
      const pending = pendingDraftStoreWriteRef.current;
      const storedDraft =
        useChatStore.getState().draftsBySession[targetSessionId] ?? "";
      const generation =
        pending?.sessionId === targetSessionId && pending.text === text
          ? pending.generation
          : storedDraft === text
            ? draftGenerationRef.current
            : null;
      if (generation === null) {
        recordDraftPreservingSubmission(targetSessionId, text);
        return;
      }

      const submittedDrafts =
        submittedDraftsBySessionRef.current[targetSessionId] ?? [];
      submittedDrafts.push({ text, generation });
      submittedDraftsBySessionRef.current[targetSessionId] =
        submittedDrafts.slice(-10);
    },
    [recordDraftPreservingSubmission],
  );
  const takeSubmittedDraftGeneration = useCallback(
    (targetSessionId: string, text: string) => {
      const submittedDrafts =
        submittedDraftsBySessionRef.current[targetSessionId];
      if (!submittedDrafts?.length) {
        return null;
      }

      const submittedIndex = submittedDrafts.findIndex(
        (submitted) => submitted.text === text,
      );
      if (submittedIndex === -1) {
        return null;
      }

      const [{ generation }] = submittedDrafts.splice(submittedIndex, 1);
      if (submittedDrafts.length === 0) {
        delete submittedDraftsBySessionRef.current[targetSessionId];
      }
      return generation;
    },
    [],
  );
  const takeDraftPreservingSubmission = useCallback(
    (targetSessionId: string, text: string) => {
      const preservedSubmissions =
        draftPreservingSubmissionsBySessionRef.current[targetSessionId];
      if (!preservedSubmissions?.length) {
        return false;
      }

      const submittedIndex = preservedSubmissions.indexOf(text);
      if (submittedIndex === -1) {
        return false;
      }

      preservedSubmissions.splice(submittedIndex, 1);
      if (preservedSubmissions.length === 0) {
        delete draftPreservingSubmissionsBySessionRef.current[targetSessionId];
      }
      return true;
    },
    [],
  );
  const moveDraftPreservingSubmissions = useCallback(
    (fromSessionId: string, toSessionId: string) => {
      const preservedSubmissions =
        draftPreservingSubmissionsBySessionRef.current[fromSessionId];
      if (!preservedSubmissions?.length) {
        return;
      }

      const targetSubmissions =
        draftPreservingSubmissionsBySessionRef.current[toSessionId] ?? [];
      draftPreservingSubmissionsBySessionRef.current[toSessionId] = [
        ...targetSubmissions,
        ...preservedSubmissions,
      ].slice(-10);
      delete draftPreservingSubmissionsBySessionRef.current[fromSessionId];
    },
    [],
  );
  const getDraftSnapshot = useCallback((targetSessionId: string) => {
    const pending = pendingDraftStoreWriteRef.current;
    if (pending?.sessionId === targetSessionId) {
      return pending;
    }

    const text = useChatStore.getState().draftsBySession[targetSessionId] ?? "";
    return { sessionId: targetSessionId, text, generation: null };
  }, []);
  const handleMessageAccepted = useCallback(
    (acceptedSessionId: string, submittedText: string) => {
      const submittedDraftGeneration = takeSubmittedDraftGeneration(
        acceptedSessionId,
        submittedText,
      );
      if (submittedDraftGeneration !== null) {
        cancelPendingDraftStoreWrite(
          acceptedSessionId,
          submittedDraftGeneration,
        );
      }
      const wasSubmittedWithoutDraftOwnership =
        submittedDraftGeneration === null &&
        takeDraftPreservingSubmission(acceptedSessionId, submittedText);
      const draftSnapshot = getDraftSnapshot(acceptedSessionId);
      const hasNewerDraftEdit =
        submittedDraftGeneration !== null &&
        draftGenerationRef.current > submittedDraftGeneration;
      if (
        submittedDraftGeneration === null &&
        !wasSubmittedWithoutDraftOwnership &&
        draftSnapshot.generation !== null &&
        draftSnapshot.text === submittedText
      ) {
        cancelPendingDraftStoreWrite(
          acceptedSessionId,
          draftSnapshot.generation,
        );
      }
      onMessageAccepted?.(acceptedSessionId);
      const shouldPreserveDraft =
        hasNewerDraftEdit || wasSubmittedWithoutDraftOwnership;
      return shouldPreserveDraft ? false : undefined;
    },
    [
      cancelPendingDraftStoreWrite,
      getDraftSnapshot,
      onMessageAccepted,
      takeDraftPreservingSubmission,
      takeSubmittedDraftGeneration,
    ],
  );
  const {
    messages,
    chatState,
    error,
    tokenState,
    sendMessage,
    steerMessage,
    compactConversation,
    stopStreaming,
    streamingMessageId,
    activeRunId,
    isRunCancellationPending,
  } = useChat(
    stateSessionId,
    selectedProvider,
    effectiveSystemPrompt,
    personaInfo,
    {
      onMessageAccepted: sessionId ? handleMessageAccepted : undefined,
      ensurePrepared: prepareSessionForCurrentSelection,
    },
  );
  const resolvedTokenState = tokenState ?? INITIAL_TOKEN_STATE;
  // ACP harnesses manage their own context window; the app neither
  // compacts for them nor exposes compaction controls.
  const supportsAutoCompactContext = false;
  const supportsCompactionControls = false;
  const isCompactingContext = chatState === "compacting";
  const isQueuedSendBlocked = activeRunId !== null || isRunCancellationPending;
  const isQueuedSendBlockedNow = useCallback(() => {
    const liveRuntime = useChatStore
      .getState()
      .getSessionRuntime(stateSessionId);
    return (
      liveRuntime.activeRunId !== null || liveRuntime.isRunCancellationPending
    );
  }, [stateSessionId]);
  const sendWithAutoCompact = useCallback(
    (
      text: string,
      overridePersona?: { id: string | null; name?: string },
      attachments?: ChatAttachmentDraft[],
      sendOptions?: ChatSendOptions,
      sessionOverride?: Pick<
        ChatSession,
        "intent" | "agentBuilderOpen" | "targetAgentPath"
      >,
      options: { recordDraftSubmission?: boolean } = {},
    ) => {
      const builderSendOptions = composeBuilderSendOptions(
        sessionOverride ?? session,
        sendOptions,
      );
      const nextSendOptions = {
        ...(artifactFolderInstructions &&
        !builderSendOptions.assistantPromptCaptured &&
        !builderSendOptions.initialExecutorIntent
          ? {
              ...builderSendOptions,
              assistantPrompt: composeSystemPrompt(
                artifactFolderInstructions,
                builderSendOptions.assistantPrompt,
              ),
            }
          : builderSendOptions),
        ...(sendOptions?.sessionSelection
          ? {
              sessionSelection: sendOptions.sessionSelection,
              sessionSelectionToken: sendOptions.sessionSelectionToken,
            }
          : {}),
      };
      const shouldPassSendOptions =
        Boolean(sendOptions) || nextSendOptions.assistantPrompt != null;

      if (isQueuedSendBlockedNow()) {
        return false;
      }

      const recordDraftSubmission = () => {
        if (options.recordDraftSubmission !== false && sessionId) {
          recordSubmittedDraft(sessionId, text);
        }
      };
      const dispatchSend = () => {
        const baseSendOptions = shouldPassSendOptions
          ? nextSendOptions
          : undefined;
        // Send telemetry is anchored to the user-message commit: firing it
        // here, before dispatch, would emit for preparation/dispatch failures
        // that commit nothing, and the queue's automatic retry of those would
        // double-fire Message.Sent and Session.Started.
        return sendMessage(text, overridePersona, attachments, {
          ...baseSendOptions,
          onUserMessageCommitted: () => {
            baseSendOptions?.onUserMessageCommitted?.();
          },
        });
      };

      recordDraftSubmission();
      return dispatchSend();
    },
    [
      artifactFolderInstructions,
      isQueuedSendBlockedNow,
      recordSubmittedDraft,
      sendMessage,
      session,
      sessionId,
    ],
  );
  const isLoadingHistory = useChatStore((s) =>
    sessionId
      ? s.loadingSessionIds.has(sessionId) &&
        (s.messagesBySession[sessionId]?.length ?? 0) === 0
      : false,
  );
  const queuedHead = useChatStore(
    (state) => state.queuedMessageBySession[stateSessionId]?.[0] ?? null,
  );
  const hasQueuedMessages = queuedHead !== null;
  const deferredWorkspaceRecord = useChatStore((state) => {
    const record = state.queuedMessageBySession[stateSessionId]?.[0];
    return record?.kind === "deferred" &&
      (record.state as DeferredWorkspaceSend).type === "workspace-first-send"
      ? (record as typeof record & { state: DeferredWorkspaceSend })
      : null;
  });
  const unresolvedDeferredSend =
    deferredWorkspaceRecord?.state.error === UNRESOLVED_DEFERRED_SEND_ERROR &&
    !session?.executionTarget;
  const currentPreSendWorkspaceSetup =
    preSendWorkspaceSetup?.sessionId === stateSessionId
      ? preSendWorkspaceSetup
      : null;
  const canOfferPreSendWorkspaceSetup = Boolean(
    !readOnly &&
      sessionId &&
      session &&
      !sessionHasStarted &&
      !deferredWorkspaceRecord &&
      !hasQueuedMessages &&
      workspaceRepository.mode === "multi" &&
      project?.projectWorkspaces.some((workspace) =>
        isAskWorktreeStartupMode(workspace.startupMode),
      ) &&
      !workspaceAttachmentsEqualConfiguration(
        project.projectWorkspaces,
        session.workspaceAttachments,
      ),
  );
  const defaultWorkspaceSetup =
    (canOfferPreSendWorkspaceSetup || currentPreSendWorkspaceSetup) &&
    currentPreSendWorkspaceSetup?.status !== "selected"
      ? {
          status: currentPreSendWorkspaceSetup?.status ?? ("choice" as const),
          desired: project?.projectWorkspaces ?? [],
          error: currentPreSendWorkspaceSetup?.error,
        }
      : null;
  const preselectedWorkspaceStartupName =
    currentPreSendWorkspaceSetup?.status === "selected"
      ? currentPreSendWorkspaceSetup.startupName
      : undefined;
  useEffect(() => {
    if (
      !deferredWorkspaceRecord ||
      deferredWorkspaceRecord.state.error !== UNRESOLVED_DEFERRED_SEND_ERROR ||
      !session?.executionTarget
    ) {
      return;
    }
    void createDeferredWorkspaces(
      stateSessionId,
      deferredWorkspaceRecord.recordId,
      null,
    );
  }, [deferredWorkspaceRecord, session?.executionTarget, stateSessionId]);
  const queuedAgentBuilderSendNeedsPreparation = Boolean(
    session?.creationState == null &&
      queuedHead?.kind === "transport-ready" &&
      isAgentBuilderSkillSendOptions(queuedHead.payload.sendOptions) &&
      !session?.targetAgentPath,
  );
  const isQueuePreparationReady = Boolean(
    sessionId &&
      session?.creationState == null &&
      workspaceContextReady &&
      !deferredWorkspaceRecord &&
      !queuedAgentBuilderSendNeedsPreparation &&
      // Agent Builder owns a draft file that is keyed to the final backend
      // session id. Keep its accepted first send parked until that target is
      // ready, then let the normal queue drain compose the path-bound prompt.
      !(
        session?.intent === "build-agent" &&
        session.agentBuilderOpen !== false &&
        !session.targetAgentPath
      ),
  );
  const queueChatState = isQueuePreparationReady ? chatState : "thinking";
  const sendQueuedMessageWithAutoCompact = useCallback(
    (
      text: string,
      overridePersona?: { id: string | null; name?: string },
      attachments?: ChatAttachmentDraft[],
      sendOptions?: ChatSendOptions,
    ) => {
      const queuedPersona =
        overridePersona?.id === null
          ? undefined
          : overridePersona?.id
            ? useAgentStore.getState().getPersonaById(overridePersona.id)
            : selectedPersona;
      const derivedExecutionSystemPrompt = composeSystemPrompt(
        sendOptions?.capturedPersonaSystemPrompt ??
          formatPersonaSystemPrompt(queuedPersona),
        formatSessionSpawnPolicyPrompt(sessionNodeRole, queuedPersona),
        includedWorkspacesPrompt,
        projectInstructionsPrompt,
        workspaceInstructionsPrompt,
        projectWikiPrompt,
        appSkillsCatalogPrompt,
        availableSkillsCatalogPrompt,
        operatorProtocols,
      );
      const executionOptions =
        sendOptions?.executionSystemPrompt != null
          ? sendOptions
          : derivedExecutionSystemPrompt !== undefined
            ? {
                ...sendOptions,
                executionSystemPrompt: derivedExecutionSystemPrompt,
              }
            : sendOptions;
      return sendWithAutoCompact(
        text,
        overridePersona,
        attachments,
        executionOptions,
        undefined,
        { recordDraftSubmission: false },
      );
    },
    [
      appSkillsCatalogPrompt,
      availableSkillsCatalogPrompt,
      includedWorkspacesPrompt,
      operatorProtocols,
      projectInstructionsPrompt,
      projectWikiPrompt,
      selectedPersona,
      sendWithAutoCompact,
      sessionNodeRole,
      workspaceInstructionsPrompt,
    ],
  );
  const queue = useMessageQueue(
    stateSessionId,
    queueChatState,
    sendQueuedMessageWithAutoCompact,
    readOnly,
    isQueuedSendBlocked,
    isQueuePreparationReady,
  );
  const pendingBuilderActivationRef = useRef<
    Record<
      string,
      {
        promise: Promise<ChatSession | null>;
        queueRecordId?: string;
      }
    >
  >({});

  const isQueuedAgentBuilderRecordAuthoritative = useCallback(
    (recordId: string) => {
      const record =
        useChatStore.getState().queuedMessageBySession[stateSessionId]?.[0];
      return Boolean(
        record?.recordId === recordId &&
          record.kind === "transport-ready" &&
          isAgentBuilderSkillSendOptions(record.payload.sendOptions),
      );
    },
    [stateSessionId],
  );

  const ensureCurrentSessionIsAgentBuilder = useCallback(
    async (options?: {
      requireSelectedSkill?: boolean;
      queueRecordId?: string;
    }) => {
      if (!sessionId) {
        return null;
      }

      const pendingActivation = pendingBuilderActivationRef.current[sessionId];
      if (pendingActivation) {
        if (
          !options?.queueRecordId ||
          pendingActivation.queueRecordId === options.queueRecordId
        ) {
          return pendingActivation.promise;
        }
        await pendingActivation.promise;
      }

      if (
        options?.queueRecordId &&
        !isQueuedAgentBuilderRecordAuthoritative(options.queueRecordId)
      ) {
        return null;
      }

      const activation = (async () => {
        const chatSessions = useChatSessionStore.getState();
        const currentSession = chatSessions.getSession(sessionId);
        if (!currentSession) {
          return null;
        }
        if (
          currentSession.intent === "build-agent" &&
          currentSession.targetAgentPath
        ) {
          if (currentSession.agentBuilderOpen !== true) {
            chatSessions.patchSession(sessionId, { agentBuilderOpen: true });
            return { ...currentSession, agentBuilderOpen: true };
          }
          return currentSession;
        }

        const target = await preSeedDraftAgent(sessionId);
        if (
          options?.queueRecordId &&
          !isQueuedAgentBuilderRecordAuthoritative(options.queueRecordId)
        ) {
          await deletePersonaSource(target.path).catch((error) => {
            console.error("Failed to delete superseded agent draft:", error);
          });
          return null;
        }

        const liveChatSessions = useChatSessionStore.getState();
        const liveSession = liveChatSessions.getSession(sessionId);
        const liveSkills =
          useChatStore.getState().skillDraftsBySession[stateSessionId] ??
          EMPTY_SKILL_DRAFTS;

        if (
          !liveSession ||
          liveSession.archivedAt ||
          (options?.requireSelectedSkill &&
            !hasAgentBuilderSkillDraft(liveSkills))
        ) {
          await deletePersonaSource(target.path).catch((error) => {
            console.error("Failed to delete canceled agent draft:", error);
          });
          return null;
        }

        if (
          liveSession.intent === "build-agent" &&
          liveSession.targetAgentPath
        ) {
          await deletePersonaSource(target.path).catch((error) => {
            console.error("Failed to delete duplicate agent draft:", error);
          });
          return liveSession;
        }

        const patch = {
          intent: "build-agent" as const,
          agentBuilderOpen: true,
          targetAgentPath: target.path,
          targetAgentSlug: target.slug,
        };

        liveChatSessions.patchSession(sessionId, patch);

        const chatStateNow = useChatStore.getState();
        const currentSkills =
          chatStateNow.skillDraftsBySession[stateSessionId] ??
          EMPTY_SKILL_DRAFTS;
        chatStateNow.setSkillDrafts(
          stateSessionId,
          ensureAgentBuilderSkillDraft(currentSkills),
        );

        return { ...currentSession, ...patch };
      })();

      const pendingEntry = {
        promise: activation,
        queueRecordId: options?.queueRecordId,
      };
      pendingBuilderActivationRef.current[sessionId] = pendingEntry;
      try {
        return await activation;
      } finally {
        if (pendingBuilderActivationRef.current[sessionId] === pendingEntry) {
          delete pendingBuilderActivationRef.current[sessionId];
        }
      }
    },
    [isQueuedAgentBuilderRecordAuthoritative, sessionId, stateSessionId],
  );

  useEffect(() => {
    if (!queuedAgentBuilderSendNeedsPreparation || !sessionId) {
      return;
    }
    const queueRecordId = queuedHead?.recordId;
    if (!queueRecordId) {
      return;
    }
    void ensureCurrentSessionIsAgentBuilder({ queueRecordId }).catch(
      (error) => {
        if (!isQueuedAgentBuilderRecordAuthoritative(queueRecordId)) {
          return;
        }
        console.error("Failed to prepare queued agent builder:", error);
        markAgentBuilderSessionPreparationFailed(sessionId);
      },
    );
  }, [
    ensureCurrentSessionIsAgentBuilder,
    isQueuedAgentBuilderRecordAuthoritative,
    queuedAgentBuilderSendNeedsPreparation,
    queuedHead?.recordId,
    sessionId,
  ]);

  const captureSessionSelection = useCallback(
    (payload: QueuedMessagePayload): QueuedMessagePayload => {
      const requestedPersona =
        payload.persona.kind === "persona"
          ? useAgentStore.getState().getPersonaById(payload.persona.id)
          : undefined;
      const queuedPersona =
        payload.persona.kind === "inherit" ? selectedPersona : requestedPersona;
      const currentTarget = session?.executionTarget ?? pendingExecutionTarget;
      const initialTarget = currentTarget?.modelId
        ? currentTarget
        : effectiveModelSelection?.id && effectiveModelSelection.modelProviderId
          ? targetFromAgentModelSelection(selectedAgentId, {
              modelProviderId: effectiveModelSelection.modelProviderId,
              modelId: effectiveModelSelection.id,
              modelName: effectiveModelSelection.name,
            })
          : currentTarget;
      const capturedPersonaSystemPrompt =
        formatPersonaSystemPrompt(queuedPersona);
      const executionSystemPrompt =
        payload.sendOptions?.executionSystemPrompt ??
        (workspaceContextReady
          ? composeSystemPrompt(
              capturedPersonaSystemPrompt,
              formatSessionSpawnPolicyPrompt(sessionNodeRole, queuedPersona),
              includedWorkspacesPrompt,
              projectInstructionsPrompt,
              workspaceInstructionsPrompt,
              // A captured payload replaces the queued send path's own compose
              // wholesale, so the pointer has to ride along here or the project
              // loses it exactly on the sends that were captured.
              projectWikiPrompt,
              appSkillsCatalogPrompt,
              availableSkillsCatalogPrompt,
              operatorProtocols,
            )
          : undefined);
      const initialExecutorIntent =
        !explicitInitialPinsRef.current.has(stateSessionId) &&
        session?.initialExecutorMode !== "manual" &&
        (!sessionId || session?.initialExecutorMode === "automatic") &&
        !sessionHasStarted
          ? captureInitialChatExecutorIntent({
              persona: queuedPersona,
              current: initialTarget
                ? {
                    target: initialTarget,
                    runSettings:
                      session?.desiredRunSettings ?? pendingPersonaRunSettings,
                  }
                : undefined,
              context: {
                providers,
                getModelsForHarness: getInstalledModelsForAgent,
                rateLimits:
                  useProviderRateLimitsStore.getState().snapshot?.providers ??
                  [],
                classOverrides: getRoutingPolicy().classOverrides,
                nearLimitPercent: getRoutingPolicy().chatNearLimitPercent,
              },
            })
          : undefined;
      const sendOptions: ChatSendOptions = {
        ...payload.sendOptions,
        initialExecutorIntent,
        // The selector and dispatch must see the same accepted context. Capture
        // app-owned artifact guidance before selection, not during queue drain.
        ...(initialExecutorIntent
          ? {
              assistantPromptCaptured: true,
              assistantPrompt: payload.sendOptions?.assistantPromptCaptured
                ? payload.sendOptions.assistantPrompt
                : composeSystemPrompt(
                    artifactFolderInstructions,
                    payload.sendOptions?.assistantPrompt,
                  ),
            }
          : {}),
        ...(capturedPersonaSystemPrompt !== undefined
          ? { capturedPersonaSystemPrompt }
          : {}),
        ...(executionSystemPrompt !== undefined
          ? { executionSystemPrompt }
          : {}),
      };
      return {
        ...payload,
        persona:
          payload.persona.kind === "persona"
            ? {
                ...payload.persona,
                name: queuedPersona?.displayName ?? payload.persona.name,
              }
            : payload.persona,
        sendOptions,
      };
    },
    [
      appSkillsCatalogPrompt,
      artifactFolderInstructions,
      availableSkillsCatalogPrompt,
      includedWorkspacesPrompt,
      operatorProtocols,
      projectInstructionsPrompt,
      projectWikiPrompt,
      selectedPersona,
      sessionNodeRole,
      workspaceContextReady,
      workspaceInstructionsPrompt,
      stateSessionId,
      sessionId,
      session?.initialExecutorMode,
      session?.executionTarget,
      session?.desiredRunSettings,
      sessionHasStarted,
      pendingExecutionTarget,
      pendingPersonaRunSettings,
      providers,
      getInstalledModelsForAgent,
      effectiveModelSelection,
      selectedAgentId,
    ],
  );

  const updateCapturedQueuedMessage = useCallback(
    (recordId: string, payload: QueuedMessagePayload) => {
      const updated = queue.update(recordId, captureSessionSelection(payload));
      if (updated && sessionId) {
        recordDraftPreservingSubmission(sessionId, payload.text);
      }
      return updated;
    },
    [
      captureSessionSelection,
      queue,
      recordDraftPreservingSubmission,
      sessionId,
    ],
  );

  const enqueueCapturedMessage = useCallback(
    (payload: QueuedMessagePayload) =>
      queue.enqueue(
        payload.text,
        payload.persona.kind === "persona"
          ? payload.persona.id
          : payload.persona.kind === "none"
            ? null
            : undefined,
        payload.attachments,
        payload.sendOptions,
        payload.persona.kind === "persona" ? payload.persona.name : undefined,
      ),
    [queue],
  );

  const handleSend = useCallback(
    (
      text: string,
      personaId?: string | null,
      attachments?: ChatAttachmentDraft[],
      sendOptions?: ChatSendOptions,
    ) => {
      if (currentPreSendWorkspaceSetup?.status === "creating") {
        return false;
      }
      const personaName = personaId
        ? selectedPersona?.id === personaId
          ? selectedPersona.displayName
          : useAgentStore.getState().getPersonaById(personaId)?.displayName
        : undefined;
      const enqueueMessage = (options = sendOptions) => {
        const accepted = enqueueCapturedMessage(
          captureSessionSelection({
            text,
            persona: personaIntentFromComposer(personaId, personaName),
            attachments,
            sendOptions: options,
          }),
        );
        if (accepted && sessionId) {
          recordDraftPreservingSubmission(sessionId, text);
        }
        return accepted;
      };
      if (!sessionId) {
        if (readOnly) {
          return false;
        }
        return enqueueMessage();
      }

      if (readOnly) {
        return false;
      }

      // Draft sessions are interactive before backend creation finishes. Admit
      // an ordinary first send through the same first-send path used by ready
      // sessions, then let the queue's readiness gate hold it until promotion
      // replaces the renderer-local id with the backend session id.
      if (session?.creationState === "pending") {
        const payload = captureSessionSelection({
          text,
          persona: personaIntentFromComposer(personaId, personaName),
          attachments,
          sendOptions,
        });
        const hasQueuedMessages =
          (useChatStore.getState().queuedMessageBySession[stateSessionId]
            ?.length ?? 0) > 0;
        const accepted = hasQueuedMessages
          ? enqueueCapturedMessage(payload)
          : acceptFirstSend(sessionId, payload, {
              queueReady: true,
              startupName: preselectedWorkspaceStartupName,
              onNeedsName: onWorkspaceNameRequest,
            }).accepted;
        if (!accepted) {
          return false;
        }
        recordDraftPreservingSubmission(sessionId, text);
        onMessageAccepted?.(sessionId);
        if (personaId && personaId !== selectedPersonaId) {
          handlePersonaChange(personaId);
        }
        return true;
      }

      if (
        (session?.intent !== "build-agent" ||
          session.agentBuilderOpen === false) &&
        isAgentBuilderSkillSendOptions(sendOptions)
      ) {
        return (async () => {
          const builderSession = await ensureCurrentSessionIsAgentBuilder();
          if (!builderSession) return false;
          const onBuilderWorkspaceNameRequest = onWorkspaceNameRequest
            ? (request: WorkspaceNameRequest) =>
                onWorkspaceNameRequest({
                  ...request,
                  cancel: () => {
                    request.cancel();
                    const liveSession = useChatSessionStore
                      .getState()
                      .getSession(sessionId);
                    if (
                      liveSession?.intent === "build-agent" &&
                      liveSession.targetAgentPath ===
                        builderSession.targetAgentPath
                    ) {
                      useChatSessionStore.getState().patchSession(sessionId, {
                        intent: undefined,
                        targetAgentPath: undefined,
                        targetAgentSlug: undefined,
                      });
                      if (builderSession.targetAgentPath) {
                        void deletePersonaSource(
                          builderSession.targetAgentPath,
                        ).catch((error) => {
                          console.error(
                            "Failed to delete canceled agent draft:",
                            error,
                          );
                        });
                      }
                    }
                  },
                })
            : undefined;
          const deferredSendOptions = composeBuilderSendOptions(
            builderSession,
            sendOptions,
          );
          if (
            (useChatStore.getState().queuedMessageBySession[stateSessionId]
              ?.length ?? 0) > 0
          ) {
            enqueueMessage(deferredSendOptions);
            return true;
          }
          const firstSend = acceptFirstSend(
            sessionId,
            captureSessionSelection({
              text,
              persona: personaIntentFromComposer(personaId, personaName),
              attachments,
              sendOptions: deferredSendOptions,
            }),
            {
              cancelBuilderDraftPath:
                builderSession.targetAgentPath ?? undefined,
              startupName: preselectedWorkspaceStartupName,
              onNeedsName: onBuilderWorkspaceNameRequest,
            },
          );
          if (firstSend.accepted) {
            recordDraftPreservingSubmission(sessionId, text);
            onMessageAccepted?.(sessionId);
            if (personaId && personaId !== selectedPersonaId) {
              handlePersonaChange(personaId);
            }
            return true;
          }
          if (firstSend.needsName || firstSend.occupied) return false;
          if (personaId && personaId !== selectedPersonaId) {
            const accepted = enqueueMessage(deferredSendOptions);
            if (accepted) {
              handlePersonaChange(personaId);
            }
            return accepted;
          }
          if (!workspaceContextReady) {
            enqueueMessage(deferredSendOptions);
            return true;
          }
          return enqueueMessage(deferredSendOptions);
        })();
      }

      if ((queue.queuedRecords?.length ?? 0) > 0) {
        enqueueMessage();
        return true;
      }

      if (personaId && personaId !== selectedPersonaId) {
        const firstSend = acceptFirstSend(
          sessionId,
          captureSessionSelection({
            text,
            persona: personaIntentFromComposer(personaId, personaName),
            attachments,
            sendOptions,
          }),
          {
            startupName: preselectedWorkspaceStartupName,
            onNeedsName: onWorkspaceNameRequest,
          },
        );
        if (firstSend.accepted) {
          recordDraftPreservingSubmission(sessionId, text);
          onMessageAccepted?.(sessionId);
          handlePersonaChange(personaId);
          return true;
        }
        if (firstSend.needsName || firstSend.occupied) return false;

        const accepted = enqueueMessage();
        if (accepted) {
          handlePersonaChange(personaId);
        }
        return accepted;
      }

      const currentSession = useChatSessionStore
        .getState()
        .getSession(sessionId);
      const preparedSendOptions =
        currentSession?.intent === "build-agent"
          ? composeBuilderSendOptions(currentSession, sendOptions)
          : sendOptions;
      const firstSend = acceptFirstSend(
        sessionId,
        captureSessionSelection({
          text,
          persona: personaIntentFromComposer(personaId, personaName),
          attachments,
          sendOptions: preparedSendOptions,
        }),
        {
          startupName: preselectedWorkspaceStartupName,
          onNeedsName: onWorkspaceNameRequest,
        },
      );
      if (firstSend.accepted) {
        recordDraftPreservingSubmission(sessionId, text);
        onMessageAccepted?.(sessionId);
        return true;
      }
      if (firstSend.needsName || firstSend.occupied) return false;

      if (!workspaceContextReady) {
        enqueueMessage(preparedSendOptions);
        return true;
      }

      return enqueueMessage(preparedSendOptions);
    },
    [
      captureSessionSelection,
      currentPreSendWorkspaceSetup?.status,
      enqueueCapturedMessage,
      ensureCurrentSessionIsAgentBuilder,
      handlePersonaChange,
      onMessageAccepted,
      onWorkspaceNameRequest,
      preselectedWorkspaceStartupName,
      queue,
      readOnly,
      recordDraftPreservingSubmission,
      session?.agentBuilderOpen,
      session?.creationState,
      session?.intent,
      sessionId,
      selectedPersona,
      selectedPersonaId,
      stateSessionId,
      workspaceContextReady,
    ],
  );

  // Plugins: what a plugin took down as the operator's dictation is sent as
  // their own message, through the send the composer uses.
  //
  // A send the app refuses (a chat that takes no message, a workspace that is
  // still being created) loses nothing: the dictated text stays in the
  // message box, as the operator's draft, and they are told.
  const keepRefusedDictation = useCallback(
    (dictated: PluginDraftText) => {
      // The box wrote the dictation into the draft as it was heard.
      flushPendingDraftStoreWrite();
      const store = useChatStore.getState();
      const draft = store.draftsBySession[stateSessionId] ?? "";
      if (!draft.includes(dictated.text)) {
        const joined = draft === "" || /\s$/.test(draft) ? "" : " ";
        store.setDraft(stateSessionId, `${draft}${joined}${dictated.text}`);
      }
      reportPluginSubmission({ submitted: dictated, accepted: false });
      toast.error(i18n.t("plugins:notifications.submitRefused"));
    },
    [flushPendingDraftStoreWrite, stateSessionId],
  );
  const pluginSubmitRef = useRef({
    handleSend,
    selectedPersonaId,
    keepRefusedDictation,
  });
  pluginSubmitRef.current = {
    handleSend,
    selectedPersonaId,
    keepRefusedDictation,
  };
  useEffect(() => {
    if (!sessionId) return;
    const listening = onPluginOperatorSubmit((dictated) => {
      if (dictated.sessionId !== sessionId) return;
      if (!claimPluginSubmission(dictated)) return;
      const {
        handleSend: send,
        selectedPersonaId: personaId,
        keepRefusedDictation: keep,
      } = pluginSubmitRef.current;
      const settle = (accepted: boolean) => {
        if (accepted) {
          reportPluginSubmission({ submitted: dictated, accepted: true });
        } else keep(dictated);
      };
      const sent = send(dictated.text, personaId);
      if (typeof sent === "boolean") settle(sent);
      else
        void sent.then(settle, (error) => {
          console.error("A dictated message was not sent:", error);
          settle(false);
        });
    }).catch((error) => {
      console.error("Failed to listen for dictated messages:", error);
      return null;
    });
    return () => {
      void listening.then((stop) => stop?.());
    };
  }, [sessionId]);

  const steerQueuedInFlightRef = useRef(false);
  const [isSteeringQueued, setIsSteeringQueued] = useState(false);

  const steerQueuedMessage = useCallback(async () => {
    const queuedMessage = queue.queuedMessage;
    if (
      steerQueuedInFlightRef.current ||
      !supportsSteering ||
      !queuedMessage ||
      !sessionId ||
      readOnly
    ) {
      return false;
    }

    steerQueuedInFlightRef.current = true;
    setIsSteeringQueued(true);
    try {
      // Messages that would share the next turn are steered together too: one
      // Steer empties a run of monitor and agent messages instead of asking
      // for a click per message.
      const batch = collectQueuedMessageBatch(queue.queuedRecords);
      if (batch.length > 1) {
        const { text, sendOptions } = queuedMessageBatchSend(sessionId, batch);
        const accepted = await steerMessage(text, undefined, sendOptions);
        if (accepted) {
          // A record edited or removed while the steer was under way is the
          // operator's latest word and stays as it is.
          const current =
            useChatStore.getState().queuedMessageBySession[sessionId] ?? [];
          for (const record of batch) {
            const latest = current.find(
              (entry) => entry.recordId === record.recordId,
            );
            if (latest?.payload === record.payload && !latest.editing) {
              queue.dismiss(record.recordId);
            }
          }
        }
        return accepted;
      }

      const accepted = await steerMessage(
        queuedMessage.text,
        queuedMessage.attachments,
        {
          ...queuedMessage.sendOptions,
          // Same telemetry anchor as dispatchSend: steerCore fires this only
          // once the backend acknowledges the steer (the provisional append is
          // rolled back otherwise), so a rejected steer emits nothing and the
          // retained record can still emit when it later drains or re-steers.
          onUserMessageCommitted: () => {
            queuedMessage.sendOptions?.onUserMessageCommitted?.();
          },
        },
      );
      if (accepted) {
        queue.dismiss();
      }
      return accepted;
    } finally {
      steerQueuedInFlightRef.current = false;
      setIsSteeringQueued(false);
    }
  }, [queue, readOnly, sessionId, steerMessage, supportsSteering]);

  const steerDraftMessage = useCallback(
    async (
      text: string,
      _personaId?: string,
      attachments?: ChatAttachmentDraft[],
      sendOptions?: ChatSendOptions,
    ) => {
      if (
        !sessionId ||
        readOnly ||
        !supportsSteering ||
        (chatState !== "thinking" && chatState !== "streaming")
      ) {
        return false;
      }

      return steerMessage(
        text,
        attachments,
        {
          ...sendOptions,
          // Same telemetry anchor as dispatchSend; see steerQueuedMessage.
          onUserMessageCommitted: () => {
            sendOptions?.onUserMessageCommitted?.();
          },
        },
        { queueIfUnavailable: true },
      );
    },
    [chatState, readOnly, sessionId, steerMessage, supportsSteering],
  );

  const handleCreatePersona = useCallback(() => {
    if (onCreatePersonaRequested) {
      onCreatePersonaRequested();
      return;
    }
    console.warn("Create-persona requested without an AppShell handler");
  }, [onCreatePersonaRequested]);

  const sessionDraftValue = useChatStore((s) =>
    sessionId ? (s.draftsBySession[sessionId] ?? "") : "",
  );
  const sessionSkillDrafts = useChatStore((s) =>
    sessionId
      ? (s.skillDraftsBySession[sessionId] ?? EMPTY_SKILL_DRAFTS)
      : EMPTY_SKILL_DRAFTS,
  );
  const sessionDraftAttachments = useChatStore((s) =>
    sessionId
      ? (s.draftAttachmentsBySession[sessionId] ?? EMPTY_ATTACHMENT_DRAFTS)
      : EMPTY_ATTACHMENT_DRAFTS,
  );
  const draftAttachments = sessionId
    ? sessionDraftAttachments
    : pendingDraftAttachments;
  const draftValue = sessionId ? sessionDraftValue : pendingDraftValue;
  const executorPolicy = useRoutingPolicyStore((state) => state.policy);
  const executorLimits = useProviderRateLimitsStore((state) => state.snapshot);
  const readExecutorSuggestion = useCallback<ChatExecutorSuggestionSource>(
    async (inventory) => {
      if (readOnly) return null;
      const target =
        pendingExecutionTarget ??
        session?.executionTarget ??
        (effectiveModelSelection?.id && effectiveModelSelection.modelProviderId
          ? targetFromAgentModelSelection(selectedAgentId, {
              modelProviderId: effectiveModelSelection.modelProviderId,
              modelId: effectiveModelSelection.id,
              modelName: effectiveModelSelection.name,
            })
          : undefined);
      return previewChatExecutor({
        contextId: stateSessionId,
        prompt: draftValue,
        persona: selectedPersona,
        current: target
          ? {
              target,
              runSettings: sessionId
                ? session?.desiredRunSettings
                : pendingRunSettingsForDisplay,
            }
          : undefined,
        pinned:
          sessionHasStarted ||
          session?.initialExecutorMode === "manual" ||
          explicitInitialPinsRef.current.has(stateSessionId) ||
          Boolean(sessionId && session?.initialExecutorMode !== "automatic"),
        context: {
          providers,
          getModelsForHarness: getInstalledModelsForAgent,
          rateLimits: executorLimits?.providers ?? [],
          classOverrides: executorPolicy.classOverrides,
          nearLimitPercent: executorPolicy.chatNearLimitPercent,
        },
        inventory,
      });
    },
    [
      readOnly,
      stateSessionId,
      draftValue,
      selectedPersona,
      pendingExecutionTarget,
      session?.executionTarget,
      session?.initialExecutorMode,
      sessionHasStarted,
      session?.desiredRunSettings,
      sessionId,
      pendingRunSettingsForDisplay,
      effectiveModelSelection,
      selectedAgentId,
      providers,
      getInstalledModelsForAgent,
      executorLimits,
      executorPolicy,
    ],
  );
  const storedSelectedSkills = sessionId
    ? sessionSkillDrafts
    : pendingSkillDrafts;
  const selectedSkills = storedSelectedSkills;
  const hasSelectedAgentBuilderSkill =
    hasAgentBuilderSkillDraft(selectedSkills);
  const agentBuilderSkillSelectionRef = useRef({
    sessionId: null as string | null,
    selected: false,
  });
  const handleDraftChange = useCallback(
    (text: string) => {
      if (pendingDraftStoreWriteRef.current?.sessionId !== stateSessionId) {
        flushPendingDraftStoreWrite();
      }
      const generation = draftGenerationRef.current + 1;
      draftGenerationRef.current = generation;
      pendingDraftStoreWriteRef.current = {
        sessionId: stateSessionId,
        text,
        generation,
      };
      if (text.length === 0) {
        flushPendingDraftStoreWrite();
        return;
      }
      if (draftStoreWriteTimerRef.current !== null) {
        clearTimeout(draftStoreWriteTimerRef.current);
      }
      draftStoreWriteTimerRef.current = setTimeout(
        flushPendingDraftStoreWrite,
        DRAFT_STORE_UPDATE_DEBOUNCE_MS,
      );
    },
    [flushPendingDraftStoreWrite, stateSessionId],
  );
  useEffect(() => flushPendingDraftStoreWrite, [flushPendingDraftStoreWrite]);
  useEffect(() => {
    const clientSessionId = session?.clientSessionId;
    if (!sessionId || !clientSessionId || clientSessionId === sessionId) {
      return;
    }
    moveDraftPreservingSubmissions(clientSessionId, sessionId);
    const pending = pendingDraftStoreWriteRef.current;
    if (pending?.sessionId !== clientSessionId) {
      return;
    }
    pendingDraftStoreWriteRef.current = {
      sessionId,
      text: pending.text,
      generation: pending.generation,
    };
    flushPendingDraftStoreWrite();
  }, [
    flushPendingDraftStoreWrite,
    moveDraftPreservingSubmissions,
    session?.clientSessionId,
    sessionId,
  ]);
  const handleSkillsChange = useCallback(
    (skills: typeof selectedSkills) => {
      useChatStore.getState().setSkillDrafts(stateSessionId, skills);
    },
    [stateSessionId],
  );
  const handleDraftAttachmentsChange = useCallback(
    (attachments: ChatAttachmentDraft[]) => {
      useChatStore.getState().setDraftAttachments(stateSessionId, attachments);
    },
    [stateSessionId],
  );

  useEffect(() => {
    const previousSelection = agentBuilderSkillSelectionRef.current;
    const selectionBelongsToCurrentSession =
      previousSelection.sessionId === stateSessionId;
    const skillWasJustSelected =
      hasSelectedAgentBuilderSkill &&
      (selectionBelongsToCurrentSession
        ? !previousSelection.selected
        : session?.intent !== "build-agent");

    agentBuilderSkillSelectionRef.current = {
      sessionId: stateSessionId,
      selected: hasSelectedAgentBuilderSkill,
    };

    if (
      !sessionId ||
      !skillWasJustSelected ||
      session?.creationState === "pending" ||
      (session?.intent === "build-agent" && session.agentBuilderOpen !== false)
    ) {
      return;
    }

    void ensureCurrentSessionIsAgentBuilder({
      requireSelectedSkill: true,
    })
      .then((builderSession) => {
        if (!builderSession) {
          return;
        }

        const chatState = useChatStore.getState();
        if (
          isAgentBuilderMentionOnlyDraft(
            chatState.draftsBySession[stateSessionId] ?? "",
          )
        ) {
          chatState.clearDraft(stateSessionId);
        }
      })
      .catch((error) => {
        console.error("Failed to prepare selected agent builder:", error);
        markAgentBuilderSessionPreparationFailed(sessionId);
      });
  }, [
    ensureCurrentSessionIsAgentBuilder,
    hasSelectedAgentBuilderSkill,
    session?.agentBuilderOpen,
    session?.creationState,
    session?.intent,
    sessionId,
    stateSessionId,
  ]);

  const scrollTarget = useChatStore((s) =>
    sessionId ? (s.scrollTargetMessageBySession[sessionId] ?? null) : null,
  );
  const handleScrollTargetHandled = useCallback(() => {
    if (!sessionId) {
      return;
    }
    useChatStore.getState().clearScrollTargetMessage(sessionId);
  }, [sessionId]);

  useEffect(() => {
    if (!sessionId || !isHomeSession) {
      return;
    }

    flushPendingDraftStoreWrite();

    // A click before Home finishes bootstrapping is still a manual choice.
    // Transfer its provenance along with the pending target and run settings.
    if (explicitInitialPinsRef.current.delete(PENDING_HOME_SESSION_ID)) {
      explicitInitialPinsRef.current.add(sessionId);
      useChatSessionStore
        .getState()
        .patchSession(sessionId, { initialExecutorMode: "manual" });
    }

    // Pending values are read off the store below; the closures above keep
    // them in the dep array so this effect re-runs when home-side pending
    // state mutates.
    void pendingDraftValue;
    void pendingSkillDrafts;
    void pendingDraftAttachments;
    void pendingQueuedMessage;

    const chatStateNow = useChatStore.getState();
    const pendingDraft =
      chatStateNow.draftsBySession[PENDING_HOME_SESSION_ID] ?? "";
    const pendingSkills =
      chatStateNow.skillDraftsBySession[PENDING_HOME_SESSION_ID] ?? [];
    const pendingAttachments =
      chatStateNow.draftAttachmentsBySession[PENDING_HOME_SESSION_ID] ?? [];

    if (pendingDraft && !chatStateNow.draftsBySession[sessionId]) {
      chatStateNow.setDraft(sessionId, pendingDraft);
    }
    if (
      pendingSkills.length > 0 &&
      !chatStateNow.skillDraftsBySession[sessionId]?.length
    ) {
      chatStateNow.setSkillDrafts(sessionId, pendingSkills);
    }
    if (
      pendingAttachments.length > 0 &&
      !chatStateNow.draftAttachmentsBySession[sessionId]?.length
    ) {
      chatStateNow.setDraftAttachments(sessionId, pendingAttachments);
    }

    const hasPendingExecutionTarget = pendingExecutionTarget !== undefined;
    const hasPendingPersona = pendingPersonaId !== undefined;
    const hasPendingProject = pendingProjectId !== undefined;
    const hasPendingModel = pendingModelSelection !== undefined;
    const hasPendingComposerRunSettings = pendingRunSettings !== undefined;
    const hasPendingRunSettings =
      hasPendingComposerRunSettings || pendingPersonaRunSettings !== undefined;

    if (
      hasPendingExecutionTarget ||
      hasPendingPersona ||
      hasPendingProject ||
      hasPendingModel ||
      hasPendingRunSettings
    ) {
      const nextHarnessId =
        pendingExecutionTarget?.harnessId ?? selectedProvider;
      const nextPersonaId =
        pendingPersonaId !== undefined
          ? (pendingPersonaId ?? undefined)
          : session?.personaId;
      const nextProjectId =
        pendingProjectId !== undefined ? pendingProjectId : session?.projectId;
      const nextProject =
        nextProjectId == null
          ? null
          : (useProjectStore
              .getState()
              .projects.find((candidate) => candidate.id === nextProjectId) ??
            null);
      const sessionStore = useChatSessionStore.getState();
      const previousSession = sessionStore.getSession(sessionId);
      const previousTarget = previousSession?.executionTarget;
      const requestedHomeModel = pendingModelSelection ?? null;
      const requestedModelProviderId =
        pendingExecutionTarget?.modelProviderId ??
        requestedHomeModel?.modelProviderId ??
        nextHarnessId;
      const nextTarget =
        !hasPendingExecutionTarget && !hasPendingModel
          ? previousTarget
          : pendingExecutionTarget === null
            ? undefined
            : (pendingExecutionTarget ??
              (requestedHomeModel?.id && requestedModelProviderId
                ? targetFromAgentModelSelection(nextHarnessId, {
                    modelProviderId: requestedModelProviderId,
                    modelId: requestedHomeModel.id,
                    modelName: requestedHomeModel.name,
                  })
                : normalizeSessionExecutionTarget({
                    harnessId: nextHarnessId,
                  })));

      const patch: Partial<
        Pick<ChatSession, "personaId" | "projectId" | "desiredRunSettings">
      > = {};

      if (hasPendingPersona) {
        patch.personaId = nextPersonaId;
      }
      if (hasPendingRunSettings) {
        // The persona's values under the composer's: what the operator chose
        // here themselves wins over the persona they picked.
        patch.desiredRunSettings = normalizeSessionRunSettings({
          ...previousSession?.desiredRunSettings,
          ...pendingPersonaRunSettings,
          ...pendingRunSettings,
        });
      }
      if (hasPendingComposerRunSettings) {
        explicitRunSettingsBySessionRef.current[sessionId] = {
          ...explicitRunSettingsBySessionRef.current[sessionId],
          ...pendingRunSettings,
        };
      }
      if (hasPendingProject) {
        patch.projectId = nextProjectId ?? null;
        void updateSessionProject(sessionId, nextProjectId ?? null).catch(
          console.error,
        );
      }

      sessionStore.patchSession(sessionId, patch);
      // Consume pending state synchronously so a model-refresh-driven
      // re-render of this effect cannot replay it.
      setPendingExecutionTarget(undefined);
      setPendingPersonaId(undefined);
      setPendingProjectId(undefined);
      setPendingModelSelection(undefined);
      setPendingRunSettings(undefined);
      setPendingPersonaRunSettings(undefined);

      // A model change in flight reconciles run settings when it commits. With
      // none, apply the intent now — but only once the session has reported
      // its menus, or a model that has not answered yet would read as one
      // with no effort or fast control.
      if (
        hasPendingRunSettings &&
        !hasPendingExecutionTarget &&
        !hasPendingModel &&
        (previousSession?.reasoningEffort || previousSession?.fastMode)
      ) {
        void reconcileSessionRunSettings({ sessionId });
      }

      if (hasPendingExecutionTarget || hasPendingModel) {
        if (!nextTarget) {
          clearCurrentModelSelectionIntent(sessionId);
          replaceSessionTargetAfterDispatch(sessionId, undefined);
        } else {
          const homePendingModel = isModelExecutionTarget(nextTarget)
            ? {
                id: nextTarget.modelId,
                name: nextTarget.modelName,
                modelProviderId: nextTarget.modelProviderId,
                source: requestedHomeModel?.source ?? ("default" as const),
              }
            : null;
          const homePendingModelProviderId =
            homePendingModel?.modelProviderId ?? nextTarget.harnessId;
          const selectionRequestId = createModelSelectionRequestId();
          const nextWireProviderId =
            hostSelectionFromExecutionTarget(nextTarget).providerId ??
            nextHarnessId;

          beginModelSelectionIntent(sessionId, {
            requestId: selectionRequestId,
            target: nextTarget,
            previousTarget,
          });
          void syncPendingHomeModelSelection({
            sessionId,
            nextWireProviderId,
            nextProject,
            workspacePath: activeWorkspace?.path,
            homePendingModel,
            homePendingModelProviderId,
            selectionRequestId,
            previousTarget,
            catalogEntries,
            prepareCurrentSession,
            applySessionModelSelection,
            setGlobalSelectedProvider,
            recreateSessionForProvider,
          });
        }
      }
    }

    if (pendingQueuedMessage) {
      const movedRecordIds = movePendingHomeQueuedMessages(sessionId);
      if (movedRecordIds.length === 0) return;
      const firstMovedRecordId = movedRecordIds[0];
      const chatStore = useChatStore.getState();
      chatStore.markQueuedMessagesReady(sessionId);
      const movedRecord = chatStore.queuedMessageBySession[sessionId]?.find(
        (record) => record.recordId === firstMovedRecordId,
      );
      if (
        !movedRecord ||
        !prepareExistingFirstSend(sessionId, movedRecord.recordId, {
          onNeedsName: (request) => {
            onMessageAccepted?.(sessionId);
            onWorkspaceNameRequest?.(request);
          },
          onChoice: () => onMessageAccepted?.(sessionId),
        })
      ) {
        const chatStore = useChatStore.getState();
        for (const recordId of movedRecordIds) {
          chatStore.moveQueuedMessage(
            sessionId,
            PENDING_HOME_SESSION_ID,
            recordId,
          );
        }
        return;
      }
    }
    useChatStore.getState().clearDraft(PENDING_HOME_SESSION_ID);
    useChatStore.getState().clearSkillDrafts(PENDING_HOME_SESSION_ID);
    useChatStore.getState().clearDraftAttachments(PENDING_HOME_SESSION_ID);
    useChatStore.getState().dismissQueuedMessage(PENDING_HOME_SESSION_ID);
    useChatStore.getState().cleanupSession(PENDING_HOME_SESSION_ID);
  }, [
    activeWorkspace?.path,
    applySessionModelSelection,
    catalogEntries,
    isHomeSession,
    pendingDraftValue,
    pendingSkillDrafts,
    pendingDraftAttachments,
    pendingModelSelection,
    pendingExecutionTarget,
    pendingPersonaId,
    pendingProjectId,
    pendingRunSettings,
    pendingPersonaRunSettings,
    onWorkspaceNameRequest,
    onMessageAccepted,
    pendingQueuedMessage,
    prepareCurrentSession,
    recreateSessionForProvider,
    selectedProvider,
    setGlobalSelectedProvider,
    flushPendingDraftStoreWrite,
    session?.personaId,
    session?.projectId,
    sessionId,
  ]);

  const dismissQueuedMessage = useCallback(
    (recordId?: string) => {
      if (readOnly) return;
      const liveQueuedRecords =
        sessionId != null
          ? (useChatStore.getState().queuedMessageBySession[sessionId] ?? [])
          : [];
      const queuedRecords = queue.queuedRecords ?? liveQueuedRecords;
      const targetRecord = recordId
        ? queuedRecords.find((record) => record.recordId === recordId)
        : (queue.queuedRecord ?? queuedRecords[0]);
      const cancelBuilderDraftPath =
        targetRecord?.kind === "deferred"
          ? (targetRecord.state as DeferredWorkspaceSend).cancelBuilderDraftPath
          : undefined;
      queue.dismiss(recordId);
      if (!cancelBuilderDraftPath || !sessionId) return;

      const liveSession = useChatSessionStore.getState().getSession(sessionId);
      if (
        liveSession?.intent !== "build-agent" ||
        liveSession.targetAgentPath !== cancelBuilderDraftPath
      ) {
        return;
      }
      useChatSessionStore.getState().patchSession(sessionId, {
        intent: undefined,
        targetAgentPath: undefined,
        targetAgentSlug: undefined,
      });
      void deletePersonaSource(cancelBuilderDraftPath).catch((error) => {
        console.error("Failed to delete canceled agent draft:", error);
      });
    },
    [queue, readOnly, sessionId],
  );

  return {
    session,
    project,
    sessionArtifactCwd,
    messages,
    chatState,
    error,
    tokenState: resolvedTokenState,
    stopStreaming,
    streamingMessageId,
    compactConversation,
    canCompactContext:
      supportsCompactionControls &&
      messages.length > 0 &&
      chatState === "idle" &&
      !isQueuedSendBlocked,
    isCompactingContext,
    supportsAutoCompactContext,
    supportsCompactionControls,
    isContextUsageReady:
      hasContextUsageSnapshot && resolvedTokenState.contextLimit > 0,
    isLoadingHistory,
    queue: {
      ...queue,
      update: updateCapturedQueuedMessage,
      dismiss: dismissQueuedMessage,
    },
    deferredWorkspaceRecord,
    defaultWorkspaceSetup,
    deferredWorkspaceError: deferredWorkspaceRecord?.state.error,
    unresolvedDeferredSend,
    cancelDeferredWorkspaceName: () => {
      if (defaultWorkspaceSetup?.status === "naming") {
        setPreSendWorkspaceSetup({
          sessionId: stateSessionId,
          status: "choice",
        });
        return true;
      }
      return readOnly ? false : cancelDeferredWorkspaceNaming(stateSessionId);
    },
    createDeferredWorkspace: () => {
      if (defaultWorkspaceSetup?.status === "choice") {
        setPreSendWorkspaceSetup({
          sessionId: stateSessionId,
          status: "naming",
        });
        return true;
      }
      return readOnly
        ? false
        : chooseDeferredWorkspaceSetup(stateSessionId, true);
    },
    submitDeferredWorkspaceName: (name: string) => {
      if (defaultWorkspaceSetup?.status === "naming" && project) {
        const operationId = preSendWorkspaceOperationRef.current + 1;
        preSendWorkspaceOperationRef.current = operationId;
        setPreSendWorkspaceSetup({
          sessionId: stateSessionId,
          status: "creating",
        });
        void provisionPreSendProjectWorkspaces(
          stateSessionId,
          project,
          name,
        ).then(
          () =>
            setPreSendWorkspaceSetup((current) =>
              preSendWorkspaceOperationRef.current === operationId &&
              current?.sessionId === stateSessionId
                ? null
                : current,
            ),
          (error) => {
            console.error("Failed to configure project worktree:", error);
            setPreSendWorkspaceSetup((current) =>
              preSendWorkspaceOperationRef.current === operationId &&
              current?.sessionId === stateSessionId
                ? {
                    sessionId: stateSessionId,
                    status: "naming",
                    error:
                      error instanceof Error ? error.message : String(error),
                  }
                : current,
            );
          },
        );
        return;
      }
      return !readOnly && deferredWorkspaceRecord?.state.status === "naming"
        ? void createDeferredWorkspaces(
            stateSessionId,
            deferredWorkspaceRecord.recordId,
            name,
          )
        : undefined;
    },
    skipDeferredWorkspace: () => {
      if (defaultWorkspaceSetup) {
        setPreSendWorkspaceSetup({
          sessionId: stateSessionId,
          status: "selected",
          startupName: null,
        });
        return true;
      }
      return readOnly
        ? false
        : chooseDeferredWorkspaceSetup(stateSessionId, false);
    },
    sendDeferredAnyway: () =>
      !readOnly &&
      deferredWorkspaceRecord &&
      session?.creationState !== "failed"
        ? releaseDeferredWorkspaceSend(
            stateSessionId,
            deferredWorkspaceRecord.recordId,
            true,
          )
        : false,
    handleSend,
    workspaceSetupInProgress:
      currentPreSendWorkspaceSetup?.status === "creating",
    steerDraftMessage,
    canSteerMessage: Boolean(
      sessionId &&
        !readOnly &&
        supportsSteering &&
        (chatState === "thinking" || chatState === "streaming"),
    ),
    canSteerQueuedMessage: Boolean(
      sessionId &&
        !readOnly &&
        !isSteeringQueued &&
        supportsSteering &&
        (chatState === "thinking" || chatState === "streaming") &&
        queue.queuedMessage &&
        (queue.queuedMessage.text.trim() ||
          (queue.queuedMessage.attachments?.length ?? 0) > 0),
    ),
    steerQueuedMessage,
    draftValue,
    handleDraftChange,
    draftAttachments,
    handleDraftAttachmentsChange,
    selectedSkills,
    handleSkillsChange,
    skillProjectDirs,
    fileMentionProjectDirs,
    skillsEnabled: skillProviderCapabilities.supportsSkillMentions,
    scrollTarget,
    handleScrollTargetHandled,
    projectMetadataPending,
    workspaceContextReady,
    personas: displayedPersonas,
    selectedPersonaId,
    selectedPersona,
    handlePersonaChange,
    handleCreatePersona,
    pickerAgents,
    providersLoading,
    selectedProvider: selectedAgentId,
    handleProviderChange: handleProviderChangeWithContextReset,
    currentModelId: effectiveModelSelection?.id ?? null,
    currentModelProviderId: effectiveModelSelection?.modelProviderId ?? null,
    currentModelName: effectiveModelSelection?.name ?? null,
    currentExecutionTarget: session?.executionTarget,
    /** The inventory row of the selected model, for pre-session menus. */
    currentModelOption: effectiveModelOption,
    availableModels,
    modelsLoading,
    modelStatusMessage,
    handleModelChange: handleModelChangeWithContextReset,
    handlePickerOpen: handlePickerOpenWithReasoningRefresh,
    readExecutorSuggestion,
    reasoningEffort: session?.reasoningEffort,
    handleReasoningEffortChange,
    ultracodeArmed: session?.ultracodeArmed ?? false,
    handleUltracodeArmedChange,
    fastMode: session?.fastMode,
    desiredFastMode: session?.desiredRunSettings?.fast,
    /**
     * Effort and fast mode for a composer with no session yet: the picked
     * persona's, under what the operator chose here.
     */
    pendingRunSettings: pendingRunSettingsForDisplay,
    handleFastModeChange,
    runSettingsNotice: session?.runSettingsNotice ?? null,
    selectedProjectId: effectiveProjectId,
    availableProjects,
    handleProjectChange,
  };
}
