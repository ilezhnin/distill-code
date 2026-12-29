import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { AnimatePresence, motion } from "motion/react";
import { useShallow } from "zustand/react/shallow";
import { IconLayoutSidebarLeftCollapse } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { VirtualMessageTimelineGate } from "./VirtualMessageTimelineGate";
import {
  useChatHistoryStore,
  cancelCompleteHistory,
  loadCompleteHistory,
} from "../stores/chatHistoryStore";
import { ChatSearchBar } from "./ChatSearchBar";
import { WorkspaceSetupChoice } from "./WorkspaceSetupChoice";
import { summarizeProjectWorkspaceStartup } from "@/features/projects/lib/projectChatWorkspaces";
import { ChatAutomationIndicator } from "./ChatAutomationIndicator";
import { PluginStatusPills } from "@/features/plugins/contributions/PluginStatusPills";
import { DecorationOrnament } from "@/shared/decorations/visuals/runtime";
import { ChatInput } from "./ChatInput";
import { BackgroundTasksPanel } from "./BackgroundTasksPanel";
import { OwnedTaskLauncher } from "./OwnedTaskLauncher";
import { Button } from "@/shared/ui/button";
import { HarnessAgentFooter } from "./HarnessAgentFooter";
import { LoadingFlock } from "./LoadingFlock";
import { toolCallLabel } from "./ToolCallAdapter";
import { ChatLoadingSkeleton } from "./ChatLoadingSkeleton";
import { ConversationEmptyAvatar } from "./ConversationEmptyAvatar";
import { ArtifactPolicyProvider } from "../hooks/ArtifactPolicyContext";
import { ChatRightRail } from "./ChatRightRail";
import { ArtifactViewerPanel } from "./ArtifactViewerPanel";
import { ChildChatPanel } from "./ChildChatPanel";
import {
  CONVERSATION_MIN_WIDTH_WITH_SIDE_PANEL,
  SIDE_PANEL_RAIL_ALLOWANCE_PX,
} from "./SidePanelShell";
import { useOpenArtifact } from "../stores/artifactViewerStore";
import {
  useChildChatTabsStore,
  useOpenChildChatTabs,
} from "../stores/childChatTabsStore";
import {
  canOpenChildChatTab,
  resolveSidePanelSurface,
} from "../lib/childChatTabs";
import { ArtifactAutoOpenMount } from "./ArtifactAutoOpenMount";
import {
  CP_TOTAL_W,
  useChatContextPanelCompactViewport,
} from "./ChatContextPanel";
import { useFocusRegion } from "@/app/focus/FocusRegionProvider";
import { logSessionId, perfLog } from "@/shared/lib/perfLog";
import { Badge } from "@/shared/ui/badge";
import { cn } from "@/shared/lib/cn";
import {
  useChatSessionController,
  type WorkspaceNameRequest,
} from "../hooks/useChatSessionController";
import { useLoadChatTranscript } from "../hooks/useLoadChatTranscript";
import { useResizableAgentBuilderRail } from "../hooks/useResizableAgentBuilderRail";
import { useWorkspaceRepository } from "@/features/workspaces/workspaceRepository";
import { useChangeSessionFolder } from "../hooks/useChangeSessionFolder";
import {
  useChatSessionStore,
  type ChatSession,
} from "../stores/chatSessionStore";
import type { ChatInputControls, ComposerMessageEdit } from "../types";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { formatAcpErrorMessage } from "@/shared/api/acpErrors";
import {
  getEditableText,
  isEditableMessage,
  removeTranscriptMessage,
  updateTranscriptMessageText,
} from "../lib/editMessage";
import type { MessagePart } from "@/shared/types/messageParts";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { TerminalCapability } from "@/features/terminal/capabilities/TerminalCapability";
import { useTerminalController } from "@/features/terminal/hooks/useTerminalController";
import { TerminalDockPreview } from "@/features/terminal/ui/TerminalDockPreview";
import {
  getDefaultTerminalDockedPlacement,
  isTerminalDockDropZone,
  type TerminalDockedPlacement,
} from "@/features/terminal/model/terminalState";
import { useTerminalFallbackCwdPreference } from "@/features/terminal/lib/terminalCwdPreference";
import { ActiveChatFlockIndicator } from "@/shared/ui/SessionActivityIndicator";
import { getTextContent } from "@/shared/types/messages";
import { getMessageForkTarget } from "@/features/sessions/lib/sessionFork";
import type { ForkSessionHandler } from "@/features/sessions/hooks/useForkSession";
import { eventMatchesShortcutCommand } from "@/features/shortcuts/lib/shortcutRegistry";
import { useChatTranscriptSearch } from "@/features/chat/hooks/useChatTranscriptSearch";
import {
  isAgentBuilderVisible,
  isContextPanelVisible,
} from "@/features/chat/lib/chatCapabilityVisibility";
import type { TranscriptSearchBackend } from "@/features/chat/lib/transcriptSearchBackend";
import { liveActivity } from "@/features/chat/lib/agentWorkActivity";
import { noteOperatorSubmit } from "@/features/chat/lib/operatorSubmit";
import { scheduleAfterNextPaint } from "@/app/lib/scheduleAfterNextPaint";
import type { GlobalComposerHandoffRect } from "@/shared/ui/GlobalComposerPill";
import {
  type ConductorOpenChildIntent,
  ConductorTranscriptProvider,
  DEFAULT_OPEN_CHILD_INTENT,
} from "@/features/conductor/ConductorTranscriptContext";
import {
  type BrigadeNodesByMessageId,
  EMPTY_BRIGADE_NODES_BY_MESSAGE_ID,
  groupBrigadeNodesByHostMessage,
} from "@/features/conductor/brigadeAnchors";
import { useAgentNodeStore } from "@/features/conductor/agentNodeStore";
import { useConductorGraphStore } from "@/features/conductor/conductorGraphStore";
import {
  collectWavePlanSteps,
  flockConductorTranscript,
  NO_WAVE_PLAN_STEPS,
} from "@/features/conductor/flockConductorTranscript";
import type { WaveStep } from "@/features/conductor/flockWave";
import type { WorkerBrief } from "@/features/conductor/ConductorTranscriptContext";
import { stopOrchestratorSession } from "@/features/conductor/orchestratorControls";
import { OPERATOR_STOP_REASON } from "@/features/conductor/waveStop";
import { footerAgentNodes } from "@/features/conductor/sessionVisibility";
import { useParentChat } from "@/features/conductor/useParentChat";
import {
  brigadeWaitIndicator,
  withLiveJobStatus,
} from "@/features/conductor/brigadeActivity";
import { monitorJobsFor } from "@/features/conductor/monitorJobs";
import { useMonitorJobStore } from "@/features/conductor/monitorJobStore";
import { cronJobsForSessions, useCronStore } from "@/features/cron/cronStore";
import { BrigadeWaitIndicator } from "@/features/conductor/ui/BrigadeWaitIndicator";

/**
 * Whether two chip groupings say the same thing. Node arrays come straight from
 * the graph store, so identity comparison is the right test — this only has to
 * catch "the transcript array changed but the grouping did not", which is every
 * streamed token.
 */
function sameBrigadeGrouping(
  previous: BrigadeNodesByMessageId,
  next: BrigadeNodesByMessageId,
): boolean {
  if (previous === next) return true;
  if (previous.size !== next.size) return false;
  for (const [messageId, nodes] of next) {
    const before = previous.get(messageId);
    if (!before || before.length !== nodes.length) return false;
    for (let index = 0; index < nodes.length; index += 1) {
      if (before[index] !== nodes[index]) return false;
    }
  }
  return true;
}

/** Same idea for the per-message wave plans; step arrays are cached and frozen. */
function sameWavePlanSteps(
  previous: ReadonlyMap<string, readonly WaveStep[]>,
  next: ReadonlyMap<string, readonly WaveStep[]>,
): boolean {
  if (previous === next) return true;
  if (previous.size !== next.size) return false;
  for (const [messageId, steps] of next) {
    if (previous.get(messageId) !== steps) return false;
  }
  return true;
}

const CHAT_RESPONDING_PILL_CLASS =
  "rounded-full bg-surface-chat-responding-pill-bg text-surface-chat-responding-pill-fg shadow-[var(--shadow-chat)] [--flock-lead:var(--color-lead-400)] [--shimmer-ink:var(--color-surface-chat-responding-pill-fg)]";
