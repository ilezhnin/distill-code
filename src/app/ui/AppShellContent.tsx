import { memo, useCallback, useEffect, type ReactNode } from "react";
import {
  HomeScreen,
  type HomeScreenProps,
} from "@/features/chat/ui/home/HomeScreen";
import { WelcomeView } from "@/features/chat/ui/home/WelcomeView";
import { ChatView } from "@/features/chat/ui/ChatView";
import { BenchmarksView } from "@/features/benchmarks/ui/BenchmarksView";
import type { BenchmarkLocation } from "@/features/benchmarks/lib/benchmarkNavigation";
import { SkillsView } from "@/features/skills/ui/SkillsView";
import { AgentsView } from "@/features/agents/ui/AgentsView";
import type { PluginViewTarget } from "@/features/plugins/contributions/PluginSidebarNav";
import { PluginSidebarView } from "@/features/plugins/ui/PluginSidebarView";
import { ProjectsView } from "@/features/projects/ui/ProjectsView";
import { SearchView } from "@/features/search/ui/SearchView";
import { SessionHistoryView } from "@/features/sessions/ui/SessionHistoryView";
import { SettingsView } from "@/features/settings/ui/SettingsView";
import { DesignSystemView } from "@/features/design-system/ui/DesignSystemView";
import { ViewErrorBoundary } from "./ViewErrorBoundary";
import { isDesignSystemExplorerEnabled } from "@/features/design-system/lib/designSystemEnabled";
import type { DesignSystemSection } from "@/features/design-system/ui/designSystemSections";
import type { ChatSession } from "@/features/chat/stores/chatSessionStore";
import type { GlobalComposerHandoffRect } from "@/shared/ui/GlobalComposerPill";
import type { SkillInfo } from "@/features/skills/api/skills";
import type { ProjectInfo } from "@/features/projects/api/projects";
import type { WorkspaceNameRequest } from "@/features/chat/hooks/useChatSessionController";
import type { ExtensionEntry } from "@/features/extensions/types";
import type { AgentSetupTroubleshootingRequest } from "@/features/providers/lib/agentSetupTroubleshooting";
import type { ForkSessionHandler } from "@/features/sessions/hooks/useForkSession";
import type { CommandOutcome } from "@/features/flockctl/navigation";
import type {
  AppNavigationLocation,
  AppNavigationUpdateOptions,
} from "../types/appNavigation";
import { perfLog } from "@/shared/lib/perfLog";
import { cn } from "@/shared/lib/cn";
import { AppContentPlaceholder } from "./AppContentPlaceholder";
import { scheduleAfterNextPaint } from "../lib/scheduleAfterNextPaint";

// Route staging briefly keeps the outgoing page mounted. Unchanged galleries
// must not rebuild while the shell paints the next page's placeholder.
const MemoizedSkillsView = memo(SkillsView);
const MemoizedAgentsView = memo(AgentsView);
const MemoizedBenchmarksView = memo(BenchmarksView);
const MemoizedWelcomeView = memo(WelcomeView);

interface AppShellContentProps {
  targetLocation: AppNavigationLocation;
  renderedLocation: AppNavigationLocation;
  designSystemInspectorVisible?: boolean;
  onCloseDesignSystem?: () => void;
  onDesignSystemInspectorVisibleChange?: (visible: boolean) => void;
  onDesignSystemSectionChange?: (section: DesignSystemSection) => void;
  isPreparingContent: boolean;
  renderedSession?: ChatSession;
  homeSessionId: string | null;
  ensureHomeSession?: HomeScreenProps["ensureSession"];
  chatComposerHandoffRequest?: number;
  chatComposerHandoffSessionId?: string | null;
  chatComposerHandoffActive?: boolean;
  chatComposerHandoffInProgress?: boolean;
  onChatComposerHandoffTarget?: (rect: GlobalComposerHandoffRect) => void;
  onWorkspaceNameRequest?: (request: WorkspaceNameRequest) => void;
  chatViewportLeftOcclusionPx?: number;
  onNavigateBenchmarks: (
    location: BenchmarkLocation,
    options?: AppNavigationUpdateOptions,
  ) => void;
  onNavigateSkills: (
    skillId: string | null,
    options?: AppNavigationUpdateOptions,
  ) => void;
  onNavigateAgents: (
    personaId: string | null,
    options?: AppNavigationUpdateOptions,
  ) => void;
  onSkillsBreadcrumbLabelChange?: (label: string | null) => void;
  onAgentsBreadcrumbLabelChange?: (label: string | null) => void;
  onCreatePersona: () => void;
  onAgentBuilderCompleted: (agentId: string) => void;
  onStartAgentBuilderSession: (args?: { path?: string; slug?: string }) => void;
  onArchiveChat: (sessionId: string) => Promise<CommandOutcome>;
  onCreateProject: (options?: {
    initialWorkingDir?: string | null;
    onCreated?: (projectId: string) => void;
  }) => void;
  onOpenProjectSettings: (projectId: string) => void;
  onActivateHomeSession: (sessionId: string) => void;
  onRenameChat: (sessionId: string, nextTitle: string) => void;
  onForkChat?: ForkSessionHandler;
  onSelectSession: (sessionId: string) => void;
  onSelectSearchResult: (
    sessionId: string,
    messageId?: string,
    query?: string,
  ) => void;
  onStartChatFromProject: (project: ProjectInfo) => void;
  onNavigatePluginView: (target: PluginViewTarget) => void;
  onCreatePluginChat: () => Promise<string | null>;
  isPluginChatAvailable: (sessionId: string) => boolean;
  onStartChatWithSkill: (skill: SkillInfo, projectId?: string | null) => void;
  onExitSearch: () => void;
  onOpenExtension: (entry: ExtensionEntry) => void;
  onOpenAgent: (agentId: string) => void;
  onOpenSkill: (skill: SkillInfo) => void;
  onStartProviderTroubleshootingChat: (
    request: AgentSetupTroubleshootingRequest,
  ) => void;
}

export function AppShellContent({
  targetLocation,
  renderedLocation,
  isPreparingContent,
  designSystemInspectorVisible,
  onCloseDesignSystem,
  onDesignSystemInspectorVisibleChange,
  onDesignSystemSectionChange,
  renderedSession,
  homeSessionId,
  ensureHomeSession,
  chatComposerHandoffRequest = 0,
  chatComposerHandoffSessionId = null,
  chatComposerHandoffActive = false,
  chatComposerHandoffInProgress = false,
  onChatComposerHandoffTarget,
  onWorkspaceNameRequest,
  chatViewportLeftOcclusionPx = 0,
  onNavigateBenchmarks,
  onNavigateSkills,
  onNavigateAgents,
  onSkillsBreadcrumbLabelChange,
  onAgentsBreadcrumbLabelChange,
  onCreatePersona,
  onAgentBuilderCompleted,
  onStartAgentBuilderSession,
  onArchiveChat,
  onCreateProject,
  onOpenProjectSettings,
  onActivateHomeSession,
  onRenameChat,
  onForkChat,
  onSelectSession,
  onSelectSearchResult,
  onStartChatFromProject,
  onNavigatePluginView,
  onCreatePluginChat,
  isPluginChatAvailable,
  onStartChatWithSkill,
  onExitSearch,
  onOpenExtension,
  onOpenAgent,
  onOpenSkill,
  onStartProviderTroubleshootingChat,
}: AppShellContentProps) {
  useNavigationPerfLogging({
    isPreparingContent,
    renderedLocation,
    targetLocation,
  });

  const onDeleteDraftSession = useCallback(
    (sessionId: string) => onArchiveChat(sessionId).then(() => undefined),
    [onArchiveChat],
  );

  // The widget desktop is gone (features/home with it): home is the
  // invitation to start — the composer is the new chat, the button the new
  // project.
  const homeContent = (
    <MemoizedWelcomeView
      sessionId={homeSessionId}
      ensureSession={ensureHomeSession}
      onActivateSession={onActivateHomeSession}
      onCreatePersona={onCreatePersona}
      onCreateProject={onCreateProject}
      onWorkspaceNameRequest={onWorkspaceNameRequest}
    />
  );

  const routeContent = renderRouteContent({
    chatComposerHandoffActive,
    chatComposerHandoffInProgress,
    chatComposerHandoffRequest,
    chatComposerHandoffSessionId,
    chatViewportLeftOcclusionPx,
    designSystemInspectorVisible,
    homeContent,
    homeSessionId,
    ensureHomeSession,
    location: renderedLocation,
    onCloseDesignSystem,
    onDesignSystemInspectorVisibleChange,
    onDesignSystemSectionChange,
    onActivateHomeSession,
    onAgentsBreadcrumbLabelChange,
    onArchiveChat,
    onDeleteDraftSession,
    onChatComposerHandoffTarget,
    onWorkspaceNameRequest,
    onCreatePersona,
    onAgentBuilderCompleted,
    onCreateProject,
    onExitSearch,
    onNavigateAgents,
    onNavigateBenchmarks,
    onNavigateSkills,
    onOpenAgent,
    onOpenExtension,
    onOpenProjectSettings,
    onOpenSkill,
    onRenameChat,
    onForkChat,
    onSelectSearchResult,
    onSelectSession,
    onSkillsBreadcrumbLabelChange,
    onStartAgentBuilderSession,
    onStartChatFromProject,
    onNavigatePluginView,
    onCreatePluginChat,
    isPluginChatAvailable,
    onStartChatWithSkill,
    onStartProviderTroubleshootingChat,
    renderedSession,
  });

  return (
    <AppStagedContentFrame isPreparing={isPreparingContent}>
      <AppRouteLayer inert={isPreparingContent} hidden={isPreparingContent}>
        {/* One view's render error must not replace the whole window (and lose
            every composer draft with it): keep the failure inside the view. */}
        <ViewErrorBoundary
          view={renderedLocation.view}
          resetKey={appNavigationLocationKey(renderedLocation)}
        >
          {routeContent}
        </ViewErrorBoundary>
      </AppRouteLayer>
      {isPreparingContent ? (
        <div className="absolute inset-0 z-10 min-h-0">
          <AppContentPlaceholder location={targetLocation} />
        </div>
      ) : null}
    </AppStagedContentFrame>
  );
}