const CLOSED_RIGHT_RAIL_DOCK_TARGET_WIDTH_PX = 48;
function shouldStageInitialTranscript(
  messages: readonly unknown[],
  isLoadingHistory: boolean,
): boolean {
  return messages.length > 0 && !isLoadingHistory;
}

interface ChatViewProps {
  sessionId: string;
  activeSession?: ChatSession | null;
  onCreatePersona?: () => void;
  onCreateProject?: (options?: {
    onCreated?: (projectId: string) => void;
  }) => void;
  onOpenProjectSettings?: (projectId: string) => void;
  onForkChat?: ForkSessionHandler;
  leftViewportOcclusionPx?: number;
  composerHandoffRequest?: number;
  composerHandoffSessionId?: string | null;
  composerHandoffActive?: boolean;
  composerHandoffInProgress?: boolean;
  onComposerHandoffTarget?: (rect: GlobalComposerHandoffRect) => void;
  onWorkspaceNameRequest?: (request: WorkspaceNameRequest) => void;
  onAgentBuilderCompleted?: (agentId: string) => void;
  /**
   * Opens the agents library view. Surfaced as the full-page agent editor's
   * back control, mirroring the agent profile page's back chevron.
   */
  onOpenAgentLibrary?: () => void;
  onSelectSession?: (sessionId: string) => void;
}