interface RenderRouteContentOptions {
  chatComposerHandoffActive: boolean;
  chatComposerHandoffInProgress: boolean;
  chatComposerHandoffRequest: number;
  chatComposerHandoffSessionId: string | null;
  chatViewportLeftOcclusionPx: number;
  designSystemInspectorVisible?: boolean;
  homeContent: ReactNode;
  homeSessionId: string | null;
  ensureHomeSession?: HomeScreenProps["ensureSession"];
  location: AppNavigationLocation;
  onCloseDesignSystem?: () => void;
  onDesignSystemInspectorVisibleChange?: (visible: boolean) => void;
  onDesignSystemSectionChange?: (section: DesignSystemSection) => void;
  onNavigateBenchmarks: (
    location: BenchmarkLocation,
    options?: AppNavigationUpdateOptions,
  ) => void;
  onNavigateSkills: (
    skillId: string | null,
    options?: AppNavigationUpdateOptions,
  ) => void;
  onNavigateAgents: (
    personaId: string | null,
    options?: AppNavigationUpdateOptions,
  ) => void;
  onSkillsBreadcrumbLabelChange?: (label: string | null) => void;
  onAgentsBreadcrumbLabelChange?: (label: string | null) => void;
  onChatComposerHandoffTarget?: (rect: GlobalComposerHandoffRect) => void;
  onWorkspaceNameRequest?: (request: WorkspaceNameRequest) => void;
  onCreatePersona: () => void;
  onAgentBuilderCompleted: (agentId: string) => void;
  onStartAgentBuilderSession: (args?: { path?: string; slug?: string }) => void;
  onArchiveChat: (sessionId: string) => Promise<CommandOutcome>;
  onDeleteDraftSession: (sessionId: string) => Promise<void>;
  onCreateProject: (options?: {
    initialWorkingDir?: string | null;
    onCreated?: (projectId: string) => void;
  }) => void;
  onOpenProjectSettings: (projectId: string) => void;
  onActivateHomeSession: (sessionId: string) => void;
  onRenameChat: (sessionId: string, nextTitle: string) => void;
  onForkChat?: ForkSessionHandler;
  onSelectSession: (sessionId: string) => void;
  onSelectSearchResult: (
    sessionId: string,
    messageId?: string,
    query?: string,
  ) => void;
  onStartChatFromProject: (project: ProjectInfo) => void;
  onNavigatePluginView: (target: PluginViewTarget) => void;
  onCreatePluginChat: () => Promise<string | null>;
  isPluginChatAvailable: (sessionId: string) => boolean;
  onStartChatWithSkill: (skill: SkillInfo, projectId?: string | null) => void;
  onExitSearch: () => void;
  onOpenExtension: (entry: ExtensionEntry) => void;
  onOpenAgent: (agentId: string) => void;
  onOpenSkill: (skill: SkillInfo) => void;
  onStartProviderTroubleshootingChat: (
    request: AgentSetupTroubleshootingRequest,
  ) => void;
  renderedSession?: ChatSession;
}

function renderRouteContent({
  chatComposerHandoffActive,
  chatComposerHandoffInProgress,
  chatComposerHandoffRequest,
  chatComposerHandoffSessionId,
  chatViewportLeftOcclusionPx,
  designSystemInspectorVisible,
  homeContent,
  homeSessionId,
  ensureHomeSession,
  location,
  onActivateHomeSession,
  onAgentsBreadcrumbLabelChange,
  onArchiveChat,
  onDeleteDraftSession,
  onChatComposerHandoffTarget,
  onWorkspaceNameRequest,
  onCloseDesignSystem,
  onCreatePersona,
  onAgentBuilderCompleted,
  onCreateProject,
  onDesignSystemInspectorVisibleChange,
  onDesignSystemSectionChange,
  onExitSearch,
  onNavigateAgents,
  onNavigateBenchmarks,
  onNavigateSkills,
  onOpenAgent,
  onOpenExtension,
  onOpenProjectSettings,
  onOpenSkill,
  onRenameChat,
  onForkChat,
  onSelectSearchResult,
  onSelectSession,
  onSkillsBreadcrumbLabelChange,
  onStartAgentBuilderSession,
  onStartChatFromProject,
  onNavigatePluginView,
  onCreatePluginChat,
  isPluginChatAvailable,
  onStartChatWithSkill,
  onStartProviderTroubleshootingChat,
  renderedSession,
}: RenderRouteContentOptions) {
  switch (location.view) {
    case "design-system":
      return isDesignSystemExplorerEnabled() ? (
        <DesignSystemView
          activeSection={location.designSystemSection}
          inspectorVisible={designSystemInspectorVisible}
          onClose={onCloseDesignSystem}
          onInspectorVisibleChange={onDesignSystemInspectorVisibleChange}
          onSectionChange={onDesignSystemSectionChange}
        />
      ) : null;
    case "settings":
      return (
        <SettingsView
          activeSection={location.settingsSection}
          onNavigateBenchmarks={onNavigateBenchmarks}
          onStartTroubleshootingChat={onStartProviderTroubleshootingChat}
        />
      );
    case "benchmarks":
      return (
        <MemoizedBenchmarksView
          location={location}
          onNavigate={onNavigateBenchmarks}
          onSelectSession={onSelectSession}
        />
      );
    case "skills":
      return (
        <MemoizedSkillsView
          activeSkillId={location.skillId}
          onActiveSkillIdChange={onNavigateSkills}
          onBreadcrumbLabelChange={onSkillsBreadcrumbLabelChange}
          onStartChatWithSkill={onStartChatWithSkill}
        />
      );
    case "agents":
      return (
        <MemoizedAgentsView
          activePersonaId={location.personaId}
          onActivePersonaIdChange={onNavigateAgents}
          onBreadcrumbLabelChange={onAgentsBreadcrumbLabelChange}
          onStartAgentBuilderSession={onStartAgentBuilderSession}
          onStartChatWithAgent={onOpenAgent}
          onDeleteDraftSession={onDeleteDraftSession}
        />
      );
    case "plugin-view":
      return (
        <PluginSidebarView
          pluginId={location.pluginId}
          viewId={location.viewId}
          itemId={location.itemId}
          onNavigate={onNavigatePluginView}
          onCreateChat={onCreatePluginChat}
          onOpenChat={onSelectSession}
          isChatAvailable={isPluginChatAvailable}
        />
      );
    case "projects":
      return <ProjectsView onStartChat={onStartChatFromProject} />;
    case "search":
      return (
        <SearchView
          onExit={onExitSearch}
          onSelectSearchResult={onSelectSearchResult}
          onOpenExtension={onOpenExtension}
          onOpenAgent={onOpenAgent}
          onOpenSkill={onOpenSkill}
        />
      );
    case "session-history":
      return (
        <SessionHistoryView
          onSelectSession={onSelectSession}
          onSelectSearchResult={onSelectSearchResult}
          onRenameChat={onRenameChat}
          onArchiveChat={onArchiveChat}
        />
      );
    case "chat":
      return renderedSession ? (
        <ChatView
          key={renderedSession.clientSessionId ?? renderedSession.id}
          sessionId={renderedSession.id}
          activeSession={renderedSession}
          onCreatePersona={onCreatePersona}
          onCreateProject={onCreateProject}
          onOpenProjectSettings={onOpenProjectSettings}
          onForkChat={onForkChat}
          leftViewportOcclusionPx={chatViewportLeftOcclusionPx}
          composerHandoffRequest={chatComposerHandoffRequest}
          composerHandoffSessionId={chatComposerHandoffSessionId}
          composerHandoffActive={chatComposerHandoffActive}
          composerHandoffInProgress={chatComposerHandoffInProgress}
          onComposerHandoffTarget={onChatComposerHandoffTarget}
          onWorkspaceNameRequest={onWorkspaceNameRequest}
          onAgentBuilderCompleted={onAgentBuilderCompleted}
          onOpenAgentLibrary={() => onNavigateAgents(null)}
          onSelectSession={onSelectSession}
        />
      ) : (
        <HomeScreen
          sessionId={homeSessionId}
          ensureSession={ensureHomeSession}
          onActivateSession={onActivateHomeSession}
          onCreatePersona={onCreatePersona}
          onCreateProject={onCreateProject}
          onWorkspaceNameRequest={onWorkspaceNameRequest}
        />
      );
    case "home":
      return homeContent;
  }
}