export function ChatView({
  sessionId,
  activeSession,
  onCreatePersona,
  onCreateProject,
  onOpenProjectSettings,
  onForkChat,
  leftViewportOcclusionPx = 0,
  composerHandoffRequest = 0,
  composerHandoffSessionId = null,
  composerHandoffActive = false,
  composerHandoffInProgress = false,
  onComposerHandoffTarget,
  onWorkspaceNameRequest,
  onAgentBuilderCompleted,
  onOpenAgentLibrary,
  onSelectSession,
}: ChatViewProps) {
  const { t, i18n } = useTranslation(["chat", "common"]);
  const loadChat = useLoadChatTranscript({ sessionId });
  // The conversation has room for exactly one side panel. `sidePanelSurface`
  // decides which one owns it; neither store is cleared when the other wins,
  // so closing the last child tab brings the artifact viewer straight back.
  const hasOpenArtifact = useOpenArtifact(sessionId) !== null;
  const openChildChatTabs = useOpenChildChatTabs(sessionId);
  const sidePanelSurface = resolveSidePanelSurface({
    hasChildChatTab: openChildChatTabs.length > 0,
    hasArtifact: hasOpenArtifact,
  });
  const isSidePanelOpen = sidePanelSurface !== "none";
  const mountStart = useRef(performance.now());
  const terminalRootRef = useRef<HTMLDivElement | null>(null);
  const chatColumnRef = useRef<HTMLDivElement | null>(null);
  const composerShellRef = useRef<HTMLDivElement | null>(null);
  const conversationDropTargetRef = useRef<HTMLDivElement | null>(null);
  const [conversationAttachmentDragOver, setConversationAttachmentDragOver] =
    useState(false);
  const transcriptSearchRootRef = useRef<HTMLDivElement | null>(null);
  const transcriptSearchBackendRef = useRef<TranscriptSearchBackend | null>(
    null,
  );
  const historyLoading = useChatHistoryStore((state) =>
    Boolean(state.searching[sessionId] || state.pages[sessionId]?.loading),
  );
  const search = useChatTranscriptSearch(transcriptSearchRootRef, {
    backendRef: transcriptSearchBackendRef,
    onSearch: () => {
      void loadCompleteHistory(sessionId);
      return () => cancelCompleteHistory(sessionId);
    },
    historyLoading,
  });
  const { close: closeSearch } = search;
  const controller = useChatSessionController({
    sessionId,
    onCreatePersonaRequested: onCreatePersona,
    onWorkspaceNameRequest,
  });
  const activeSessionClientSessionId = activeSession?.clientSessionId ?? null;

  useLayoutEffect(() => {
    const isComposerHandoffTargetSession =
      composerHandoffSessionId !== null &&
      (sessionId === composerHandoffSessionId ||
        activeSessionClientSessionId === composerHandoffSessionId);

    if (
      composerHandoffRequest <= 0 ||
      !composerHandoffInProgress ||
      !isComposerHandoffTargetSession
    ) {
      return;
    }

    let cancelled = false;

    const measure = () => {
      if (cancelled) {
        return;
      }

      const rect = composerShellRef.current?.getBoundingClientRect();
      if (rect) {
        onComposerHandoffTarget?.({
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
        });
      }
    };

    const frameId = window.requestAnimationFrame(measure);

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frameId);
    };
  }, [
    composerHandoffInProgress,
    composerHandoffRequest,
    activeSessionClientSessionId,
    composerHandoffSessionId,
    onComposerHandoffTarget,
    sessionId,
  ]);
  const workspaceRepository = useWorkspaceRepository();
  const effectiveSession = controller.session ?? activeSession ?? null;
  const conductorNode = useAgentNodeStore(
    (state) =>
      state.nodesById[sessionId] ??
      (effectiveSession?.id
        ? state.nodesById[effectiveSession.id]
        : undefined) ??
      (effectiveSession?.clientSessionId
        ? state.nodesById[effectiveSession.clientSessionId]
        : undefined),
  );
  const graphChildren = useAgentNodeStore(
    useShallow((state) =>
      footerAgentNodes(state.nodesById, conductorNode, [
        sessionId,
        effectiveSession?.id,
        effectiveSession?.clientSessionId,
      ]),
    ),
  );
  // An agent whose turn is over but whose flock-monitor job runs is waiting
  // on it: every brigade surface below (the footer, its stats, the line above
  // the composer) reads it as working through this one substitution.
  const liveJobOwnerIds = useMonitorJobStore((state) => state.liveOwnerIds);
  const conductorChildren = useMemo(
    () => withLiveJobStatus(graphChildren, liveJobOwnerIds),
    [graphChildren, liveJobOwnerIds],
  );
  // Include the current chat's aliases and its workers when matching job owners.
  const jobsById = useMonitorJobStore((state) => state.jobsById);
  const cronJobsById = useCronStore((state) => state.jobsById);
  const jobOwnerIds = useMemo(
    () =>
      new Set(
        [
          sessionId,
          effectiveSession?.id,
          effectiveSession?.clientSessionId,
          ...graphChildren.map((node) => node.sessionId),
        ].filter((id): id is string => typeof id === "string" && id.length > 0),
      ),
    [
      effectiveSession?.clientSessionId,
      effectiveSession?.id,
      graphChildren,
      sessionId,
    ],
  );
  const monitorJobs = useMemo(
    () => monitorJobsFor(jobsById, jobOwnerIds),
    [jobsById, jobOwnerIds],
  );
  const cronJobs = useMemo(
    () => cronJobsForSessions(cronJobsById, jobOwnerIds),
    [cronJobsById, jobOwnerIds],
  );
  const conductorReportsByRunId = useConductorGraphStore(
    (state) => state.reportsByRunId,
  );
  // The chat that started this one, when this chat is an agent of another: the
  // header over the brief names it and leads back to it.
  const parentConductor = useParentChat(conductorNode?.parentSessionId);
  const isConductorChat = conductorNode?.role === "conductor";
  // Any session that has agents under it shows them, not only the two roles
  // that were expected to. A worker that spawned its own subagents is the
  // case that made this matter: its chat knew about them and drew nothing.
  const showsNestedAgentFooter =
    conductorNode?.role === "conductor" ||
    conductorNode?.role === "orchestrator" ||
    conductorChildren.length > 0;
  // While the viewer panel is open it occupies row width much like the
  // sidebar occludes the viewport: include its floor allowance in the
  // compact-mode query so the right rail only docks when rail + viewer +
  // conversation genuinely fit side by side. Below that, the rail uses its
  // own compact overlay behavior instead of overflowing the row.
  const agentBuilderOpenForLayout = isAgentBuilderVisible(effectiveSession);
  const chatRowOcclusionPx =
    leftViewportOcclusionPx +
    (isSidePanelOpen ? SIDE_PANEL_RAIL_ALLOWANCE_PX : 0) +
    (agentBuilderOpenForLayout ? CP_TOTAL_W : 0);
  const isContextPanelCompactViewport =
    useChatContextPanelCompactViewport(chatRowOcclusionPx);
  const isRightRailOpen = useChatSessionStore((s) => s.isRightRailOpen);
  const setRightRailOpen = useChatSessionStore((s) => s.setRightRailOpen);
  const terminalWorkspacePath = useChatSessionStore((s) =>
    effectiveSession?.id
      ? workspaceRepository.chatWorkspaces(effectiveSession, {
          activePath: s.activeWorkspaceBySession[effectiveSession.id]?.path,
        }).primary?.path
      : null,
  );
  const { fallbackCwd: terminalFallbackCwd } =
    useTerminalFallbackCwdPreference();
  const isAgentBuilderOpen = agentBuilderOpenForLayout;
  const patchSession = useChatSessionStore((s) => s.patchSession);
  const agentBuilderContextState = effectiveSession?.agentBuilderContextState;
  const contextVisible = isContextPanelVisible(
    effectiveSession,
    isRightRailOpen,
  );

  useEffect(() => {
    if (
      !isAgentBuilderOpen ||
      !effectiveSession?.id ||
      agentBuilderContextState != null
    ) {
      return;
    }

    patchSession(effectiveSession.id, {
      agentBuilderContextState: "autoClosed",
    });
  }, [
    agentBuilderContextState,
    effectiveSession?.id,
    isAgentBuilderOpen,
    patchSession,
  ]);

  // The two-column builder layout below keys off *visibility* (main's
  // capability model can close the builder while the session keeps its
  // build-agent intent), so a closed builder renders as a normal chat row.
  const isAgentBuilderSession = isAgentBuilderOpen;
  // When editing an agent, the chat column can be collapsed so the builder rail
  // takes the full surface. This is per-session view state that intentionally
  // does NOT persist across app restarts. Editing an existing agent seeds the
  // collapsed state (agentBuilderChatStartCollapsed); creating a new agent
  // opens in the default split view. Keyed by sessionId so switching resets it.
  // `initialized` guards against clobbering a user toggle once the session
  // metadata (which may arrive after mount) resolves.
  const startCollapsed = Boolean(
    effectiveSession?.agentBuilderChatStartCollapsed,
  );
  const [chatCollapseState, setChatCollapseState] = useState<{
    sessionId: string;
    collapsed: boolean;
    initialized: boolean;
  }>({
    sessionId,
    collapsed: startCollapsed,
    initialized: isAgentBuilderSession,
  });
  if (chatCollapseState.sessionId !== sessionId) {
    setChatCollapseState({
      sessionId,
      collapsed: startCollapsed,
      initialized: isAgentBuilderSession,
    });
  } else if (!chatCollapseState.initialized && isAgentBuilderSession) {
    // Session metadata resolved after mount — seed from the edit hint once.
    setChatCollapseState({
      sessionId,
      collapsed: startCollapsed,
      initialized: true,
    });
  }
  const isSessionChatCollapsed =
    chatCollapseState.sessionId === sessionId && chatCollapseState.collapsed;
  const isAgentBuilderChatCollapsed =
    isAgentBuilderSession && isSessionChatCollapsed;
  const isViewerChatCollapsed =
    !isAgentBuilderSession && isSidePanelOpen && isSessionChatCollapsed;
  const toggleSessionChat = useCallback(() => {
    setChatCollapseState((current) =>
      current.sessionId === sessionId
        ? { ...current, collapsed: !current.collapsed, initialized: true }
        : { sessionId, collapsed: true, initialized: true },
    );
  }, [sessionId]);
  const toggleAgentBuilderChat = toggleSessionChat;

  useEffect(() => {
    if (!isAgentBuilderSession && !isSidePanelOpen && isSessionChatCollapsed) {
      setChatCollapseState((current) =>
        current.sessionId === sessionId
          ? { ...current, collapsed: false }
          : current,
      );
    }
  }, [
    isAgentBuilderSession,
    isSidePanelOpen,
    isSessionChatCollapsed,
    sessionId,
  ]);
  const {
    railFraction: builderRailFraction,
    isResizingRail: isResizingBuilderRail,
    separatorProps: builderRailSeparatorProps,
  } = useResizableAgentBuilderRail();
  // Two-column split for agent-builder sessions is driven by an animated CSS
  // grid template. Every state uses pure `fr` units (which interpolate) so
  // collapse/expand and drag-resize tween smoothly without jumping:
  //  - collapsed        → chat track goes to 0fr, builder fills the surface
  //  - after a drag     → tracks split by the stored fraction
  //  - default (equal)  → 50/50 split
  const builderFraction = builderRailFraction ?? 0.5;
  const agentBuilderGridTemplate = isAgentBuilderChatCollapsed
    ? "0fr 1fr"
    : `${1 - builderFraction}fr ${builderFraction}fr`;
  const isAgentBuilderTargetFailed =
    isAgentBuilderOpen && effectiveSession?.targetAgentDraftState === "failed";
  const hasVisibleRightRail =
    isAgentBuilderOpen ||
    Boolean(
      effectiveSession?.id && contextVisible && !isContextPanelCompactViewport,
    );
  // Each column slides in from the side it lives on — chat from the left
  // (negative offset), builder rail from the right — over a short distance
  // with a soft stagger. The entrance should read as the panels settling
  // into place, not flying in (BOT-1501 found the old bottom-up rise too
  // fast and aggressive).
  const agentBuilderChatColumnStyle = isAgentBuilderOpen
    ? ({
        "--agent-builder-column-enter-delay": "0ms",
        "--agent-builder-column-enter-x": "-16px",
      } as CSSProperties)
    : undefined;
  const agentBuilderRailColumnStyle = isAgentBuilderOpen
    ? ({
        "--agent-builder-column-enter-delay": "90ms",
        "--agent-builder-column-enter-x": "24px",
      } as CSSProperties)
    : undefined;
  const projectTerminalCwd = controller.project?.workingDirs?.[0] ?? null;
  const projectHasNoWorkspace = Boolean(
    controller.project && controller.project.workingDirs.length === 0,
  );
  const useConfiguredTerminalFallback =
    Boolean(terminalFallbackCwd) &&
    !terminalWorkspacePath &&
    !projectTerminalCwd &&
    (!effectiveSession?.projectId || projectHasNoWorkspace);
  const sessionTerminalCwd =
    useConfiguredTerminalFallback && terminalFallbackCwd
      ? terminalFallbackCwd
      : effectiveSession?.workingDir;
  const terminalCwd =
    terminalWorkspacePath ?? sessionTerminalCwd ?? projectTerminalCwd ?? null;

  // When a user action closes/collapses the terminal there is nowhere else
  // meaningful to land focus, so return it to the chat composer.
  const focusChatComposer = useCallback(() => {
    const composer = document.querySelector<HTMLTextAreaElement>(
      "[data-testid='chat-composer']:not(:disabled)",
    );
    composer?.focus();
  }, []);

  const terminal = useTerminalController({
    sessionId,
    cwd: terminalCwd,
    onFocusReturn: focusChatComposer,
  });
  const rightRailRef = useRef<HTMLDivElement | null>(null);
  const [terminalDockPreview, setTerminalDockPreview] =
    useState<TerminalDockedPlacement | null>(null);
  const terminalInRightRail =
    terminal.placement.kind === "docked" &&
    terminal.placement.region === "rightRail";
  const effectiveHasVisibleRightRail = hasVisibleRightRail;
  const getTerminalDockTargetForPointer = useCallback(
    (clientX: number, clientY: number): TerminalDockedPlacement | null => {
      const rightRailRect = rightRailRef.current?.getBoundingClientRect();
      if (rightRailRect) {
        const dockTargetLeft = effectiveHasVisibleRightRail
          ? rightRailRect.left
          : rightRailRect.right - CLOSED_RIGHT_RAIL_DOCK_TARGET_WIDTH_PX;
        if (
          clientX >= dockTargetLeft &&
          clientX <= rightRailRect.right &&
          clientY >= rightRailRect.top &&
          clientY <= rightRailRect.bottom
        ) {
          return getDefaultTerminalDockedPlacement("rightRail");
        }
      }

      const chatColumnRect = chatColumnRef.current?.getBoundingClientRect();
      if (
        chatColumnRect &&
        clientX >= chatColumnRect.left &&
        clientX <= chatColumnRect.right &&
        isTerminalDockDropZone(clientY)
      ) {
        return getDefaultTerminalDockedPlacement("chatColumn");
      }

      return null;
    },
    [effectiveHasVisibleRightRail],
  );
  const terminalAvailable = terminal.available;
  useEffect(() => {
    if (!terminal.isFloating && terminalDockPreview) {
      setTerminalDockPreview(null);
    }
  }, [terminal.isFloating, terminalDockPreview]);

  useEffect(() => {
    const ms = (performance.now() - mountStart.current).toFixed(1);
    perfLog(`[perf:chatview] ${logSessionId(sessionId)} mounted in ${ms}ms`);
  }, [sessionId]);

  // ChatView remounts per session via its key upstream; this covers the one
  // in-place id change (draft promotion) defensively. close() no-ops when
  // the bar is not open.
  // biome-ignore lint/correctness/useExhaustiveDependencies: sessionId is the re-close trigger.
  useEffect(() => {
    closeSearch();
  }, [closeSearch, sessionId]);

  const openRightRailForTerminal = useCallback(() => {
    if (!effectiveSession?.id || !terminalInRightRail) return;
    setRightRailOpen(true);
  }, [effectiveSession?.id, setRightRailOpen, terminalInRightRail]);

  const handleToggleTerminal = useCallback(() => {
    if (terminalInRightRail && !isRightRailOpen) {
      openRightRailForTerminal();
      terminal.expand();
      return;
    }
    terminal.toggle();
  }, [
    isRightRailOpen,
    openRightRailForTerminal,
    terminal.expand,
    terminal.toggle,
    terminalInRightRail,
  ]);

  const handleRunShellCommand = useCallback(
    (command: string, options?: { newTerminal?: boolean }) => {
      openRightRailForTerminal();
      terminal.runCommand(command, options);
    },
    [openRightRailForTerminal, terminal.runCommand],
  );

  const handleOpenTerminalAtPath = useCallback(
    (path: string) => {
      openRightRailForTerminal();
      terminal.openAtPath(path);
    },
    [openRightRailForTerminal, terminal.openAtPath],
  );
  const handleTerminalDockToRegion = useCallback(
    (region: TerminalDockedPlacement["region"]) => {
      if (region === "rightRail" && effectiveSession?.id) {
        setRightRailOpen(true);
      }
    },
    [effectiveSession?.id, setRightRailOpen],
  );

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (eventMatchesShortcutCommand(event, "view.toggleTerminal")) {
        event.preventDefault();
        handleToggleTerminal();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleToggleTerminal]);

  const handleCloseRightRail = useCallback(() => {
    if (!effectiveSession?.id || !contextVisible) return;
    const focusedInsideRail = rightRailRef.current?.contains(
      document.activeElement,
    );
    setRightRailOpen(false);
    if (focusedInsideRail) focusChatComposer();
  }, [
    contextVisible,
    effectiveSession?.id,
    focusChatComposer,
    setRightRailOpen,
  ]);

  const handleOpenContextPanel = useCallback(() => {
    if (!effectiveSession?.id) return;
    if (isAgentBuilderOpen) {
      patchSession(effectiveSession.id, {
        agentBuilderContextState: "userOpened",
      });
    }
    setRightRailOpen(true);
  }, [
    effectiveSession?.id,
    isAgentBuilderOpen,
    patchSession,
    setRightRailOpen,
  ]);

  // Missing-folder recovery notices carry a "Change folder" action; opening
  // the folder picker directly resolves them, so route the action straight
  // to the picker instead of just revealing the context panel (BOT-1471).
  const changeFolderSessionId = effectiveSession?.id ?? sessionId;
  const { changeFolder: handleChangeFolder } = useChangeSessionFolder(
    changeFolderSessionId,
    {
      defaultPath: terminalWorkspacePath ?? effectiveSession?.workingDir,
      attachWorkspace:
        workspaceRepository.mode === "multi" &&
        Boolean(controller.project?.name),
    },
  );
  const onTimelineChangeFolder = changeFolderSessionId
    ? handleChangeFolder
    : undefined;

  const showIndicator =
    controller.chatState === "thinking" ||
    controller.chatState === "streaming" ||
    controller.chatState === "waiting" ||
    controller.chatState === "compacting";
  const loadingChatState = controller.chatState as
    | "thinking"
    | "streaming"
    | "waiting"
    | "compacting";
  const chatInputControls = useMemo<ChatInputControls | undefined>(() => {
    if (!controller.skillsEnabled || composerHandoffActive) {
      return {
        ...(!controller.skillsEnabled ? { skills: false } : {}),
        ...(composerHandoffActive ? { autoFocus: false } : {}),
      };
    }

    return undefined;
  }, [composerHandoffActive, controller.skillsEnabled]);
  const shouldStageTranscript = shouldStageInitialTranscript(
    controller.messages,
    controller.isLoadingHistory,
  );
  const [initialTranscriptGate, setInitialTranscriptGate] = useState(() => ({
    sessionId,
    pending: shouldStageTranscript,
  }));
  const isPreparingInitialTranscript =
    initialTranscriptGate.sessionId === sessionId
      ? initialTranscriptGate.pending
      : shouldStageTranscript;
  const showTimelineLoading =
    controller.isLoadingHistory || isPreparingInitialTranscript;
  // Conductor chats included: the brigade indicator speaks only while the
  // conductor is idle and its workers are not, so while the conductor itself
  // thinks, reads or answers this pill is the one thing saying so.
  const shouldShowLoadingIndicator = showIndicator && !showTimelineLoading;
  // The line names what the turn is on and counts how long it has run, the
  // way a terminal harness's status line does, rather than one word for
  // every state.
  const streamingMessage = controller.streamingMessageId
    ? controller.messages.find(
        (message) => message.id === controller.streamingMessageId,
      )
    : undefined;
  const turnActivity = useMemo(
    () => liveActivity(streamingMessage?.content),
    [streamingMessage?.content],
  );
  const turnActivityLabel =
    turnActivity?.kind === "tool"
      ? toolCallLabel(t, turnActivity.request).text
      : turnActivity?.headline;
  const timelineMessages = useMemo(() => {
    const messages = isPreparingInitialTranscript ? [] : controller.messages;
    return isConductorChat
      ? flockConductorTranscript(messages, i18n.language)
      : messages;
  }, [
    controller.messages,
    i18n.language,
    isConductorChat,
    isPreparingInitialTranscript,
  ]);
  const handleStopChild = useCallback((childSessionId: string) => {
    void stopOrchestratorSession(childSessionId, OPERATOR_STOP_REASON);
  }, []);
  const openChildChatTab = useChildChatTabsStore((s) => s.open);
  const handleNavigateToChild = useCallback(
    (childSessionId: string) => {
      onSelectSession?.(childSessionId);
    },
    [onSelectSession],
  );
  const handleOpenChild = useCallback(
    (
      childSessionId: string,
      intent: ConductorOpenChildIntent = DEFAULT_OPEN_CHILD_INTENT,
    ) => {
      // `navigate` is the explicit "go there fully" action, reached from the
      // tab header's open-fully control. `openInTab` (what a chip click sends
      // now) and `reveal` both mean "show it to me without losing my place",
      // and fall back to navigation when there is no transcript to tab open.
      if (intent !== "navigate") {
        const child = conductorChildren.find(
          (node) => node.sessionId === childSessionId,
        );
        if (
          canOpenChildChatTab({
            childSessionId,
            hostSessionId: sessionId,
            childSessionIds: conductorChildren.map((node) => node.sessionId),
          })
        ) {
          openChildChatTab(sessionId, {
            sessionId: childSessionId,
            name: child?.displayName ?? childSessionId,
          });
          return;
        }
      }
      handleNavigateToChild(childSessionId);
    },
    [conductorChildren, handleNavigateToChild, openChildChatTab, sessionId],
  );
  // Grouped once per transcript instead of per bubble: every MessageBubble
  // only looks its own id up in this map.
  // `timelineMessages` is a new array on every streamed token, so both of these
  // derived maps would be too — and they are read through context, which
  // bypasses `memo`: a fresh context value re-renders every visible bubble. Both
  // are therefore held by ref and reused whenever the derived content is
  // unchanged, which during streaming is almost always.
  const brigadeGroupingRef = useRef<BrigadeNodesByMessageId>(
    EMPTY_BRIGADE_NODES_BY_MESSAGE_ID,
  );
  const brigadeNodesByMessageId = useMemo(() => {
    const next = showsNestedAgentFooter
      ? groupBrigadeNodesByHostMessage(conductorChildren, timelineMessages)
      : EMPTY_BRIGADE_NODES_BY_MESSAGE_ID;
    const previous = brigadeGroupingRef.current;
    if (sameBrigadeGrouping(previous, next)) return previous;
    brigadeGroupingRef.current = next;
    return next;
  }, [conductorChildren, showsNestedAgentFooter, timelineMessages]);
  const wavePlanStepsRef =
    useRef<ReadonlyMap<string, readonly WaveStep[]>>(NO_WAVE_PLAN_STEPS);
  const wavePlanStepsByMessageId = useMemo(() => {
    // Read from the *raw* transcript: distillation replaces the plan fence with
    // the rendered step list, so the machine-readable plan only exists here.
    const next = isConductorChat
      ? collectWavePlanSteps(controller.messages)
      : NO_WAVE_PLAN_STEPS;
    const previous = wavePlanStepsRef.current;
    if (sameWavePlanSteps(previous, next)) return previous;
    wavePlanStepsRef.current = next;
    return next;
  }, [controller.messages, isConductorChat]);
  // The brief is the first thing this chat was told: an agent another chat
  // started has it as its first user message. Only the id is derived here, so
  // a transcript that streams does not make the context value new per token.
  const briefMessageId = useMemo(
    () =>
      conductorNode?.parentSessionId
        ? controller.messages.find((message) => message.role === "user")?.id
        : undefined,
    [conductorNode?.parentSessionId, controller.messages],
  );
  const handleOpenParent = useCallback(() => {
    if (parentConductor) onSelectSession?.(parentConductor.sessionId);
  }, [onSelectSession, parentConductor]);
  const workerBrief = useMemo<WorkerBrief | undefined>(
    () =>
      conductorNode && briefMessageId
        ? {
            messageId: briefMessageId,
            node: conductorNode,
            parent: parentConductor,
            onOpenParent: parentConductor ? handleOpenParent : undefined,
          }
        : undefined,
    [briefMessageId, conductorNode, handleOpenParent, parentConductor],
  );
  // Nobody types into an owned task's chat, or into the one of an agent that
  // works inside another chat: a footer of its own says what can be done.
  const harnessAgent = effectiveSession?.harnessAgent;
  const hasComposer = !effectiveSession?.executionOwner && !harnessAgent;
  // The same answer `BrigadeWaitIndicator` reaches above the composer, which
  // only a chat with a composer draws.
  const workingListedBelow =
    hasComposer &&
    brigadeWaitIndicator({
      chatState: controller.chatState,
      children: conductorChildren,
    }).visible;
  const conductorTranscriptValue = useMemo(
    () => ({
      enabled: showsNestedAgentFooter,
      hostSessionId: sessionId,
      children: conductorChildren,
      reportsByRunId: conductorReportsByRunId,
      brigadeNodesByMessageId,
      wavePlanStepsByMessageId,
      onOpenChild: handleOpenChild,
      onStopChild: handleStopChild,
      workingListedBelow,
      workerBrief,
    }),
    [
      brigadeNodesByMessageId,
      conductorChildren,
      conductorReportsByRunId,
      handleOpenChild,
      handleStopChild,
      sessionId,
      showsNestedAgentFooter,
      wavePlanStepsByMessageId,
      workingListedBelow,
      workerBrief,
    ],
  );
  const suppressEmptyConversationPlaceholder =
    composerHandoffInProgress || controller.queue.queuedMessage !== null;

  // Editing a transcript message in place: the pencil on a message moves its
  // text into the composer, and sending rewrites the message on the host —
  // same id, same time, new text — then in the transcript. Held with the chat
  // it belongs to, so a chat switch mid-edit does not carry the edit over.
  const queryClient = useQueryClient();
  const [messageEdit, setMessageEdit] = useState<
    (ComposerMessageEdit & { sessionId: string }) | null
  >(null);
  const editingMessage =
    messageEdit?.sessionId === sessionId ? messageEdit : null;
  // Row actions need the latest committed transcript only when clicked.
  // Capturing the changing array would rerender every bubble on each token.
  const actionMessages = useRef(controller.messages);
  useLayoutEffect(() => {
    actionMessages.current = controller.messages;
  }, [controller.messages]);
  const handleEditMessage = useCallback(
    (messageId: string) => {
      const message = actionMessages.current.find(
        (candidate) => candidate.id === messageId,
      );
      if (!message || !isEditableMessage(message)) {
        return;
      }
      setMessageEdit({
        sessionId,
        messageId,
        role: message.role,
        text: getEditableText(message),
      });
    },
    [sessionId],
  );
  // One step of a reply, edited in the composer like the answer: the step's
  // own text goes in, and saving rewrites that step alone.
  const handleEditMessagePart = useCallback(
    (messageId: string, part: MessagePart) => {
      const message = actionMessages.current.find(
        (candidate) => candidate.id === messageId,
      );
      if (!message || !isEditableMessage(message, part)) {
        return;
      }
      setMessageEdit({
        sessionId,
        messageId,
        role: message.role,
        text: getEditableText(message, part),
        part,
      });
    },
    [sessionId],
  );
  const handleCancelMessageEdit = useCallback(() => {
    setMessageEdit(null);
  }, []);
  const editingPart = editingMessage?.part;
  const handleUpdateMessage = useCallback(
    async (messageId: string, text: string) => {
      const message = controller.messages.find(
        (candidate) => candidate.id === messageId,
      );
      if (!message) {
        setMessageEdit(null);
        return false;
      }
      try {
        const updated = await updateTranscriptMessageText(
          effectiveSession?.id ?? sessionId,
          message,
          text,
          { queryClient, part: editingPart },
        );
        if (updated) {
          setMessageEdit(null);
        }
        return updated;
      } catch (error) {
        toast.error(t("message.editFailed"), {
          description: formatAcpErrorMessage(error),
        });
        return false;
      }
    },
    [
      controller.messages,
      editingPart,
      effectiveSession?.id,
      queryClient,
      sessionId,
      t,
    ],
  );
  // Removing a step takes it out of the host's transcript for good, so the
  // bin asks first. Held with the chat it belongs to, like the edit.
  const [pendingRemoval, setPendingRemoval] = useState<{
    sessionId: string;
    messageId: string;
    part?: MessagePart;
  } | null>(null);
  const handleRemoveMessage = useCallback(
    (messageId: string) => setPendingRemoval({ sessionId, messageId }),
    [sessionId],
  );
  const handleRemoveMessagePart = useCallback(
    (messageId: string, part: MessagePart) => {
      setPendingRemoval({ sessionId, messageId, part });
    },
    [sessionId],
  );
  const confirmRemoval = useCallback(async () => {
    const removal = pendingRemoval;
    setPendingRemoval(null);
    if (!removal || removal.sessionId !== sessionId) {
      return;
    }
    const message = controller.messages.find(
      (candidate) => candidate.id === removal.messageId,
    );
    if (!message) {
      return;
    }
    // The steps after the removed one move up a place, so an edit of the
    // same reply in the composer would now name the wrong step.
    setMessageEdit((current) =>
      current?.messageId === removal.messageId ? null : current,
    );
    try {
      await removeTranscriptMessage(
        effectiveSession?.id ?? removal.sessionId,
        message,
        removal.part,
        { queryClient },
      );
    } catch (error) {
      toast.error(
        t(removal.part ? "message.removeStepFailed" : "message.removeFailed"),
        {
          description: formatAcpErrorMessage(error),
        },
      );
    }
  }, [
    controller.messages,
    effectiveSession?.id,
    pendingRemoval,
    sessionId,
    queryClient,
    t,
  ]);

  const handleForkFromMessage = useCallback(
    (messageId: string) => {
      if (!effectiveSession?.id || !onForkChat) {
        return;
      }

      const conversationThrough = getMessageForkTarget(
        actionMessages.current,
        messageId,
      );
      if (conversationThrough == null) {
        return;
      }

      void onForkChat(effectiveSession.id, { conversationThrough });
    },
    [effectiveSession?.id, onForkChat],
  );

  // Only gate the first render for a session. Later live updates should stream
  // into the mounted timeline without showing the skeleton again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: sessionId is the reset signal for the initial transcript gate.
  useEffect(() => {
    const pending = shouldStageInitialTranscript(
      controller.messages,
      controller.isLoadingHistory,
    );

    setInitialTranscriptGate((current) =>
      current.sessionId === sessionId && current.pending === pending
        ? current
        : { sessionId, pending },
    );

    if (!pending) {
      return;
    }

    return scheduleAfterNextPaint(() => {
      setInitialTranscriptGate((current) =>
        current.sessionId === sessionId && current.pending
          ? { sessionId, pending: false }
          : current,
      );
    });
  }, [sessionId]);

  let sendDisabledReason: string | undefined;
  if (effectiveSession?.creationState === "failed") {
    sendDisabledReason =
      effectiveSession.creationError ?? t("toolbar.sessionStartFailed");
  } else if (isAgentBuilderTargetFailed) {
    sendDisabledReason = t("toolbar.agentBuilderPrepareFailed");
  } else if (effectiveSession?.nativeAgentPending) {
    sendDisabledReason = t("toolbar.claudeAgentPending");
  }

  // The composer is owned by the timeline so it stays mounted across loading,
  // empty, and populated states without losing focus or draft text.
  const footerStatus =
    !composerHandoffActive && shouldShowLoadingIndicator ? (
      <AnimatePresence initial={false}>
        <div
          className={cn(
            "chat-response-status-enter flex h-8 items-center gap-2 px-3",
            CHAT_RESPONDING_PILL_CLASS,
          )}
        >
          <ActiveChatFlockIndicator size={14} />
          <LoadingFlock
            key="loading-indicator"
            chatState={loadingChatState}
            activity={turnActivityLabel}
            startedAt={streamingMessage?.created}
            className="mb-0 px-0"
            motionPreset="responding"
          />
        </div>
      </AnimatePresence>
    ) : null;

  // ↑-to-edit: recall the text of the most recent user message in this session.
  const handleRecallLastUserMessage = useCallback((): string | null => {
    const msgs = controller.messages;
    for (let i = msgs.length - 1; i >= 0; i--) {
      const msg = msgs[i];
      if (msg.role === "user") {
        const text = getTextContent(msg).trim();
        if (text.length > 0) return text;
      }
    }
    return null;
  }, [controller.messages]);

  const workspaceSetup = controller.defaultWorkspaceSetup
    ? controller.defaultWorkspaceSetup
    : controller.deferredWorkspaceRecord?.state;
  const deferredWorkspaceStartup = summarizeProjectWorkspaceStartup(
    workspaceSetup?.desired ?? [],
  );

  const timelineSessionId = effectiveSession?.id ?? sessionId;
  const composerFooter = effectiveSession?.executionOwner ? (
    <div
      className="pointer-events-auto p-4 text-sm text-muted-foreground"
      role="status"
    >
      {effectiveSession.executionOwner.kind === "task" ? (
        <>
          <p>{t("ownedTask.transcript")}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void controller.stopStreaming()}
          >
            {t("ownedTask.stop")}
          </Button>
        </>
      ) : (
        t("benchmarks:readOnlyTranscript")
      )}
    </div>
  ) : effectiveSession && harnessAgent ? (
    <HarnessAgentFooter
      key={effectiveSession.id}
      name={effectiveSession.title}
      harnessId={effectiveSession.executionTarget?.harnessId}
      agent={harnessAgent}
      onOpenChat={onSelectSession}
      onFork={
        onForkChat ? () => void onForkChat(effectiveSession.id) : undefined
      }
    />
  ) : (
    <div className="px-[var(--spacing-app-panel-gutter-inline)] pb-[var(--spacing-app-panel-gutter-inline)]">
      <div
        ref={composerShellRef}
        className={cn(
          "pointer-events-auto mx-auto w-full max-w-[var(--chat-composer-max-width)]",
          composerHandoffActive && "invisible pointer-events-none",
        )}
      >
        <BrigadeWaitIndicator
          chatState={controller.chatState}
          nodes={conductorChildren}
          jobs={monitorJobs}
          cronJobs={cronJobs}
          sessionId={sessionId}
        />
        <BackgroundTasksPanel sessionId={sessionId} />
        <ChatAutomationIndicator sessionId={sessionId} />
        <div className="flex flex-wrap items-center gap-1 pb-1 empty:hidden">
          <PluginStatusPills sessionId={timelineSessionId} />
        </div>
        <ChatInput
          surface="bare"
          innerBareSurface
          queuedMessageAccessory={
            controller.unresolvedDeferredSend ? (
              <p className="text-xs text-destructive" role="alert">
                {controller.deferredWorkspaceError}
              </p>
            ) : deferredWorkspaceStartup.worktreeCount > 0 &&
              (workspaceSetup?.status === "choice" ||
                workspaceSetup?.status === "naming" ||
                workspaceSetup?.status === "creating") ? (
              <WorkspaceSetupChoice
                state={workspaceSetup.status}
                worktreeCount={deferredWorkspaceStartup.worktreeCount}
                branchCount={deferredWorkspaceStartup.branchCount}
                exactCounts={deferredWorkspaceStartup.exact}
                error={workspaceSetup.error}
                onCancelName={controller.cancelDeferredWorkspaceName}
                onCreate={controller.createDeferredWorkspace}
                onSubmitName={controller.submitDeferredWorkspaceName}
                onSkip={controller.skipDeferredWorkspace}
              />
            ) : controller.deferredWorkspaceRecord?.state.status === "failed" &&
              controller.deferredWorkspaceError ? (
              <p className="px-5 py-2 text-xs text-destructive" role="alert">
                {controller.deferredWorkspaceError}
              </p>
            ) : null
          }
          controls={chatInputControls}
          skillProjectDirs={controller.skillProjectDirs}
          fileMentionProjectDirs={controller.fileMentionProjectDirs}
          skillProviderId={controller.selectedProvider}
          composerActions={{
            // A send from this composer is what takes a reader who scrolled
            // back into history to their own message.
            onSend: (...args) => {
              noteOperatorSubmit(timelineSessionId);
              return controller.handleSend(...args);
            },
            onLoadChat: loadChat,
            onSteerMessage: (text, personaId, attachments, options) => {
              noteOperatorSubmit(timelineSessionId);
              return controller.steerDraftMessage(
                text,
                personaId ?? undefined,
                attachments,
                options,
              );
            },
            canSteerMessage: controller.canSteerMessage,
            onSteerQueuedMessage: controller.steerQueuedMessage,
            canSteerQueuedMessage: controller.canSteerQueuedMessage,
            disabled:
              controller.projectMetadataPending ||
              controller.isCompactingContext,
            sendDisabled:
              effectiveSession?.creationState === "failed" ||
              effectiveSession?.nativeAgentPending === true ||
              isAgentBuilderTargetFailed ||
              controller.workspaceSetupInProgress,
            sendDisabledReason,
            queuedMessage: composerHandoffInProgress
              ? null
              : (controller.queue.queuedMessage ??
                controller.deferredWorkspaceRecord?.payload ??
                null),
            queuedMessages: composerHandoffInProgress
              ? []
              : (
                  controller.queue.queuedRecords ??
                  (controller.queue.queuedRecord
                    ? [controller.queue.queuedRecord]
                    : [])
                ).map((record) => ({
                  recordId: record.recordId,
                  payload: record.payload,
                })),
            onUpdateQueue: controller.queue.update,
            onEditQueue: controller.queue.beginEditing,
            onCancelQueueEdit: controller.queue.cancelEditing,
            editingMessage,
            onUpdateMessage: handleUpdateMessage,
            onCancelMessageEdit: handleCancelMessageEdit,
            onSendQueue:
              !controller.unresolvedDeferredSend &&
              (controller.deferredWorkspaceRecord?.state.status === "failed" ||
                controller.deferredWorkspaceRecord?.state.status === "held") &&
              effectiveSession?.creationState !== "failed"
                ? controller.sendDeferredAnyway
                : undefined,
            onDismissQueue:
              composerHandoffInProgress ||
              controller.deferredWorkspaceRecord?.state.status === "creating" ||
              controller.deferredWorkspaceRecord?.state.status === "naming"
                ? undefined
                : controller.queue.dismiss,
            onStop: controller.stopStreaming,
            isStreaming:
              controller.chatState === "streaming" ||
              controller.chatState === "thinking",
          }}
          stoppedMessages={controller.queue.stopped}
          onRecallLastUserMessage={handleRecallLastUserMessage}
          attachmentDropTargetRef={conversationDropTargetRef}
          onAttachmentDragOverChange={setConversationAttachmentDragOver}
          initialValue={controller.draftValue}
          initialAttachments={controller.draftAttachments}
          onDraftChange={controller.handleDraftChange}
          pluginDraftSessionId={sessionId}
          onDraftAttachmentsChange={controller.handleDraftAttachmentsChange}
          selectedSkills={controller.selectedSkills}
          onSkillsChange={controller.handleSkillsChange}
          personaPicker={{
            personas: controller.personas,
            selectedPersonaId: controller.selectedPersonaId,
            onPersonaChange: controller.handlePersonaChange,
          }}
          agentModelPicker={{
            accountSessionId: effectiveSession?.id ?? sessionId,
            providers: controller.pickerAgents,
            providersLoading: controller.providersLoading,
            selectedProvider: controller.selectedProvider,
            onProviderChange: controller.handleProviderChange,
            currentModelId: controller.currentModelId,
            currentModelProviderId: controller.currentModelProviderId,
            currentModel: controller.currentModelName ?? undefined,
            currentExecutionTarget: controller.currentExecutionTarget,
            availableModels: controller.availableModels,
            modelsLoading: controller.modelsLoading,
            modelStatusMessage: controller.modelStatusMessage,
            readExecutorSuggestion: controller.readExecutorSuggestion,
            onModelChange: controller.handleModelChange,
            onPickerOpen: controller.handlePickerOpen,
            // Switching provider in a live session can recreate it, so keep the
            // provider column behind an explicit reveal.
            providerColumnMode: "gated",
          }}
          reasoningEffort={{
            config: controller.reasoningEffort,
            onChange: controller.handleReasoningEffortChange,
            ultracode: {
              armed: controller.ultracodeArmed,
              setArmed: controller.handleUltracodeArmedChange,
            },
          }}
          fastMode={{
            config: controller.fastMode,
            desired: controller.desiredFastMode,
            onChange: controller.handleFastModeChange,
          }}
          runSettingsNotice={controller.runSettingsNotice}
          projectPicker={{
            selectedProjectId: controller.selectedProjectId,
            availableProjects: controller.availableProjects,
            onProjectChange: controller.handleProjectChange,
            onCreateProject: (options) =>
              onCreateProject?.({
                onCreated: (projectId) => {
                  controller.handleProjectChange(projectId);
                  options?.onCreated?.(projectId);
                },
              }),
          }}
          contextUsage={{
            contextTokens: controller.tokenState.accumulatedTotal,
            contextLimit: controller.tokenState.contextLimit,
            accumulatedCost: controller.tokenState.accumulatedCost,
            costBilling: controller.tokenState.costBilling,
            isContextUsageReady: controller.isContextUsageReady,
            onCompactContext: controller.compactConversation,
            canCompactContext: controller.canCompactContext,
            isCompactingContext: controller.isCompactingContext,
            supportsCompactionControls: controller.supportsCompactionControls,
          }}
        />
        <OwnedTaskLauncher
          draft={controller.draftValue}
          sessionId={effectiveSession?.id}
          isConductor={isConductorChat}
          onStarted={onSelectSession}
        />
      </div>
    </div>
  );

  const conversationPlaceholder = showTimelineLoading ? (
    <ChatLoadingSkeleton />
  ) : suppressEmptyConversationPlaceholder ? (
    <div className="flex w-full flex-1" aria-hidden="true" />
  ) : (
    <div className="flex w-full flex-1 flex-col items-center justify-center px-6">
      <AnimatePresence initial={false}>
        {controller.selectedPersona ? (
          <motion.div
            key="conversation-empty-avatar"
            className="overflow-hidden"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.25, ease: "easeInOut" }}
          >
            <div className="pb-4">
              <ConversationEmptyAvatar persona={controller.selectedPersona} />
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
      <p className="text-sm font-normal text-foreground">
        {harnessAgent
          ? t(
              `harnessAgent.silent.${harnessAgent.state === "running" ? "works" : "worked"}`,
            )
          : isConductorChat
            ? t("conductor.emptyState")
            : t("emptyState.startAConversation")}
      </p>
    </div>
  );
  const messageTimeline = (
    <VirtualMessageTimelineGate
      sessionId={timelineSessionId}
      messages={timelineMessages}
      streamingMessageId={controller.streamingMessageId}
      scrollTargetMessageId={controller.scrollTarget?.messageId ?? null}
      scrollTargetQuery={controller.scrollTarget?.query ?? null}
      onScrollTargetHandled={controller.handleScrollTargetHandled}
      searchContentRef={transcriptSearchRootRef}
      searchBackendRef={transcriptSearchBackendRef}
      onRunShellCommand={terminalAvailable ? handleRunShellCommand : undefined}
      onEditProject={onOpenProjectSettings}
      onChangeFolder={onTimelineChangeFolder}
      onOpenContextPanel={handleOpenContextPanel}
      onForkFromMessage={onForkChat ? handleForkFromMessage : undefined}
      onEditMessage={hasComposer ? handleEditMessage : undefined}
      onEditMessagePart={hasComposer ? handleEditMessagePart : undefined}
      onRemoveMessage={
        hasComposer && !showIndicator ? handleRemoveMessage : undefined
      }
      onRemoveMessagePart={
        hasComposer && !showIndicator ? handleRemoveMessagePart : undefined
      }
      showPlaceholder={showTimelineLoading}
      placeholder={conversationPlaceholder}
      footer={composerFooter}
      footerStatus={footerStatus}
    />
  );
  useFocusRegion({
    id: "terminal",
    label: "terminal",
    key: "t",
    enabled: terminal.visible && terminal.expanded,
    element: terminal.terminalRegionElement,
    getInitialFocus: () => {
      const terminalPanel =
        terminal.terminalRegionElement?.querySelector<HTMLElement>(
          "[data-terminal-panel]",
        ) ?? null;
      terminalPanel?.dispatchEvent(new CustomEvent("goose-terminal-focus"));
      return (
        terminal.terminalRegionElement?.querySelector<HTMLElement>(
          ".xterm-helper-textarea, .xterm textarea, textarea",
        ) ??
        terminalPanel ??
        terminal.terminalRegionElement?.querySelector<HTMLElement>(
          "button:not(:disabled)",
        ) ??
        null
      );
    },
  });

  const artifactSessionId = effectiveSession?.id ?? sessionId;

  return (
    <ConductorTranscriptProvider value={conductorTranscriptValue}>
      <ArtifactPolicyProvider
        messages={timelineMessages}
        sessionCwd={controller.sessionArtifactCwd}
        sessionId={artifactSessionId}
      >
        <ArtifactAutoOpenMount
          sessionId={artifactSessionId}
          isHistoryLoading={controller.isLoadingHistory}
          sessionCwd={controller.sessionArtifactCwd}
        />
        <div
          // The builder's resize divider measures this element to map pointer x
          // to a column fraction. It resolves the element by this attribute
          // rather than by counting parentElement hops, so inserting a wrapper
          // between the divider and this grid cannot silently corrupt the math.
          data-agent-builder-grid={isAgentBuilderSession ? "" : undefined}
          className={cn(
            // @container: the chat row is a size container so the viewer/
            // conversation min-width floors (cqw units) resolve against the
            // row's actual width — sidebar occlusion included — not the
            // viewport. The chat rim rises into the clip margins of this
            // row and of the chat column.
            "@container h-full min-h-0 min-w-0 overflow-clip [overflow-clip-margin:6px] px-[var(--spacing-app-panel-gutter-inline)] pb-[var(--spacing-app-panel-gutter-bottom)] pt-[var(--spacing-app-panel-gutter-top)]",
            !composerHandoffActive && "page-transition",
            // Agent-builder sessions lay out as a two-column grid so the chat can
            // slide in/out and the builder can be resized via the grid template.
            isAgentBuilderSession ? "grid" : "flex",
            !isAgentBuilderSession &&
              (effectiveHasVisibleRightRail || isSidePanelOpen) &&
              "gap-[var(--spacing-app-panel-gutter-inline)]",
          )}
          style={
            isAgentBuilderSession
              ? ({
                  gridTemplateColumns: agentBuilderGridTemplate,
                  // Collapse the inter-column gap to 0 when the chat is hidden so
                  // the builder truly fills the surface; animate it in step with
                  // the tracks so nothing jumps.
                  columnGap: isAgentBuilderChatCollapsed
                    ? "0px"
                    : "var(--spacing-app-panel-gutter-inline)",
                  transition: isResizingBuilderRail
                    ? "none"
                    : "grid-template-columns 240ms cubic-bezier(0.22, 1, 0.36, 1), column-gap 240ms cubic-bezier(0.22, 1, 0.36, 1)",
                } as CSSProperties)
              : undefined
          }
        >
          <div
            ref={chatColumnRef}
            data-chat-column
            className={cn(
              "relative flex min-h-0 min-w-0 flex-col overflow-clip [overflow-clip-margin:10px]",
              !isAgentBuilderSession &&
                !isViewerChatCollapsed &&
                "h-full flex-1",
              isViewerChatCollapsed && "hidden",
              isAgentBuilderSession && "agent-builder-column-enter",
              // While editing an agent the chat lives in a grid track that can
              // animate to zero width; clip its contents, without the margin
              // for the rim, so the slide reads cleanly. Kept mounted (not
              // unmounted) so composer draft/focus state survives the
              // collapse/expand toggle.
              isAgentBuilderChatCollapsed && "overflow-hidden",
            )}
            // `inert` (vs aria-hidden) removes the collapsed chat from the tab
            // order, pointer events, and the a11y tree in one step, so keyboard
            // and screen-reader users can't land in the invisible zero-width
            // panel while its focusable children stay mounted.
            inert={
              isAgentBuilderChatCollapsed || isViewerChatCollapsed
                ? true
                : undefined
            }
            style={{
              ...agentBuilderChatColumnStyle,
              // While the viewer is open, the conversation keeps a readable
              // floor; the viewer panel is the flex child that yields (down to
              // its own floor) when the row tightens. Skipped for agent-builder
              // sessions, where the grid track must be free to collapse to 0.
              ...(isSidePanelOpen &&
              !isAgentBuilderSession &&
              !isViewerChatCollapsed
                ? { minWidth: CONVERSATION_MIN_WIDTH_WITH_SIDE_PANEL }
                : null),
            }}
          >
            <DecorationOrnament slot="chat-rim" />
            <div
              ref={conversationDropTargetRef}
              data-decoration-chat
              className={cn(
                "relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-md bg-card",
                terminal.visible && !terminal.isFloating && "min-h-[280px]",
              )}
            >
              <DecorationOrnament slot="chat-hang" />
              {isAgentBuilderSession || isSidePanelOpen ? (
                <button
                  type="button"
                  aria-label={
                    isAgentBuilderSession
                      ? t("agentBuilder.hideChat")
                      : t("artifactViewer.hideChat")
                  }
                  title={
                    isAgentBuilderSession
                      ? t("agentBuilder.hideChat")
                      : t("artifactViewer.hideChat")
                  }
                  onClick={toggleSessionChat}
                  data-chat-overlay="right"
                  className="absolute right-3 top-3 z-30 inline-flex size-7 items-center justify-center rounded-full bg-card/80 text-muted-foreground backdrop-blur transition-colors hover:bg-card hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <IconLayoutSidebarLeftCollapse
                    className="size-4"
                    aria-hidden="true"
                  />
                </button>
              ) : null}
              {messageTimeline}
              {conversationAttachmentDragOver ? (
                <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center rounded-md border border-dashed border-border/80 bg-surface-glass-subtle p-6 [backdrop-filter:var(--backdrop-glass-subtle)] motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-150 [-webkit-backdrop-filter:var(--backdrop-glass-subtle)]">
                  <Badge variant="inverse">
                    {t("attachments.dropToAttach")}
                  </Badge>
                </div>
              ) : null}
              {search.isOpen ? (
                <div
                  data-chat-overlay="right"
                  className="pointer-events-none absolute inset-x-0 top-3 z-30 flex justify-center px-4 sm:justify-end sm:px-[var(--chat-transcript-inline-padding)]"
                >
                  <ChatSearchBar
                    query={search.query}
                    totalMatches={search.matchCount}
                    activeMatchIndex={search.activeMatchIndex}
                    isIndexing={search.isIndexing}
                    announcedTotalMatches={search.announcedMatchCount}
                    announcedActiveMatchIndex={search.announcedActiveMatchIndex}
                    announcedIsIndexing={search.announcedIsIndexing}
                    focusSignal={search.focusSignal}
                    onQueryChange={search.setQuery}
                    onNext={search.goToNext}
                    onPrevious={search.goToPrevious}
                    onClose={closeSearch}
                  />
                </div>
              ) : null}
            </div>
            {terminal.visible &&
            terminal.isFloating &&
            terminalDockPreview?.region === "chatColumn" ? (
              <TerminalDockPreview
                height={terminalDockPreview.size.height}
                surface="chatColumn"
              />
            ) : null}
            {terminal.visible && !terminalInRightRail ? (
              <div
                ref={terminalRootRef}
                className={cn(
                  terminal.isFloating
                    ? "contents"
                    : "mt-[var(--spacing-app-panel-gutter-inline)] flex min-h-0 shrink flex-col gap-2",
                )}
              >
                <TerminalCapability
                  controller={terminal}
                  rootRef={terminalRootRef}
                  sessionId={sessionId}
                  getDockTargetForPointer={getTerminalDockTargetForPointer}
                  onDockPreviewChange={setTerminalDockPreview}
                  onDockToRegion={handleTerminalDockToRegion}
                />
              </div>
            ) : null}
          </div>

          {/* One side region, two surfaces: whichever `sidePanelSurface`
              names is the one that mounts, so the panels can never fight over
              the row. The other surface keeps its tabs in its own store and
              comes back when this one closes. */}
          {artifactSessionId &&
          !isAgentBuilderSession &&
          sidePanelSurface === "artifact" ? (
            <ArtifactViewerPanel
              sessionId={artifactSessionId}
              chatCollapsed={isViewerChatCollapsed}
              onToggleChat={toggleSessionChat}
            />
          ) : null}

          {sessionId &&
          !isAgentBuilderSession &&
          sidePanelSurface === "child-chat" ? (
            <ChildChatPanel
              hostSessionId={sessionId}
              chatCollapsed={isViewerChatCollapsed}
              onToggleChat={toggleSessionChat}
              onNavigateToChild={
                onSelectSession ? handleNavigateToChild : undefined
              }
            />
          ) : null}

          <ChatRightRail
            ref={rightRailRef}
            session={effectiveSession}
            project={controller.project}
            sessionWorkingDir={
              workspaceRepository.chatWorkspaces(effectiveSession).primary
                ?.path ?? effectiveSession?.workingDir
            }
            contextVisible={contextVisible}
            agentBuilderChatCollapsed={isAgentBuilderChatCollapsed}
            builderRailSeparatorProps={builderRailSeparatorProps}
            onExpandAgentBuilderChat={toggleAgentBuilderChat}
            onAgentBuilderCompleted={onAgentBuilderCompleted}
            onOpenAgentLibrary={onOpenAgentLibrary}
            builderColumnClassName={
              isAgentBuilderOpen ? "agent-builder-column-enter" : undefined
            }
            builderColumnStyle={agentBuilderRailColumnStyle}
            terminalOpen={terminal.activeWorkspaceHasTerminal}
            contextPanelLeftViewportOcclusionPx={chatRowOcclusionPx}
            onRequestCloseRightRail={handleCloseRightRail}
            onToggleTerminal={handleToggleTerminal}
            terminalController={terminal}
            terminalDockPreview={terminalDockPreview}
            terminalRootRef={terminalRootRef}
            getTerminalDockTargetForPointer={getTerminalDockTargetForPointer}
            onTerminalDockPreviewChange={setTerminalDockPreview}
            onTerminalDockToRegion={handleTerminalDockToRegion}
            onOpenTerminalAtPath={handleOpenTerminalAtPath}
            onOpenSession={onSelectSession ? handleNavigateToChild : undefined}
          />
        </div>
        <ConfirmDialog
          open={pendingRemoval?.sessionId === sessionId}
          onOpenChange={(open) => {
            if (!open) setPendingRemoval(null);
          }}
          title={t(
            pendingRemoval?.part
              ? "agent_work.removeStepTitle"
              : "message.removeTitle",
          )}
          description={t(
            pendingRemoval?.part
              ? "agent_work.removeStepDescription"
              : "message.removeDescription",
          )}
          cancelLabel={t("common:actions.cancel")}
          confirmLabel={t("common:actions.remove")}
          destructive
          onConfirm={confirmRemoval}
        />
      </ArtifactPolicyProvider>
    </ConductorTranscriptProvider>
  );
}