function AppStagedContentFrame({
  children,
  isPreparing,
}: {
  children: ReactNode;
  isPreparing: boolean;
}) {
  // The chat's seasonal rim rises into the clip margin.
  return (
    <div
      className="relative flow-root h-full min-h-0 w-full overflow-clip [overflow-clip-margin:6px]"
      data-app-content-preparing={isPreparing || undefined}
    >
      {children}
    </div>
  );
}

function AppRouteLayer({
  children,
  hidden,
  inert,
}: {
  children: ReactNode;
  hidden: boolean;
  inert: boolean;
}) {
  return (
    <div
      className={cn(
        "h-full min-h-0 w-full",
        inert && "pointer-events-none",
        hidden && "absolute inset-0 opacity-0",
      )}
      aria-hidden={hidden || undefined}
      inert={inert || undefined}
    >
      {children}
    </div>
  );
}

function appNavigationLocationKey(location: AppNavigationLocation): string {
  return JSON.stringify(location);
}

function useNavigationPerfLogging({
  isPreparingContent,
  renderedLocation,
  targetLocation,
}: {
  isPreparingContent: boolean;
  renderedLocation: AppNavigationLocation;
  targetLocation: AppNavigationLocation;
}) {
  const targetKey = appNavigationLocationKey(targetLocation);
  const renderedKey = appNavigationLocationKey(renderedLocation);

  useEffect(() => {
    if (!isPreparingContent) {
      perfLog(`[perf:nav] real content commit location=${renderedKey}`);
      return;
    }

    perfLog(
      `[perf:nav] placeholder commit target=${targetKey} rendered=${renderedKey}`,
    );
    return scheduleAfterNextPaint(() => {
      perfLog(`[perf:nav] first frame target=${targetKey}`);
    });
  }, [isPreparingContent, renderedKey, targetKey]);
}
