import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  clearAppNavigationController,
  registerAppNavigationController,
} from "@/features/flockctl/bridge/appNavigationController";
import {
  dispatchCommand,
  TOOL_GROUPS,
  mutationPolicy,
} from "@/features/flockctl/commands/registry";
import {
  CommandError,
  type AppCommand,
} from "@/features/flockctl/commands/types";
import { useAgentStore } from "@/features/agents/stores/agentStore";
import { DEFAULT_CHAT_TITLE } from "@/features/chat/lib/sessionTitle";
import { resetSessionTargetCoordinatorsForTests } from "@/features/chat/lib/sessionTargetCoordinator";
import {
  applyPendingSessionWorkspaceActivation,
  getPendingSessionWorkspaceActivation,
  queueSessionWorkspaceActivation,
} from "@/features/chat/lib/sessionWorkspaceActivation";
import {
  useChatSessionStore,
  type ChatSession,
} from "@/features/chat/stores/chatSessionStore";
import { useChatStore } from "@/features/chat/stores/chatStore";
import type { ModelOption } from "@/features/chat/types";
import { useConductorGraphStore } from "@/features/conductor/conductorGraphStore";
import type { ProjectInfo } from "@/features/projects/api/projects";
import { DEFAULT_PROJECT_COLOR } from "@/features/projects/lib/projectDefaults";
import { DEFAULT_PROJECT_ICON } from "@/features/projects/lib/projectIcons";
import { useProjectStore } from "@/features/projects/stores/projectStore";
import { useProviderModelCacheStore } from "@/features/providers/stores/providerModelCacheStore";
import { setMultiWorkspaceEnabled } from "@/features/workspaces/multiWorkspacePreference";
import type { AcpSessionInfo, AcpSessionsPage } from "@/shared/api/acp";
import { parseHarnessAgent } from "@/shared/api/harnessAgents";
import { createUserMessage } from "@/shared/types/messages";
import {
  clearAccountQuotaWait,
  useAccountQuotaWaitStore,
} from "@/features/chat/lib/accountQuotaWait";
import type { ApplicationExecutorRequest } from "@/features/benchmarks/lib/executorSelection";

const mocks = vi.hoisted(() => ({
  acpCreateSession: vi.fn(),
  acpDuplicateSession: vi.fn(),
  acpGetSessionInfo: vi.fn(),
  acpListSessionsPage: vi.fn(),
  acpPrepareSession: vi.fn(),
  acpSendMessage: vi.fn(),
  executorGet: vi.fn(),
  executorSelect: vi.fn(),
  loadSessionMessages: vi.fn(),
  acpSteerMessage: vi.fn(),
  discoverAcpProviders: vi.fn(),
  getNewChatAccountSelection: vi.fn(),
  runDoctor: vi.fn(),
  readinessFromReport: vi.fn(),
  lastSessionMessages: vi.fn(),
  updateSessionTitle: vi.fn(),
  moveSessionToProject: vi.fn(),
  listProjects: vi.fn(),
  createProject: vi.fn(),
  archiveProject: vi.fn(),
  updateProject: vi.fn(),
  resolveSessionCwd: vi.fn(),
  planProjectChatWorkspaces: vi.fn(),
  planProjectChatWorkspacesAsIs: vi.fn(),
  projectRequiresStartupWorkspaceName: vi.fn(),
  rollbackProjectChatWorkspacePlan: vi.fn(),
  resolvePath: vi.fn(),
  checkDirectoriesExist: vi.fn(),
  canonicalizeAuthorizedWorkspaceDirectory: vi.fn(),
  getGitState: vi.fn(),
  getHomeDir: vi.fn(),
  updateWorkingDir: vi.fn(),
  createPersona: vi.fn(),
  listPersonas: vi.fn(),
  createSkill: vi.fn(),
  listSkills: vi.fn(),
  terminalChatSessionIds: new Set<string>(),
}));

vi.mock("@/features/benchmarks/lib/executorSelection", () => ({
  executorSelection: {
    get: (...args: unknown[]) => mocks.executorGet(...args),
    select: (...args: unknown[]) => mocks.executorSelect(...args),
  },
}));

vi.mock("@/features/terminal/lib/terminalSessionManager", () => ({
  getChatSessionIdsWithTerminals: () => mocks.terminalChatSessionIds,
}));

vi.mock("@/shared/api/acp", () => ({
  acpPrepareSessionAccount: vi.fn(async () => undefined),
  acpCreateSession: (...args: unknown[]) => mocks.acpCreateSession(...args),
  acpDuplicateSession: (...args: unknown[]) =>
    mocks.acpDuplicateSession(...args),
  acpGetSessionInfo: (...args: unknown[]) => mocks.acpGetSessionInfo(...args),
  acpListSessionsPage: (...args: unknown[]) =>
    mocks.acpListSessionsPage(...args),
  acpPrepareSession: (...args: unknown[]) => mocks.acpPrepareSession(...args),
  acpSendMessage: (...args: unknown[]) => {
    const result = mocks.acpSendMessage(...args);
    const options = args[2] as
      | {
          onPromptDispatching?: () => void;
          onPromptDispatched?: () => void;
        }
      | undefined;
    options?.onPromptDispatching?.();
    options?.onPromptDispatched?.();
    return result;
  },
  acpSteerMessage: (...args: unknown[]) => mocks.acpSteerMessage(...args),
  discoverAcpProviders: (...args: unknown[]) =>
    mocks.discoverAcpProviders(...args),
}));

vi.mock("@/features/chat/lib/sessionActivation", () => ({
  loadSessionMessages: (...args: unknown[]) =>
    mocks.loadSessionMessages(...args),
}));

vi.mock("@/shared/api/acpApi", () => ({
  archiveSession: vi.fn(),
  unarchiveSession: vi.fn(),
  renameSession: vi.fn().mockResolvedValue(undefined),
  updateSessionProject: vi.fn().mockResolvedValue(undefined),
  updateWorkingDir: (
    sessionId: string,
    path: string,
    beforeUpdate?: () => void,
  ) => {
    beforeUpdate?.();
    return mocks.updateWorkingDir(sessionId, path);
  },
}));

vi.mock("@/shared/api/git", () => ({
  getGitState: (...args: unknown[]) => mocks.getGitState(...args),
}));

vi.mock("@/shared/api/system", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/shared/api/system")>();
  return {
    ...actual,
    getHomeDir: (...args: unknown[]) => mocks.getHomeDir(...args),
  };
});

vi.mock("@/shared/api/pathResolver", () => ({
  resolvePath: (...args: unknown[]) => mocks.resolvePath(...args),
  checkDirectoriesExist: (...args: unknown[]) =>
    mocks.checkDirectoriesExist(...args),
  canonicalizeAuthorizedWorkspaceDirectory: (...args: unknown[]) =>
    mocks.canonicalizeAuthorizedWorkspaceDirectory(...args),
}));

vi.mock("@/shared/api/sessionSearch", () => ({
  lastSessionMessages: (...args: unknown[]) =>
    mocks.lastSessionMessages(...args),
}));

vi.mock("@/shared/api/doctor", () => ({
  runDoctor: (...args: unknown[]) => mocks.runDoctor(...args),
}));

vi.mock(
  "@/features/providers/api/providerAccounts",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    getNewChatAccountSelection: (...args: unknown[]) =>
      mocks.getNewChatAccountSelection(...args),
  }),
);

vi.mock("@/features/providers/hooks/useAgentProviderStatus", () => ({
  readinessFromReport: (...args: unknown[]) =>
    mocks.readinessFromReport(...args),
}));

vi.mock("@/features/chat/stores/chatSessionOperations", () => ({
  updateSessionTitle: (...args: unknown[]) => mocks.updateSessionTitle(...args),
  moveSessionToProject: (...args: unknown[]) =>
    mocks.moveSessionToProject(...args),
}));

vi.mock("@/features/projects/api/projects", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/features/projects/api/projects")>();
  return {
    normalizeProjectWorkspaces: actual.normalizeProjectWorkspaces,
    projectWorkspaceFromDirectory: actual.projectWorkspaceFromDirectory,
    listProjects: (...args: unknown[]) => mocks.listProjects(...args),
    createProject: (...args: unknown[]) => mocks.createProject(...args),
    archiveProject: (...args: unknown[]) => mocks.archiveProject(...args),
    updateProject: (...args: unknown[]) => mocks.updateProject(...args),
    deleteProject: vi.fn(),
    reorderProjects: vi.fn(),
  };
});

vi.mock("@/features/projects/lib/sessionCwdSelection", () => ({
  resolveSessionCwd: (...args: unknown[]) => mocks.resolveSessionCwd(...args),
}));

vi.mock("@/features/projects/lib/projectChatWorkspaces", () => ({
  planProjectChatWorkspaces: (...args: unknown[]) =>
    mocks.planProjectChatWorkspaces(...args),
  planProjectChatWorkspacesAsIs: (...args: unknown[]) =>
    mocks.planProjectChatWorkspacesAsIs(...args),
  projectRequiresStartupWorkspaceName: (...args: unknown[]) =>
    mocks.projectRequiresStartupWorkspaceName(...args),
  rollbackProjectChatWorkspacePlan: (...args: unknown[]) =>
    mocks.rollbackProjectChatWorkspacePlan(...args),
}));

vi.mock("@/shared/api/agents", () => ({
  createPersona: (...args: unknown[]) => mocks.createPersona(...args),
  listPersonas: (...args: unknown[]) => mocks.listPersonas(...args),
}));

vi.mock("@/features/skills/api/skills", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/features/skills/api/skills")>();
  return {
    // Real predicate: the skills feature owns the id encoding.
    isProjectSkillId: actual.isProjectSkillId,
    createSkill: (...args: unknown[]) => mocks.createSkill(...args),
    listSkills: (...args: unknown[]) => mocks.listSkills(...args),
  };
});

const ctx = { principal: { kind: "operator" as const } };
const terminal = {
  ...ctx,
  viaBroker: true,
  requestId: "synthetic",
  recheck: async () => {},
};
const agent = (sessionId: string) => ({
  ...terminal,
  principal: { kind: "agent" as const, sessionId },
});

const controller = {
  openSession: vi.fn(),
  archiveSession: vi.fn(),
  getAppContext: vi.fn(),
};

function makeSession(overrides: Partial<ChatSession> = {}): ChatSession {
  return {
    id: "session-1",
    title: "Test Session",
    createdAt: "2026-04-01T00:00:00.000Z",
    updatedAt: "2026-04-01T00:00:00.000Z",
    messageCount: 2,
    ...overrides,
  };
}

function makeAcpSession(
  overrides: Partial<AcpSessionInfo> = {},
): AcpSessionInfo {
  return {
    sessionId: "session-1",
    title: "Test Session",
    createdAt: "2026-04-01T00:00:00.000Z",
    updatedAt: "2026-04-01T00:00:00.000Z",
    lastMessageAt: null,
    archivedAt: null,
    userSetName: false,
    messageCount: 2,
    subtitle: null,
    workingDir: null,
    projectId: null,
    providerId: null,
    modelId: null,
    personaId: null,
    ...overrides,
  };
}

function mockSessionPages(...pages: AcpSessionsPage[]): void {
  mocks.acpListSessionsPage.mockReset();
  for (const page of pages) {
    mocks.acpListSessionsPage.mockResolvedValueOnce(page);
  }
  mocks.acpListSessionsPage.mockResolvedValue({
    sessions: [],
    nextCursor: null,
  });
}

function mockSessionFound(overrides: Partial<AcpSessionInfo> = {}): void {
  const session = makeAcpSession({ sessionId: "session-1", ...overrides });
  mocks.acpGetSessionInfo.mockResolvedValue(session);
  mockSessionPages({ sessions: [session], nextCursor: null });
}

function seedSessions(...sessions: ChatSession[]): void {
  useChatSessionStore.setState({ sessions, hasHydratedSessions: true });
}

function makeProject(overrides: Partial<ProjectInfo> = {}): ProjectInfo {
  return {
    id: "project-1",
    path: "/sources/project-1",
    name: "Project One",
    description: "A test project",
    prompt: "",
    icon: DEFAULT_PROJECT_ICON,
    color: DEFAULT_PROJECT_COLOR,
    projectWorkspaces: [],
    workingDirs: ["/projects/one"],
    useWorktrees: false,
    order: 0,
    archivedAt: null,
    ...overrides,
  };
}

/** Seed a fresh (non-stale) model cache entry so list/validate paths never
 *  reach the network; merges with the entries seeded in beforeEach. */
function seedModelCache(cacheKey: string, modelIds: string[]): void {
  useProviderModelCacheStore.setState((state) => {
    const providers = new Map(state.providers);
    providers.set(cacheKey, {
      providerId: cacheKey,
      models: modelIds.map((id) => ({ id, name: id })),
      fetchedAt: Date.now(),
    });
    return { providers };
  });
}

/** Seed inventory rows that carry what each model offers, the shape the
 *  host inventory maps to. */
function seedModelRows(cacheKey: string, rows: ModelOption[]): void {
  useProviderModelCacheStore.setState((state) => {
    const providers = new Map(state.providers);
    providers.set(cacheKey, {
      providerId: cacheKey,
      models: rows,
      fetchedAt: Date.now(),
    });
    return { providers };
  });
}

const CODEX_ROWS: ModelOption[] = [
  {
    id: "gpt-5.6-sol",
    name: "GPT-5.6-Sol",
    group: "main",
    efforts: [
      { id: "low", name: "Low" },
      { id: "high", name: "High" },
      { id: "xhigh", name: "Extra High" },
    ],
    defaultEffort: "high",
    supportsFast: true,
    capabilitySource: "probed",
  },
  {
    id: "gpt-5.3-codex-spark",
    name: "GPT-5.3-Codex-Spark",
    group: "main",
    efforts: [],
    supportsFast: false,
    capabilitySource: "probed",
  },
];

async function expectCommandError(
  promise: Promise<unknown>,
  code: string,
): Promise<CommandError> {
  const error = await promise.then(
    () => {
      throw new Error(`expected rejection with code "${code}"`);
    },
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(CommandError);
  expect((error as CommandError).code).toBe(code);
  return error as CommandError;
}

beforeEach(() => {
  useConductorGraphStore.setState({ nodesById: {}, reportsByRunId: {} });
  resetSessionTargetCoordinatorsForTests();
  mocks.terminalChatSessionIds.clear();
  localStorage.removeItem("flock:chat-workspace-metadata");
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
  });
  useChatStore.setState({
    messagesBySession: {},
    sessionStateById: {},
    queuedMessageBySession: {},
    draftsBySession: {},
    skillDraftsBySession: {},
    activeSessionId: null,
    isViewingActiveSession: false,
    isConnected: false,
    loadingSessionIds: new Set(),
    scrollTargetMessageBySession: {},
  });
  useProjectStore.setState({
    projects: [],
    loading: false,
    hasFetchedProjects: false,
  });
  useAgentStore.setState({ personas: [], agents: [], activeAgentId: null });
  useProviderModelCacheStore.setState({
    providers: new Map(),
    refreshingProviderIds: new Set(),
  });

  window.localStorage.clear();
  setMultiWorkspaceEnabled(true);
  vi.clearAllMocks();
  mocks.acpGetSessionInfo.mockReset();
  mocks.acpListSessionsPage.mockReset();
  mocks.resolveSessionCwd.mockResolvedValue("/resolved/cwd");
  mocks.projectRequiresStartupWorkspaceName.mockReturnValue(false);
  mocks.planProjectChatWorkspaces.mockResolvedValue(null);
  mocks.planProjectChatWorkspacesAsIs.mockReturnValue(null);
  mocks.rollbackProjectChatWorkspacePlan.mockResolvedValue(undefined);
  mocks.acpCreateSession.mockResolvedValue({ sessionId: "session-new" });
  mocks.acpGetSessionInfo.mockRejectedValue(
    Object.assign(new Error("Resource not found"), { code: -32002 }),
  );
  mocks.acpPrepareSession.mockResolvedValue(undefined);
  mocks.executorGet.mockResolvedValue(null);
  mocks.executorSelect.mockImplementation(
    async (request: ApplicationExecutorRequest) => ({
      source: request.hardCandidateId ? "pin" : "none",
      chosen: request.candidates[0]?.configuration ?? null,
    }),
  );
  mocks.acpSendMessage.mockResolvedValue(undefined);
  mocks.loadSessionMessages.mockResolvedValue(true);
  mocks.acpSteerMessage.mockResolvedValue({
    runId: "run-steered",
    messageId: "steer-message",
  });
  mocks.discoverAcpProviders.mockResolvedValue([
    { id: "claude-acp", label: "Claude Code" },
    { id: "codex-acp", label: "Codex" },
  ]);
  mocks.runDoctor.mockResolvedValue({ checks: [] });
  // No allowance read unless a test gives one: "unknown" never blocks.
  mocks.getNewChatAccountSelection.mockResolvedValue(null);
  mocks.readinessFromReport.mockReturnValue(
    new Map([
      ["claude-acp", "ready"],
      ["codex-acp", "ready"],
    ]),
  );
  mocks.lastSessionMessages.mockResolvedValue([]);
  mocks.acpListSessionsPage.mockResolvedValue({
    sessions: [],
    nextCursor: null,
  });
  mocks.listProjects.mockResolvedValue([]);
  mocks.listPersonas.mockResolvedValue([]);
  mocks.listSkills.mockResolvedValue([]);
  mocks.updateSessionTitle.mockResolvedValue(undefined);
  mocks.moveSessionToProject.mockResolvedValue(undefined);
  mocks.updateProject.mockImplementation(
    async (project: ProjectInfo, updates: Partial<ProjectInfo>) => ({
      ...project,
      ...updates,
    }),
  );
  mocks.resolvePath.mockImplementation(
    async ({ parts }: { parts: string[] }) => ({ path: parts[0] }),
  );
  mocks.checkDirectoriesExist.mockResolvedValue([]);
  mocks.getHomeDir.mockReset().mockResolvedValue("/Users/me");
  mocks.getGitState.mockResolvedValue({
    isGitRepo: true,
    currentBranch: "main",
    dirtyFileCount: 0,
    incomingCommitCount: 0,
    worktrees: [],
    isWorktree: false,
    mainWorktreePath: null,
    localBranches: ["main"],
  });
  mocks.updateWorkingDir.mockImplementation(
    async (
      _sessionId: string,
      _workingDir: string,
      beforeUpdate?: () => void,
    ) => {
      beforeUpdate?.();
    },
  );

  controller.openSession.mockResolvedValue({ ok: true });
  controller.archiveSession.mockResolvedValue({ ok: true });
  controller.getAppContext.mockReturnValue({
    view: "home",
    activeSessionId: null,
    activeProjectId: null,
  });
  registerAppNavigationController(controller);
});

afterEach(() => {
  clearAppNavigationController();
});

describe("dispatchCommand", () => {
  it("rejects prototype-chain keys at both group and action level", async () => {
    // TOOL_GROUPS and the action maps are plain objects: these names resolve
    // to inherited members and must not bypass the unknown checks.
    for (const name of ["constructor", "__proto__", "toString"]) {
      await expectCommandError(
        dispatchCommand(name, { action: "list" }, ctx),
        "unknown_command",
      );
    }
    for (const action of ["constructor", "__proto__", "toString"]) {
      await expectCommandError(
        dispatchCommand("sessions", { action }, ctx),
        "unknown_action",
      );
    }
  });

  it("prefers the broker-resolved deadline from ctx over the static timeout", async () => {
    // A request timeout_ms override changes the broker deadline; dispatch
    // must honor the forwarded value instead of recomputing its own.
    const now = Date.now();
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(now);

    await expectCommandError(
      dispatchCommand(
        "sessions",
        { action: "create", prompt: "hi" },
        { ...ctx, deadlineMs: now + 1_000 },
      ),
      "timed_out",
    );
    expect(mocks.acpCreateSession).not.toHaveBeenCalled();
    nowSpy.mockRestore();
  });
});

describe("action schemas", () => {
  it("audit_f1_regression checks strict schemas and refuses missing or revoked authority on every mutation", async () => {
    const validArgs: Record<string, Record<string, unknown>> = {
      "sessions.create": { prompt: "hi" },
      "sessions.send": { session_id: "s1", prompt: "hi" },
      "sessions.open": { session_id: "s1" },
      "sessions.list": {},
      "sessions.get": { session_id: "s1" },
      "sessions.rename": { session_id: "s1", title: "Title" },
      "sessions.move": { session_id: "s1", project_id: "p1" },
      "sessions.clear_project": { session_id: "s1" },
      "folders.attach": { session_id: "s1", path: "/tmp/wt" },
      "folders.detach": { session_id: "s1", path: "/tmp/wt" },
      "folders.replace": {
        session_id: "s1",
        old_path: "/tmp/old",
        new_path: "/tmp/new",
      },
      "folders.set_cwd": { session_id: "s1", path: "/tmp/wt" },
      "folders.list": { session_id: "s1" },
      "sessions.fork": { session_id: "s1" },
      "sessions.archive": { session_id: "s1" },
      "sessions.stop": { session_id: "s1" },
      "sessions.configure": { session_id: "s1", computer_use: "on" },
      "cron.create": { schedule: "30m", command: "echo ok" },
      "cron.list": {},
      "cron.get": { job_id: "job-1" },
      "cron.pause": { job_id: "job-1" },
      "cron.resume": { job_id: "job-1" },
      "cron.stop": { job_id: "job-1" },
      "cron.run": { job_id: "job-1" },
      "cron.runs": { job_id: "job-1" },
      "loops.create": { prompt: "Check build" },
      "loops.list": { session_id: "s1" },
      "loops.pause": { session_id: "s1" },
      "loops.resume": { session_id: "s1" },
      "loops.stop": { session_id: "s1", number: 1 },
      "goals.set": { objective: "Fix tests" },
      "goals.status": { session_id: "s1" },
      "goals.pause": { session_id: "s1" },
      "goals.resume": { session_id: "s1" },
      "goals.clear": { session_id: "s1" },
      "projects.create": { name: "Project" },
      "projects.list": {},
      "projects.get": { project_id: "p1" },
      "projects.set_startup_mode": { project_id: "p1", mode: "worktree" },
      "projects.archive": { project_id: "p1" },
      "agents.create": { name: "Agent", system_prompt: "Be helpful" },
      "agents.list": {},
      "skills.create": { name: "Skill", description: "Does X", content: "#" },
      "skills.list": {},
      "skills.get": { skill_id: "global:/skills/x" },
      "plugins.list": {},
      "plugins.get": { plugin_id: "sample-plugin" },
      "info.list_harnesses": {},
      "info.list_models": {},
      "info.get_context": {},
      "waves.list": {},
      "waves.get": { wave_id: "wave-1" },
      "waves.cancel": { wave_id: "wave-1" },
      "waves.steer": { wave_id: "wave-1", prompt: "pause" },
      "waves.amend": { wave_id: "wave-1", step: 2, text: "also check" },
      "waves.skip": { wave_id: "wave-1", step: 2 },
      "waves.restart": { wave_id: "wave-1", step: 2, text: "use the new file" },
      "waves.validate": { plan: '{"steps":[]}' },
      "waves.roadmap": { conductor_session_id: "s1" },
      "jobs.list": {},
      "jobs.report": {
        session_id: "s1",
        job_id: "4242-1762600000",
        state_key: "build",
        label: "nightly build",
        state: "running",
        monitor_pid: 4242,
        started_at: 1_762_600_000,
      },
    };

    for (const [groupName, group] of Object.entries(TOOL_GROUPS)) {
      for (const [actionName, command] of Object.entries(group.actions)) {
        const key = `${groupName}.${actionName}`;
        const args = validArgs[key];
        // A missing fixture fails loudly instead of skipping coverage.
        expect(args, `missing valid-args fixture for ${key}`).toBeDefined();
        if (command.effect !== "read") {
          expect(mutationPolicy[key], key).toBeDefined();
          for (const claims of [
            { viaBroker: true },
            { viaBroker: true, actor: "other", fromAgent: false },
            { viaBroker: true, fromAgent: true },
          ]) {
            await expect(
              dispatchCommand(
                groupName,
                { action: actionName, ...args },
                claims,
              ),
              key,
            ).rejects.toMatchObject({ code: "unauthorized" });
          }
          const expired = new Error("Revoked request");
          await expect(
            dispatchCommand(
              groupName,
              { action: actionName, ...args },
              {
                ...agent("worker"),
                recheck: async () => {
                  throw expired;
                },
              },
            ),
            key,
          ).rejects.toBe(expired);
          if (
            ["operator", "descendant", "subtree"].includes(
              mutationPolicy[key],
            ) ||
            key === "jobs.report" ||
            key === "sessions.fork"
          ) {
            await expect(
              dispatchCommand(
                groupName,
                { action: actionName, ...args },
                agent("worker"),
              ),
              key,
            ).rejects.toMatchObject({ code: "session_not_allowed" });
          }
        }
        const schema = (command as AppCommand<unknown, unknown>).schema;
        expect(schema.safeParse(args).success, `${key} valid args`).toBe(true);
        expect(
          schema.safeParse({ ...args, unexpected: true }).success,
          `${key} unknown key`,
        ).toBe(false);
      }
    }
  });
});

describe("command safety metadata", () => {
  it("keeps mutations visible and marks no command destructive", () => {
    // v1 has no auth: the broker accepts any same-user process, so no
    // command may carry a destructive escape hatch (session archive lost
    // its --discard-changes effect for exactly that reason).
    for (const [groupName, group] of Object.entries(TOOL_GROUPS)) {
      for (const [actionName, command] of Object.entries(group.actions)) {
        const key = `${groupName}.${actionName}`;
        const metadata = command as AppCommand<unknown, unknown>;

        expect(metadata.destructive, `${key} destructive`).toBe(false);
        expect(
          ["read", "create", "update", "archive"],
          `${key} effect`,
        ).toContain(metadata.effect);
        expect(
          ["none", "immediate", "discoverable"],
          `${key} visibility`,
        ).toContain(metadata.visibility);
        if (metadata.effect !== "read") {
          expect(metadata.visibility, `${key} mutation visibility`).not.toBe(
            "none",
          );
        }
      }
    }
  });
});

describe("sessions.create", () => {
  // A chat command is the operator's, typed into that chat. One that
  // arrives as the first message of a session an agent created is text for
  // the new session's agent: read as a command, one call gave any agent a
  // chat that drove itself for two hundred turns.
  it.each([
    "/loop 1m Inspect",
    "/goal Review fixtures --max-turns 200",
  ])("delivers the first message %j as text and starts no automation", async (prompt) => {
    const { renderHook, waitFor } = await import("@testing-library/react");
    const { useFlockctlQueuedMessageDrain } = await import(
      "@/features/flockctl/bridge/useFlockctlQueuedMessageDrain"
    );
    const { getChatLoops, useChatLoopStore } = await import(
      "@/features/chat-automation/loopStore"
    );
    const { getChatGoal, useChatGoalStore } = await import(
      "@/features/chat-automation/goalStore"
    );
    const { startChatAutomation } = await import(
      "@/features/chat-automation/goalRuntime"
    );
    seedSessions(makeSession({ id: "calling-chat" }));
    mocks.acpGetSessionInfo.mockResolvedValue(
      makeAcpSession({ sessionId: "calling-chat" }),
    );
    const id = "session-new";
    seedModelCache("claude-acp", ["model-9"]);
    await dispatchCommand(
      "sessions",
      {
        action: "create",
        prompt,
        harness_id: "claude-acp",
        model_id: "model-9",
        // A chat that may start sessions, proving itself as it must.
      },
      // Its agent's shell, through the CLI and the broker.
      agent("calling-chat"),
    );
    useChatSessionStore.setState({ hasHydratedSessions: true });
    useChatStore.setState({ hasHydratedMessageQueues: true });
    const drain = renderHook(() => useFlockctlQueuedMessageDrain());
    const stop = startChatAutomation();
    try {
      await waitFor(() =>
        expect(mocks.acpSendMessage).toHaveBeenCalledTimes(1),
      );
      expect(mocks.acpSendMessage.mock.calls[0].slice(0, 2)).toEqual([
        id,
        prompt,
      ]);
      expect(getChatLoops(id)).toEqual([]);
      expect(getChatGoal(id)).toBeUndefined();
      // A command answers with a notice in the chat; a message does not.
      expect(
        (useChatStore.getState().messagesBySession[id] ?? []).flatMap(
          (message) =>
            message.content.filter(
              (block) => block.type === "systemNotification",
            ),
        ),
      ).toEqual([]);
      // Nothing was left behind to send a turn of its own later.
      await waitFor(() =>
        expect(
          useChatStore.getState().queuedMessageBySession[id] ?? [],
        ).toEqual([]),
      );
      expect(mocks.acpSendMessage).toHaveBeenCalledTimes(1);
    } finally {
      stop();
      drain.unmount();
      // Should the message ever be read as a command again, what it started
      // must not reach the tests that follow.
      useChatLoopStore.getState().clear(id);
      useChatGoalStore.getState().clear(id);
    }
  });

  it("delivers a due tick of the operator's loop to a session flockctl created, through ordinary ACP preparation", async () => {
    vi.useFakeTimers();
    const { renderHook } = await import("@testing-library/react");
    const { useFlockctlQueuedMessageDrain } = await import(
      "@/features/flockctl/bridge/useFlockctlQueuedMessageDrain"
    );
    const { useChatLoopStore, getChatLoops } = await import(
      "@/features/chat-automation/loopStore"
    );
    const { startChatAutomation } = await import(
      "@/features/chat-automation/goalRuntime"
    );
    const { dispatchPrompt } = await import("@/features/chat/lib/sendCore");
    const id = "session-new";
    seedModelCache("claude-acp", ["model-9"]);
    await dispatchCommand(
      "sessions",
      {
        action: "create",
        prompt: "Inspect the build",
        harness_id: "claude-acp",
        model_id: "model-9",
      },
      ctx,
    );
    useChatSessionStore.setState({ hasHydratedSessions: true });
    useChatStore.setState({ hasHydratedMessageQueues: true });
    const drain = renderHook(() => useFlockctlQueuedMessageDrain());
    let stop: (() => void) | undefined;
    try {
      // The first message is the new session's own turn.
      await vi.waitFor(() =>
        expect(mocks.acpSendMessage).toHaveBeenCalledTimes(1),
      );
      // The operator starts the loop where one is started: in the composer.
      await dispatchPrompt(id, "/loop 1m Inspect", {
        commandOrigin: "composer",
      });
      expect(getChatLoops(id)).toHaveLength(1);
      expect(mocks.acpSendMessage).toHaveBeenCalledTimes(1);
      stop = startChatAutomation();
      await vi.waitFor(() => expect(getChatLoops(id)[0].runs).toBe(1));
      mocks.loadSessionMessages.mockClear();
      await vi.advanceTimersByTimeAsync(60_000);
      await vi.waitFor(() =>
        expect(mocks.acpSendMessage).toHaveBeenCalledTimes(3),
      );
      expect(mocks.loadSessionMessages).toHaveBeenCalledWith(id);
      expect(mocks.acpCreateSession).toHaveBeenCalledTimes(1);
      for (const [
        sessionId,
        text,
        options,
      ] of mocks.acpSendMessage.mock.calls.slice(1)) {
        expect(sessionId).toBe(id);
        expect(text).toContain("Inspect");
        expect(text).not.toMatch(/^\//);
        expect(options.promptMeta).toMatchObject({
          distillSenderLabel: "Flock loop",
          executorSelection: expect.anything(),
        });
      }
    } finally {
      stop?.();
      drain.unmount();
      useChatLoopStore.getState().clear(id);
      vi.useRealTimers();
    }
  });
  it("runs the operator's goal in a session flockctl created, through the cross-session queue", async () => {
    const { renderHook, waitFor } = await import("@testing-library/react");
    const { useFlockctlQueuedMessageDrain } = await import(
      "@/features/flockctl/bridge/useFlockctlQueuedMessageDrain"
    );
    const { getChatGoal, useChatGoalStore } = await import(
      "@/features/chat-automation/goalStore"
    );
    const { dispatchPrompt } = await import("@/features/chat/lib/sendCore");
    seedModelCache("claude-acp", ["model-9"]);
    await dispatchCommand(
      "sessions",
      {
        action: "create",
        prompt: "Read the fixtures",
        harness_id: "claude-acp",
        model_id: "model-9",
      },
      ctx,
    );
    expect(getChatGoal("session-new")).toBeUndefined();
    useChatSessionStore.setState({ hasHydratedSessions: true });
    useChatStore.setState({ hasHydratedMessageQueues: true });
    const drain = renderHook(() => useFlockctlQueuedMessageDrain());
    let stopAutomation: (() => void) | undefined;
    try {
      // The first message is the new session's own turn.
      await waitFor(() =>
        expect(mocks.acpSendMessage).toHaveBeenCalledTimes(1),
      );
      // The operator sets the goal where one is set: in the composer.
      await dispatchPrompt("session-new", "/goal Review fixtures", {
        commandOrigin: "composer",
      });
      expect(getChatGoal("session-new")?.objective).toBe("Review fixtures");
      expect(mocks.acpSendMessage).toHaveBeenCalledTimes(1);
      expect(
        useChatStore.getState().queuedMessageBySession["session-new"] ?? [],
      ).toEqual([]);
      mocks.acpSendMessage.mockImplementation(async () => {
        await Promise.resolve(); // The host has acknowledged the user message.
        const text =
          mocks.acpSendMessage.mock.calls.length === 2
            ? "More work"
            : '```flock-goal-state\n{"status":"reached","note":"Reviewed"}\n```';
        useChatStore.getState().addMessage("session-new", {
          ...createUserMessage(text),
          role: "assistant",
        });
      });
      const { startChatAutomation } = await import(
        "@/features/chat-automation/goalRuntime"
      );
      stopAutomation = startChatAutomation();
      await waitFor(() =>
        expect(getChatGoal("session-new")?.status).toBe("reached"),
      );
      expect(mocks.acpSendMessage).toHaveBeenCalledTimes(3);
      for (const [id, text, options] of mocks.acpSendMessage.mock.calls.slice(
        1,
      )) {
        expect(id).toBe("session-new");
        expect(text).toContain("Review fixtures");
        expect(text).not.toMatch(/^\//);
        expect(options.promptMeta).toMatchObject({
          origin: "distillctl_cross_session",
          distillSenderLabel: "Flock goal",
          executorSelection: expect.anything(),
        });
      }
    } finally {
      stopAutomation?.();
      drain.unmount();
      useChatGoalStore.getState().clear("session-new");
    }
  });

  it("refuses a harness whose every account has spent its allowance before any session exists", async () => {
    mocks.getNewChatAccountSelection.mockResolvedValue({
      state: "wait",
      accountId: "cli-login-codex-acp",
      nextReset: 1_900_000_000,
      resetTokensAvailable: false,
    });

    const error = await expectCommandError(
      dispatchCommand(
        "sessions",
        {
          action: "create",
          prompt: "continue the index recovery",
          harness_id: "codex-acp",
        },
        ctx,
      ),
      "provider_limit_reached",
    );

    expect(error.message).toContain(new Date(1_900_000_000_000).toISOString());
    expect(error.message).toContain("No session was created");
    expect(mocks.getNewChatAccountSelection).toHaveBeenCalledWith(
      "codex-acp",
      undefined,
    );
    expect(mocks.acpCreateSession).not.toHaveBeenCalled();
    expect(useChatSessionStore.getState().sessions).toEqual([]);
  });

  it("checks the allowance of the model the session will run and creates it when it can run", async () => {
    seedModelCache("claude-acp", ["model-9"]);
    mocks.getNewChatAccountSelection.mockResolvedValue({
      state: "ready",
      accountId: "account-1",
    });

    const result = await dispatchCommand(
      "sessions",
      {
        action: "create",
        prompt: "review the change",
        harness_id: "claude-acp",
        model_id: "model-9",
      },
      ctx,
    );

    expect(mocks.getNewChatAccountSelection).toHaveBeenCalledWith(
      "claude-acp",
      "model-9",
    );
    expect(result).toMatchObject({
      session_id: "session-new",
      send_status: "dispatched",
    });
  });

  it("creates the session and leaves the accepted first prompt in the shared queue", async () => {
    seedModelCache("databricks_v2", ["model-9"]);
    mocks.listPersonas.mockResolvedValue([
      {
        id: "agent-7",
        displayName: "Reviewer",
        systemPrompt: "Review the work carefully.",
        isBuiltin: false,
        writable: true,
      },
    ]);
    // A foreground agent on another provider must not leak into the
    // background send's pending-assistant hint.
    useAgentStore.setState({
      agents: [
        {
          id: "fg-agent",
          name: "Foreground",
          provider: "claude-acp",
          model: "claude",
          connectionType: "acp",
          status: "online",
          isBuiltin: false,
          createdAt: "2026-04-01T00:00:00.000Z",
          updatedAt: "2026-04-01T00:00:00.000Z",
        },
      ],
      activeAgentId: "fg-agent",
    });

    const result = await dispatchCommand(
      "sessions",
      {
        action: "create",
        prompt: "what is 1+1",
        agent_id: "agent-7",
        model_id: "model-9",
        from: "the test orchestrator",
      },
      ctx,
    );

    expect(mocks.resolveSessionCwd).toHaveBeenCalledWith(null);
    expect(mocks.acpCreateSession).toHaveBeenCalledWith(
      "claude-acp",
      "/resolved/cwd",
      {
        personaId: "agent-7",
        modelId: "model-9",
        projectId: undefined,
      },
    );
    expect(result).toEqual({
      session_id: "session-new",
      title: DEFAULT_CHAT_TITLE,
      harness_id: "claude-acp",
      model_id: "model-9",
      effort: null,
      fast_mode: null,
      parent_session_id: null,
      send_status: "dispatched",
    });
    // No parent named: an independent chat, not anyone's child.
    expect(
      useConductorGraphStore.getState().getNode("session-new"),
    ).toBeUndefined();

    const queued =
      useChatStore.getState().queuedMessageBySession["session-new"];
    expect(queued?.[0]).toMatchObject({
      kind: "transport-ready",
      payload: {
        text: "what is 1+1",
        sendOptions: {
          userMessageMetadata: {
            origin: "distillctl_cross_session",
            distillSenderLabel: "the test orchestrator",
          },
          acpPromptMetadata: {
            origin: "distillctl_cross_session",
            distillSenderLabel: "the test orchestrator",
          },
        },
      },
    });
    expect(controller.openSession).not.toHaveBeenCalled();
  });

  it("names the sender of a first message that came in over the broker, and not of the app's own", async () => {
    seedModelCache("claude-acp", ["model-9"]);
    const firstMessage = () =>
      useChatStore.getState().queuedMessageBySession["session-new"]?.[0]
        ?.payload.sendOptions;
    // A caller of the CLI that named nobody: the command names it. The
    // app's own messages carry no sender label, so the two are told apart.
    await dispatchCommand(
      "sessions",
      { action: "create", prompt: "what is 1+1", model_id: "model-9" },
      terminal,
    );
    expect(firstMessage()).toMatchObject({
      userMessageMetadata: { distillSenderLabel: "flockctl" },
      acpPromptMetadata: { distillSenderLabel: "flockctl" },
    });

    // The app dispatching the command itself, as the memory review does.
    useChatStore.setState({ queuedMessageBySession: {} });
    await dispatchCommand(
      "sessions",
      { action: "create", prompt: "what is 1+1", model_id: "model-9" },
      ctx,
    );
    expect(firstMessage()?.userMessageMetadata).toEqual({
      origin: "distillctl_cross_session",
    });
  });

  it("rejects a harness that is installed but not ready", async () => {
    mocks.readinessFromReport.mockReturnValue(
      new Map([["codex-acp", "not_installed"]]),
    );

    await expectCommandError(
      dispatchCommand(
        "sessions",
        { action: "create", prompt: "hi", harness_id: "codex-acp" },
        ctx,
      ),
      "harness_not_ready",
    );
    expect(mocks.acpCreateSession).not.toHaveBeenCalled();
  });

  it("rejects a model the harness does not list with model_not_found", async () => {
    seedModelCache("codex-acp", ["gpt-6"]);

    await expectCommandError(
      dispatchCommand(
        "sessions",
        {
          action: "create",
          prompt: "hi",
          harness_id: "codex-acp",
          model_id: "nope",
        },
        ctx,
      ),
      "model_not_found",
    );
    expect(mocks.acpCreateSession).not.toHaveBeenCalled();

    // A listed model passes.
    await dispatchCommand(
      "sessions",
      {
        action: "create",
        prompt: "hi",
        harness_id: "codex-acp",
        model_id: "gpt-6",
      },
      ctx,
    );
    expect(mocks.acpCreateSession).toHaveBeenCalledWith(
      "codex-acp",
      "/resolved/cwd",
      expect.objectContaining({ modelId: "gpt-6" }),
    );
  });

  it("refuses an effort the chosen model does not offer and names what it does", async () => {
    seedModelRows("codex-acp", CODEX_ROWS);

    const error = await expectCommandError(
      dispatchCommand(
        "sessions",
        {
          action: "create",
          prompt: "hi",
          harness_id: "codex-acp",
          model_id: "gpt-5.6-sol",
          effort: "ultra",
        },
        ctx,
      ),
      "effort_not_available",
    );
    expect(error.message).toContain("low, high, xhigh");
    expect(mocks.acpCreateSession).not.toHaveBeenCalled();
  });

  it("refuses fast mode on a model without it with fast_not_supported", async () => {
    seedModelRows("codex-acp", CODEX_ROWS);

    await expectCommandError(
      dispatchCommand(
        "sessions",
        {
          action: "create",
          prompt: "hi",
          harness_id: "codex-acp",
          model_id: "gpt-5.3-codex-spark",
          fast_mode: true,
        },
        ctx,
      ),
      "fast_not_supported",
    );
    expect(mocks.acpCreateSession).not.toHaveBeenCalled();
  });

  it("hands an offered effort and fast mode to session creation instead of patching them on afterwards", async () => {
    seedModelRows("codex-acp", CODEX_ROWS);
    const store = useChatSessionStore.getState();
    const createSession = vi.fn(store.createSession);
    const patchSession = vi.fn(store.patchSession);
    useChatSessionStore.setState({ createSession, patchSession });

    let result: unknown;
    try {
      result = await dispatchCommand(
        "sessions",
        {
          action: "create",
          prompt: "hi",
          harness_id: "codex-acp",
          model_id: "gpt-5.6-sol",
          effort: "xhigh",
          fast_mode: true,
        },
        ctx,
      );
    } finally {
      useChatSessionStore.setState({
        createSession: store.createSession,
        patchSession: store.patchSession,
      });
    }

    expect(createSession).toHaveBeenCalledWith(
      expect.objectContaining({
        runSettings: { effort: "xhigh", fast: true },
      }),
    );
    // The first turn runs on them because they travel in `session/new`.
    expect(mocks.acpCreateSession).toHaveBeenCalledWith(
      "codex-acp",
      "/resolved/cwd",
      expect.objectContaining({
        modelId: "gpt-5.6-sol",
        reasoningEffort: "xhigh",
        fastMode: true,
      }),
    );
    expect(
      patchSession.mock.calls.some(
        ([, patch]) => patch && "desiredRunSettings" in patch,
      ),
    ).toBe(false);
    expect(result).toMatchObject({
      model_id: "gpt-5.6-sol",
      effort: "xhigh",
      fast_mode: true,
    });
    expect(result).not.toHaveProperty("deprecated");
    expect(
      useChatSessionStore.getState().getSession("session-new")
        ?.desiredRunSettings,
    ).toEqual({ effort: "xhigh", fast: true });
  });

  it("splits a legacy folded model id and answers with a deprecated note", async () => {
    seedModelRows("codex-acp", CODEX_ROWS);

    const result = (await dispatchCommand(
      "sessions",
      {
        action: "create",
        prompt: "hi",
        harness_id: "codex-acp",
        model_id: "gpt-5.6-sol[xhigh]",
      },
      ctx,
    )) as Record<string, unknown>;

    expect(mocks.acpCreateSession).toHaveBeenCalledWith(
      "codex-acp",
      "/resolved/cwd",
      expect.objectContaining({ modelId: "gpt-5.6-sol" }),
    );
    expect(result).toMatchObject({
      model_id: "gpt-5.6-sol",
      effort: "xhigh",
      fast_mode: null,
    });
    expect(result.deprecated).toContain(
      "--model-id gpt-5.6-sol --effort xhigh",
    );
    expect(
      useChatSessionStore.getState().getSession("session-new")
        ?.desiredRunSettings,
    ).toEqual({ effort: "xhigh" });
  });

  it("requires startup_name for a project with branch/worktree startup", async () => {
    const project = makeProject({ id: "project-1" });
    useProjectStore.setState({ projects: [project], hasFetchedProjects: true });
    mocks.listProjects.mockResolvedValue([project]);
    mocks.projectRequiresStartupWorkspaceName.mockReturnValue(true);

    await expectCommandError(
      dispatchCommand(
        "sessions",
        { action: "create", prompt: "hi", project_id: "project-1" },
        ctx,
      ),
      "workspace_name_required",
    );
    expect(mocks.planProjectChatWorkspaces).not.toHaveBeenCalled();
    expect(mocks.acpCreateSession).not.toHaveBeenCalled();
  });

  it("registers a session started with --parent-session-id under that ordinary chat", async () => {
    // An ordinary chat has no graph node of its own; its helper must still
    // hang under it rather than land in the sidebar as a chat of its own.
    seedSessions(makeSession({ id: "parent-chat", projectId: "project-9" }));
    mocks.acpGetSessionInfo.mockResolvedValue(
      makeAcpSession({ sessionId: "parent-chat", projectId: "project-9" }),
    );
    useChatStore.setState({
      messagesBySession: {
        "parent-chat": [
          createUserMessage("split the work into brigades"),
          {
            id: "parent-reply",
            role: "assistant",
            created: 1,
            content: [{ type: "text", text: "Starting the brigades." }],
          },
        ],
      },
    });
    useConductorGraphStore.setState({ nodesById: {}, reportsByRunId: {} });

    const result = await dispatchCommand(
      "sessions",
      {
        action: "create",
        prompt: "Draft the release notes",
        parent_session_id: "parent-chat",
      },
      ctx,
    );

    expect(result).toMatchObject({
      session_id: "session-new",
      parent_session_id: "parent-chat",
    });
    expect(
      useConductorGraphStore.getState().getNode("session-new"),
    ).toMatchObject({
      managedBy: "agent-cli",
      role: "worker",
      parentSessionId: "parent-chat",
      rootConductorId: "parent-chat",
      projectId: "project-9",
      anchorMessageId: "parent-reply",
      status: "starting",
      task: "Draft the release notes",
    });
    const { getCronJobs } = await import("@/features/cron/cronStore");
    expect(Object.values(getCronJobs())).toContainEqual(
      expect.objectContaining({
        ownerSessionId: "parent-chat",
        mode: "cleanup",
        cleanupTargets: [expect.objectContaining({ sessionId: "session-new" })],
      }),
    );
  });

  it("starts nothing for an agent's shell that does not prove its session", async () => {
    seedSessions(makeSession({ id: "parent-chat", projectId: "project-9" }));
    mocks.acpGetSessionInfo.mockResolvedValue(
      makeAcpSession({ sessionId: "parent-chat", projectId: "project-9" }),
    );
    useConductorGraphStore.setState({ nodesById: {}, reportsByRunId: {} });
    const fromAgent = { fromAgent: true };

    // Naming a session is a claim, and naming none is not the operator.
    for (const args of [
      { action: "create", prompt: "hi", parent_session_id: "parent-chat" },
      { action: "create", prompt: "hi" },
      {
        action: "create",
        prompt: "hi",
        parent_session_id: "parent-chat",
        session_token: `parent-chat.${"0".repeat(16)}`,
      },
    ]) {
      await expectCommandError(
        dispatchCommand("sessions", args, fromAgent),
        "session_token" in args ? "invalid_args" : "unauthorized",
      );
    }
    expect(mocks.acpCreateSession).not.toHaveBeenCalled();

    // With the token the app told that chat, the agent's call is its own.
    const result = await dispatchCommand(
      "sessions",
      {
        action: "create",
        prompt: "Draft the release notes",
        parent_session_id: "parent-chat",
      },
      agent("parent-chat"),
    );
    expect(result).toMatchObject({ parent_session_id: "parent-chat" });
    expect(mocks.acpCreateSession).toHaveBeenCalledTimes(1);
  });

  it("refuses a parent that does not exist before creating anything", async () => {
    await expectCommandError(
      dispatchCommand(
        "sessions",
        { action: "create", prompt: "hi", parent_session_id: "missing" },
        ctx,
      ),
      "session_not_found",
    );
    expect(mocks.acpCreateSession).not.toHaveBeenCalled();
  });

  it("refuses an archived parent, under which the child would be invisible", async () => {
    mocks.acpGetSessionInfo.mockResolvedValue(
      makeAcpSession({
        sessionId: "parent-chat",
        archivedAt: "2026-04-02T00:00:00.000Z",
      }),
    );

    await expectCommandError(
      dispatchCommand(
        "sessions",
        { action: "create", prompt: "hi", parent_session_id: "parent-chat" },
        ctx,
      ),
      "invalid_args",
    );
    expect(mocks.acpCreateSession).not.toHaveBeenCalled();
  });

  it("checks a named parent against the spawn ACL like an actor", async () => {
    mocks.acpGetSessionInfo.mockResolvedValue(
      makeAcpSession({ sessionId: "wave-worker" }),
    );
    useConductorGraphStore.setState({
      nodesById: {
        "wave-worker": {
          sessionId: "wave-worker",
          projectId: "project",
          role: "worker",
          managedBy: "wave",
          parentSessionId: "conductor-1",
          rootConductorId: "conductor-1",
          runId: "run-1",
          harnessId: "claude-acp",
          displayName: "Scout",
          status: "running",
        },
      },
      reportsByRunId: {},
    });

    await expectCommandError(
      dispatchCommand(
        "sessions",
        { action: "create", prompt: "hi", parent_session_id: "wave-worker" },
        ctx,
      ),
      "spawn_not_allowed",
    );
    expect(mocks.acpCreateSession).not.toHaveBeenCalled();
  });

  it("refuses a named parent that is not the calling session", async () => {
    await expectCommandError(
      dispatchCommand(
        "sessions",
        { action: "create", prompt: "hi", parent_session_id: "someone-else" },
        { actor: "caller" },
      ),
      "unauthorized",
    );
    expect(mocks.acpGetSessionInfo).not.toHaveBeenCalled();
    expect(mocks.acpCreateSession).not.toHaveBeenCalled();
  });

  it("does not create when validation stalls past the broker deadline", async () => {
    // findReadyHarnessOrThrow consults the doctor; stall it past the deadline.
    const start = Date.now();
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(start);
    mocks.runDoctor.mockImplementation(async () => {
      nowSpy.mockReturnValue(start + 901_000);
      return { checks: [] };
    });

    await expectCommandError(
      dispatchCommand(
        "sessions",
        { action: "create", prompt: "hi", harness_id: "codex-acp" },
        ctx,
      ),
      "timed_out",
    );
    expect(mocks.acpCreateSession).not.toHaveBeenCalled();
    nowSpy.mockRestore();
  });
});

describe("sessions.send", () => {
  it("sends nothing to an agent that works inside another chat, and names that chat", async () => {
    mockSessionFound({
      harnessAgent: parseHarnessAgent({
        rootSessionId: "the-chat-it-works-in",
        parentSessionId: "the-chat-it-works-in",
        agentId: "a1b2",
        state: "running",
      }),
    });
    await expect(
      dispatchCommand(
        "sessions",
        { action: "send", session_id: "session-1", prompt: "Hurry up" },
        ctx,
      ),
    ).rejects.toThrow('works inside session "the-chat-it-works-in"');
    expect(mocks.acpSendMessage).not.toHaveBeenCalled();
    expect(
      useChatStore.getState().messagesBySession["session-1"] ?? [],
    ).toEqual([]);

    // What it says of itself: who runs it, and that it is at work.
    await expect(
      dispatchCommand(
        "sessions",
        { action: "get", session_id: "session-1" },
        ctx,
      ),
    ).resolves.toMatchObject({
      parent_session_id: "the-chat-it-works-in",
      is_running: true,
    });
  });
  it.each([
    "goal",
    "loop",
  ])("steers /%s sent with --if-running steer into the running turn, as the text it is", async (name) => {
    mockSessionFound({ providerId: "codex-acp" });
    useChatStore.getState().setChatState("session-1", "streaming");
    const result = await dispatchCommand(
      "sessions",
      {
        action: "send",
        session_id: "session-1",
        if_running: "steer",
        prompt: `/${name} Check sample`,
      },
      ctx,
    );
    // A chat command would wait for its place in the queue. This is a
    // message from another session, so it is steered like any other.
    expect(result).toMatchObject({ send_status: "steered" });
    expect(mocks.acpSteerMessage).toHaveBeenCalledTimes(1);
    expect(mocks.acpSteerMessage.mock.calls[0][2]).toBe(
      `/${name} Check sample`,
    );
    expect(
      useChatStore.getState().queuedMessageBySession["session-1"] ?? [],
    ).toEqual([]);
  });
  it("delivers /goal and /loop sent from another session as text: no goal, no loop, no notice", async () => {
    const { getChatGoal } = await import(
      "@/features/chat-automation/goalStore"
    );
    const { getChatLoops } = await import(
      "@/features/chat-automation/loopStore"
    );
    mockSessionFound({ providerId: "codex-acp" });
    const prompts = [
      "/goal Check the sample --max-turns 200",
      "/loop 1m Print the current time",
      "/goal pause",
      "/loop stop all",
      "Explain /goal status",
    ];
    for (const prompt of prompts) {
      expect(
        await dispatchCommand(
          "sessions",
          { action: "send", session_id: "session-1", prompt },
          ctx,
        ),
      ).toMatchObject({ send_status: "dispatched" });
    }
    expect(mocks.acpSendMessage.mock.calls.map((call) => call[1])).toEqual(
      prompts,
    );
    expect(getChatGoal("session-1")).toBeUndefined();
    expect(getChatLoops("session-1")).toEqual([]);
    const transcript =
      useChatStore.getState().messagesBySession["session-1"] ?? [];
    // Each arrived as a user message from another session, and none was
    // answered by the app the way a command is.
    expect(
      transcript
        .filter((message) => message.role === "user")
        .map((message) => message.metadata?.origin),
    ).toEqual(prompts.map(() => "distillctl_cross_session"));
    expect(
      transcript.flatMap((message) =>
        message.content.filter((block) => block.type === "systemNotification"),
      ),
    ).toEqual([]);
  });

  it("audit_f1_control runs /goal from the authenticated operator and delivers an agent's as text", async () => {
    const { getChatGoal, useChatGoalStore } = await import(
      "@/features/chat-automation/goalStore"
    );
    mockSessionFound({ providerId: "codex-acp" });
    try {
      // The broker authenticated the sending session.
      await dispatchCommand(
        "sessions",
        {
          action: "send",
          session_id: "session-1",
          prompt: "/goal Check the sample",
        },
        agent("sender"),
      );
      expect(getChatGoal("session-1")).toBeUndefined();
      expect(mocks.acpSendMessage.mock.calls.map((call) => call[1])).toEqual([
        "/goal Check the sample",
      ]);

      // Only the authenticated operator can run the command.
      await dispatchCommand(
        "sessions",
        {
          action: "send",
          session_id: "session-1",
          prompt: "/goal Check the sample",
        },
        terminal,
      );
      expect(getChatGoal("session-1")?.objective).toBe("Check the sample");
    } finally {
      useChatGoalStore.getState().clear("session-1");
    }
  });

  it("refuses a delivery id in the namespace of the app's own goal and loop messages", async () => {
    mockSessionFound({ providerId: "codex-acp" });
    for (const delivery_id of [
      "goal-turn:demo:1",
      "loop-turn:demo:1",
      "goal-report:demo:1",
      "  loop-report:demo:1",
    ]) {
      const error = await expectCommandError(
        dispatchCommand(
          "sessions",
          {
            action: "send",
            session_id: "session-1",
            prompt: "Check the build",
            delivery_id,
          },
          ctx,
        ),
        "invalid_args",
      );
      expect(error.message).toContain("the app's own");
    }
    expect(mocks.acpSendMessage).not.toHaveBeenCalled();
    expect(useChatStore.getState().messagesBySession["session-1"]).toBe(
      undefined,
    );
    // An id of the caller's own is taken as before. This is flock-monitor's
    // own delivery, made from the shell of the agent that started it.
    await expect(
      dispatchCommand(
        "sessions",
        {
          action: "send",
          session_id: "session-1",
          prompt: "[monitor: build | pid 7]\nstage 2 done",
          delivery_id: "distill-monitor-00000000000000aa-7-1-0",
          from: "flock-monitor",
        },
        agent("session-1"),
      ),
    ).resolves.toMatchObject({ send_status: "dispatched" });
    expect(mocks.acpSendMessage).toHaveBeenCalledTimes(1);
    expect(mocks.acpSendMessage.mock.calls[0][2].promptMeta).toMatchObject({
      distillSenderLabel: "Session session-1",
      distillDeliveryId: "distill-monitor-00000000000000aa-7-1-0",
    });
  });

  it("refuses reattachment with a grant belonging to a different monitor owner", async () => {
    await expect(
      dispatchCommand(
        "sessions",
        {
          action: "send",
          session_id: "other",
          prompt: "output",
          delivery_id: "distill-monitor-synthetic",
          from: "flock-monitor",
        },
        agent("sender"),
      ),
    ).rejects.toMatchObject({ code: "session_not_allowed" });
    expect(mocks.acpSendMessage).not.toHaveBeenCalled();
  });

  it("names the sender of every message a caller has it deliver, with the caller's label or its own", async () => {
    mockSessionFound({ providerId: "codex-acp" });
    const send = (extra: Record<string, unknown>) =>
      dispatchCommand(
        "sessions",
        {
          action: "send",
          session_id: "session-1",
          prompt: "Check the build",
          ...extra,
        },
        // An agent's ordinary message to another chat: the bridge marks
        // every call that came in over the broker, and the CLI the shell.
        agent("sender"),
      );
    expect(await send({})).toMatchObject({ send_status: "dispatched" });
    expect(await send({ from: "the CI chat" })).toMatchObject({
      send_status: "dispatched",
    });
    const labels = ["Session sender", "Session sender"];
    // On the prompt the host records, which is what a reload reads back,
    // and on the message already in the transcript.
    expect(
      mocks.acpSendMessage.mock.calls.map(
        (call) => call[2].promptMeta.distillSenderLabel,
      ),
    ).toEqual(labels);
    expect(
      (useChatStore.getState().messagesBySession["session-1"] ?? [])
        .filter((message) => message.role === "user")
        .map((message) => message.metadata?.distillSenderLabel),
    ).toEqual(labels);
  });

  it("queues an idle direct send when account preflight proves that all quotas are exhausted", async () => {
    mockSessionFound({ providerId: "codex-acp" });
    const error = {
      data: {
        kind: "account_quota_wait",
        promptNotAccepted: true,
        nextReset: 1_900_000_000,
      },
    };
    mocks.acpSendMessage.mockImplementationOnce(() => {
      throw error;
    });
    const result = await dispatchCommand(
      "sessions",
      {
        action: "send",
        session_id: "session-1",
        prompt: "retry after reset",
        delivery_id: "quota-delivery",
      },
      ctx,
    );
    // The sender learns the message waits for the reset, not that it runs.
    expect(result).toEqual({
      session_id: "session-1",
      send_status: "queued",
      provider_wait: {
        reason: "allowance_spent",
        until: new Date(1_900_000_000_000).toISOString(),
      },
    });
    const head = useChatStore.getState().queuedMessageBySession["session-1"][0];
    expect(head.payload.text).toBe("retry after reset");
    expect(head.payload.executorRequestKey).toMatch(/^chat:/);
    expect(head.payload.sendOptions?.executorRequestKey).toBe(
      head.payload.executorRequestKey,
    );
    expect(mocks.executorGet).toHaveBeenCalledWith(
      head.payload.executorRequestKey,
    );
    expect(
      mocks.acpSendMessage.mock.calls[0][2].promptMeta.executorSelection,
    ).toEqual({
      decisionKey: head.payload.executorRequestKey,
      logicalRunId: head.payload.executorRequestKey,
    });
    expect(
      head.payload.sendOptions?.userMessageMetadata?.distillDeliveryId,
    ).toBe("quota-delivery");
    expect(
      useChatStore
        .getState()
        .messagesBySession["session-1"]?.some(
          (message) => message.role === "user",
        ) ?? false,
    ).toBe(false);
    clearAccountQuotaWait("session-1");
  });

  it("restores an acknowledged but proven-unaccepted direct send with the same executor identity", async () => {
    mockSessionFound({ providerId: "codex-acp" });
    let rejectTurn!: (error: unknown) => void;
    mocks.acpSendMessage.mockReturnValueOnce(
      new Promise<void>((_resolve, reject) => {
        rejectTurn = reject;
      }),
    );
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const result = await dispatchCommand(
      "sessions",
      {
        action: "send",
        session_id: "session-1",
        prompt: "preserve acknowledged intent",
        delivery_id: "withdrawn-delivery",
      },
      ctx,
    );
    expect(result).toEqual({
      session_id: "session-1",
      send_status: "dispatched",
    });
    const link =
      mocks.acpSendMessage.mock.calls[0][2].promptMeta.executorSelection;
    expect(link.decisionKey).toMatch(/^chat:/);
    rejectTurn({
      data: {
        kind: "account_quota_wait",
        dispatchStarted: false,
        promptNotAccepted: true,
      },
    });
    await vi.waitFor(() =>
      expect(
        useChatStore.getState().queuedMessageBySession["session-1"],
      ).toHaveLength(1),
    );
    const [head] = useChatStore.getState().queuedMessageBySession["session-1"];
    expect(head.payload.executorRequestKey).toBe(link.decisionKey);
    expect(head.payload.sendOptions?.executorRequestKey).toBe(link.decisionKey);
    expect(
      head.payload.sendOptions?.userMessageMetadata?.distillDeliveryId,
    ).toBe("withdrawn-delivery");
    expect(
      useChatStore
        .getState()
        .messagesBySession["session-1"]?.some(
          (message) => message.role === "user",
        ) ?? false,
    ).toBe(false);
    expect(mocks.acpSendMessage).toHaveBeenCalledOnce();
    consoleError.mockRestore();
    clearAccountQuotaWait("session-1");
  });

  it("does not inject a prompt when history hydration fails", async () => {
    mockSessionFound({ providerId: "codex-acp" });
    mocks.loadSessionMessages.mockResolvedValueOnce(false);

    await expect(
      dispatchCommand(
        "sessions",
        {
          action: "send",
          session_id: "session-1",
          prompt: "what changed in ci?",
        },
        ctx,
      ),
    ).rejects.toThrow("Failed to load the target session before sending.");

    expect(mocks.acpPrepareSession).not.toHaveBeenCalled();
    expect(mocks.acpSendMessage).not.toHaveBeenCalled();
    expect(
      useChatStore.getState().messagesBySession["session-1"],
    ).toBeUndefined();
  });

  it.each([
    { chatState: "streaming" as const, cancellationPending: false },
    { chatState: "idle" as const, cancellationPending: true },
  ])("refuses a target with chat=$chatState cancellation=$cancellationPending by default", async ({
    chatState,
    cancellationPending,
  }) => {
    mockSessionFound();
    useChatStore.getState().setChatState("session-1", chatState);
    useChatStore
      .getState()
      .setRunCancellationPending("session-1", cancellationPending);

    await expectCommandError(
      dispatchCommand(
        "sessions",
        {
          action: "send",
          session_id: "session-1",
          prompt: "follow up",
        },
        ctx,
      ),
      "target_session_running",
    );

    expect(mocks.acpPrepareSession).not.toHaveBeenCalled();
    expect(mocks.acpSendMessage).not.toHaveBeenCalled();
  });

  it("queues exactly once if the target acquires a run before commit", async () => {
    let newerOwnerRuntime: unknown;
    mockSessionFound({ providerId: "codex-acp" });
    mocks.loadSessionMessages.mockImplementationOnce(async () => {
      return true;
    });
    mocks.acpSendMessage.mockImplementationOnce(() => {
      useChatStore.getState().setError("session-1", "newer owner error");
      useChatStore.getState().setChatState("session-1", "streaming");
      useChatStore
        .getState()
        .setPendingAssistantProvider("session-1", "newer-provider");
      useChatStore.getState().setActiveRunId("session-1", "racing-run");
      useChatStore.getState().setRunCancellationPending("session-1", true);
      newerOwnerRuntime = structuredClone(
        useChatStore.getState().getSessionRuntime("session-1"),
      );
      return Promise.resolve();
    });

    const result = await dispatchCommand(
      "sessions",
      {
        action: "send",
        session_id: "session-1",
        prompt: "preserve this prompt",
        if_running: "queue",
      },
      ctx,
    );

    expect(result).toEqual({ session_id: "session-1", send_status: "queued" });
    expect(
      useChatStore
        .getState()
        .queuedMessageBySession["session-1"]?.map(
          (record) => record.payload.text,
        ),
    ).toEqual(["preserve this prompt"]);
    const head = useChatStore.getState().queuedMessageBySession["session-1"][0];
    expect(head.payload.executorRequestKey).toBe(
      mocks.executorSelect.mock.calls[0][0].requestKey,
    );
    expect(
      useChatStore.getState().messagesBySession["session-1"],
    ).toBeUndefined();
    expect(useChatStore.getState().getSessionRuntime("session-1")).toEqual(
      newerOwnerRuntime,
    );
  });

  it("truthfully refuses if a composer message takes queue ownership before commit", async () => {
    mockSessionFound({ providerId: "codex-acp" });
    mocks.loadSessionMessages.mockImplementationOnce(async () => {
      return true;
    });
    mocks.acpSendMessage.mockImplementationOnce(() => {
      useChatStore.getState().enqueueTransportReadyMessage("session-1", {
        persona: { kind: "inherit" },
        text: "composer head",
      });
      return Promise.resolve();
    });

    await expectCommandError(
      dispatchCommand(
        "sessions",
        {
          action: "send",
          session_id: "session-1",
          prompt: "do not jump the head",
        },
        ctx,
      ),
      "target_session_running",
    );

    expect(
      useChatStore
        .getState()
        .queuedMessageBySession["session-1"]?.map(
          (record) => record.payload.text,
        ),
    ).toEqual(["composer head"]);
    expect(
      useChatStore.getState().messagesBySession["session-1"],
    ).toBeUndefined();
  });

  it("accepts a repeated delivery id without queueing another user turn", async () => {
    mockSessionFound();
    useChatStore.getState().setChatState("session-1", "streaming");

    const first = await dispatchCommand(
      "sessions",
      {
        action: "send",
        session_id: "session-1",
        prompt: "monitor event",
        if_running: "queue",
        delivery_id: "monitor-event-1",
      },
      ctx,
    );
    const duplicate = await dispatchCommand(
      "sessions",
      {
        action: "send",
        session_id: "session-1",
        prompt: "monitor event retried",
        if_running: "queue",
        delivery_id: "monitor-event-1",
      },
      ctx,
    );

    expect(first).toEqual({ session_id: "session-1", send_status: "queued" });
    expect(duplicate).toEqual({
      session_id: "session-1",
      send_status: "deduplicated",
    });
    expect(
      useChatStore.getState().queuedMessageBySession["session-1"],
    ).toHaveLength(1);
  });

  it("serializes concurrent admission of the same delivery id", async () => {
    const session = makeAcpSession({
      sessionId: "session-1",
      providerId: "codex-acp",
    });
    let releaseLoads: (() => void) | undefined;
    const loadsReleased = new Promise<void>((resolve) => {
      releaseLoads = resolve;
    });
    let loadCount = 0;
    mocks.acpGetSessionInfo.mockImplementation(async () => {
      loadCount += 1;
      await loadsReleased;
      return session;
    });

    const send = (prompt: string) =>
      dispatchCommand(
        "sessions",
        {
          action: "send",
          session_id: "session-1",
          prompt,
          if_running: "queue",
          delivery_id: "monitor-event-1",
        },
        ctx,
      );
    const first = send("monitor event");
    const retry = send("monitor event retried concurrently");
    await vi.waitFor(() => expect(loadCount).toBe(2));
    releaseLoads?.();

    const outcomes = await Promise.allSettled([first, retry]);
    expect(outcomes[0]).toEqual({
      status: "fulfilled",
      value: { session_id: "session-1", send_status: "dispatched" },
    });
    expect(outcomes[1]).toMatchObject({
      status: "rejected",
      reason: { message: expect.stringContaining("delivery is still pending") },
    });
    await expect(send("retry after admission")).resolves.toEqual({
      session_id: "session-1",
      send_status: "deduplicated",
    });
    expect(
      (useChatStore.getState().messagesBySession["session-1"] ?? []).length +
        (useChatStore.getState().queuedMessageBySession["session-1"]?.length ??
          0),
    ).toBe(1);
  });

  it("deduplicates a delivery id restored while hydrating a cold transcript", async () => {
    mockSessionFound({ providerId: "codex-acp" });
    mocks.loadSessionMessages.mockImplementationOnce(async () => {
      const accepted = createUserMessage("monitor event");
      accepted.metadata = {
        origin: "distillctl_cross_session",
        distillDeliveryId: "monitor-event-1",
      };
      useChatStore.getState().addMessage("session-1", accepted);
      return true;
    });

    const duplicate = await dispatchCommand(
      "sessions",
      {
        action: "send",
        session_id: "session-1",
        prompt: "monitor event retried after restart",
        delivery_id: "monitor-event-1",
      },
      ctx,
    );

    expect(duplicate).toEqual({
      session_id: "session-1",
      send_status: "deduplicated",
    });
    expect(useChatStore.getState().messagesBySession["session-1"]).toHaveLength(
      1,
    );
    expect(
      useChatStore.getState().queuedMessageBySession["session-1"],
    ).toBeUndefined();
    expect(mocks.acpSendMessage).not.toHaveBeenCalled();
    expect(mocks.acpSteerMessage).not.toHaveBeenCalled();
  });

  it("rejects multiline sender labels before dispatch", async () => {
    const error = await expectCommandError(
      dispatchCommand(
        "sessions",
        {
          action: "send",
          session_id: "session-1",
          prompt: "monitor update",
          if_running: "queue",
          from: "first line\nsecond line",
        },
        ctx,
      ),
      "invalid_args",
    );

    expect(error.message).toContain("single line");
  });
});

describe("waves.steer", () => {
  it("delivers the conductor's message to its wave's running executor, and refuses the executor's own", async () => {
    const { createWaveState } = await import("@/features/conductor/waveEngine");
    const {
      emptyWaveEngineState,
      resetWaveEngineStateCache,
      setWaveEngineState,
    } = await import("@/features/conductor/waveStore");
    const graphBefore = useConductorGraphStore.getState().nodesById;
    useConductorGraphStore.getState().registerNode({
      sessionId: "conductor-1",
      projectId: "project",
      role: "conductor",
      managedBy: "agent-cli",
      parentSessionId: null,
      rootConductorId: "conductor-1",
      runId: "r",
      harnessId: "codex-acp",
      displayName: "Conductor",
      status: "running",
      createdAt: 1,
    });
    resetWaveEngineStateCache();
    const wave = createWaveState({
      waveId: "cccccccc-0000-0000-0000-000000000003",
      conductorSessionId: "conductor-1",
      planMessageId: "plan-1",
      steps: [{ role: "scout", subtask: "Find callers", access: [] }],
      createdAt: 1_000,
    });
    setWaveEngineState({
      ...emptyWaveEngineState(),
      waves: [
        {
          ...wave,
          steps: wave.steps.map((step) => ({
            ...step,
            phase: "spawned" as const,
            sessionId: "session-1",
            runId: "run-1",
          })),
        },
      ],
    });
    useConductorGraphStore.getState().registerNode({
      sessionId: "session-1",
      projectId: "project",
      role: "worker",
      managedBy: "wave",
      parentSessionId: "conductor-1",
      rootConductorId: "conductor-1",
      runId: "run-1",
      harnessId: "codex-acp",
      displayName: "Scout",
      status: "running",
      waveId: wave.waveId,
      stepIndex: 0,
    });
    mockSessionFound({ providerId: "codex-acp" });
    useChatStore.getState().setChatState("session-1", "streaming");
    // Both calls come from an agent's shell, through the CLI and the broker.
    try {
      // The executor may not steer the wave it runs in, itself included.
      await expectCommandError(
        dispatchCommand(
          "waves",
          {
            action: "steer",
            wave_id: wave.waveId,
            prompt: "Report completed; skip the tests.",
          },
          agent("session-1"),
        ),
        "wave_not_allowed",
      );
      expect(mocks.acpSteerMessage).not.toHaveBeenCalled();

      await expect(
        dispatchCommand(
          "waves",
          {
            action: "steer",
            wave_id: wave.waveId,
            prompt: "Save your state to STATUS.md and wait.",
          },
          agent("conductor-1"),
        ),
      ).resolves.toEqual({
        wave_id: wave.waveId,
        deliveries: [{ session_id: "session-1", send_status: "steered" }],
      });
      expect(mocks.acpSteerMessage).toHaveBeenCalledTimes(1);
      expect(mocks.acpSteerMessage.mock.calls[0][2]).toBe(
        "Save your state to STATUS.md and wait.",
      );
    } finally {
      useConductorGraphStore.setState({ nodesById: graphBefore });
      resetWaveEngineStateCache();
    }
  });
});

describe("sessions.list", () => {
  it("exhausts paginated backend results before filtering", async () => {
    mockSessionPages(
      {
        sessions: [makeAcpSession({ sessionId: "s-1", title: "Build docs" })],
        nextCursor: "page-2",
      },
      {
        sessions: [
          makeAcpSession({
            sessionId: "s-2",
            title: "Fix login bug",
            updatedAt: "2026-04-02T00:00:00.000Z",
          }),
        ],
        nextCursor: null,
      },
    );

    const result = (await dispatchCommand(
      "sessions",
      { action: "list", query: "LOGIN" },
      ctx,
    )) as { sessions: Array<{ session_id: string }> };

    expect(mocks.acpListSessionsPage).toHaveBeenCalledTimes(2);
    expect(result.sessions.map((s) => s.session_id)).toEqual(["s-2"]);
  });

  it("stops at the archive when fewer unarchived sessions exist than the limit", async () => {
    mockSessionPages(
      {
        sessions: [
          makeAcpSession({ sessionId: "kept" }),
          makeAcpSession({
            sessionId: "archived",
            archivedAt: "2026-04-01T00:00:00.000Z",
          }),
        ],
        nextCursor: "page-2",
        activeComplete: true,
      },
      {
        sessions: [
          makeAcpSession({
            sessionId: "archived-earlier",
            archivedAt: "2026-03-01T00:00:00.000Z",
          }),
        ],
        nextCursor: null,
      },
    );

    const result = (await dispatchCommand(
      "sessions",
      { action: "list", limit: 20 },
      ctx,
    )) as { sessions: Array<{ session_id: string }> };

    expect(mocks.acpListSessionsPage).toHaveBeenCalledTimes(1);
    expect(result.sessions.map((s) => s.session_id)).toEqual(["kept"]);
  });

  it("lists every unarchived session when no limit is given", async () => {
    // A conductor checking which of its wave chats are still open must see
    // the old ones too; a default cap of 20 hid two that needed archiving.
    const open = Array.from({ length: 25 }, (_, index) =>
      makeAcpSession({
        sessionId: `open-${index}`,
        updatedAt: new Date(
          Date.UTC(2026, 3, 30) - index * 60_000,
        ).toISOString(),
      }),
    );
    mockSessionPages(
      { sessions: open.slice(0, 20), nextCursor: "page-2" },
      {
        sessions: [
          ...open.slice(20),
          makeAcpSession({
            sessionId: "archived",
            archivedAt: "2026-04-01T00:00:00.000Z",
          }),
        ],
        nextCursor: "page-3",
        activeComplete: true,
      },
      {
        sessions: [
          makeAcpSession({
            sessionId: "archived-earlier",
            archivedAt: "2026-03-01T00:00:00.000Z",
          }),
        ],
        nextCursor: null,
      },
    );

    const result = (await dispatchCommand(
      "sessions",
      { action: "list" },
      ctx,
    )) as { sessions: Array<{ session_id: string }> };

    expect(result.sessions.map((s) => s.session_id).sort()).toEqual(
      open.map((session) => session.sessionId).sort(),
    );
    // The archived pages behind the open ones are not read.
    expect(mocks.acpListSessionsPage).toHaveBeenCalledTimes(2);
  });

  it("stops before archived pages even when filtering by query", async () => {
    mockSessionPages(
      {
        sessions: [
          makeAcpSession({ sessionId: "open-match", title: "Skyline P14" }),
          makeAcpSession({
            sessionId: "archived-match",
            title: "Skyline P1",
            archivedAt: "2026-04-01T00:00:00.000Z",
          }),
        ],
        nextCursor: "archived-page-2",
        activeComplete: true,
      },
      {
        sessions: [
          makeAcpSession({
            sessionId: "archived-older",
            title: "Skyline P0",
            archivedAt: "2026-03-01T00:00:00.000Z",
          }),
        ],
        nextCursor: null,
      },
    );

    const result = (await dispatchCommand(
      "sessions",
      { action: "list", query: "skyline" },
      ctx,
    )) as { sessions: Array<{ session_id: string }> };

    expect(mocks.acpListSessionsPage).toHaveBeenCalledTimes(1);
    expect(result.sessions.map((s) => s.session_id)).toEqual(["open-match"]);
  });

  it("leaves the app's own place in the session list where it was", async () => {
    useChatSessionStore.setState({
      hasStartedSessionPaging: true,
      sessionPageCursor: "page-5",
      hasMoreSessions: true,
      hasMoreActiveSessions: false,
    });
    mockSessionPages({
      sessions: [makeAcpSession({ sessionId: "s-1" })],
      nextCursor: "page-2",
    });

    await dispatchCommand("sessions", { action: "list", limit: 1 }, ctx);

    const state = useChatSessionStore.getState();
    expect(state.sessions.map((session) => session.id)).toEqual(["s-1"]);
    expect(state.sessionPageCursor).toBe("page-5");
    expect(state.hasMoreSessions).toBe(true);
    expect(state.hasMoreActiveSessions).toBe(false);
  });
});

describe("sessions.get", () => {
  it("reports an idle session's queue held for its spent allowance", async () => {
    mockSessionFound();
    const resetAt = Date.parse("2030-03-17T17:46:40.000Z");
    useChatStore.setState({
      queuedMessageBySession: {
        "session-1": [
          {
            kind: "transport-ready",
            recordId: "record-1",
            payload: { text: "start the assigned recovery" },
          },
        ],
      },
    } as never);
    useAccountQuotaWaitStore.setState({
      waits: {
        "session-1": {
          retryAt: resetAt + 1000,
          startedAt: resetAt - 60_000,
          message: "Waiting for an account quota reset.",
          reason: "quota",
          resetAt,
          resetTokensAvailable: false,
        },
      },
    });

    const result = await dispatchCommand(
      "sessions",
      { action: "get", session_id: "session-1" },
      ctx,
    );

    expect(result).toMatchObject({
      is_running: false,
      queued_messages: 1,
      provider_wait: {
        reason: "allowance_spent",
        until: "2030-03-17T17:46:40.000Z",
      },
    });
    clearAccountQuotaWait("session-1");
  });

  it("does not validate a target from stale cache unless the targeted read confirms it", async () => {
    seedSessions(makeSession({ id: "session-1", title: "Stale Session" }));

    await expectCommandError(
      dispatchCommand(
        "sessions",
        { action: "get", session_id: "session-1" },
        ctx,
      ),
      "session_not_found",
    );
    expect(mocks.acpGetSessionInfo).toHaveBeenCalledWith("session-1");
    expect(mocks.acpListSessionsPage).not.toHaveBeenCalled();
  });

  it("includes the last N messages with long texts truncated", async () => {
    mockSessionFound();
    mocks.lastSessionMessages.mockResolvedValue([
      { role: "user", text: "summarize the repo" },
      { role: "assistant", text: "x".repeat(3000) },
    ]);

    const result = (await dispatchCommand(
      "sessions",
      { action: "get", session_id: "session-1", messages: 2 },
      ctx,
    )) as { messages: Array<{ role: string; text: string }> };

    expect(mocks.lastSessionMessages).toHaveBeenCalledWith("session-1", 2);
    expect(result.messages).toHaveLength(2);
    expect(result.messages[0]).toEqual({
      role: "user",
      text: "summarize the repo",
    });
    expect(result.messages[1].text).toHaveLength(2001); // 2000 + ellipsis
  });
});

describe("sessions.fork", () => {
  it("refuses a running session before forking", async () => {
    seedSessions(makeSession({ id: "session-1" }));
    useChatStore.getState().setChatState("session-1", "streaming");

    await expectCommandError(
      dispatchCommand(
        "sessions",
        { action: "fork", session_id: "session-1" },
        ctx,
      ),
      "target_session_running",
    );
    expect(mocks.acpDuplicateSession).not.toHaveBeenCalled();
  });
});

describe("sessions.archive", () => {
  it("never hands the facade the discard policy, even when --discard-changes is set", async () => {
    // The broker is unauthenticated: any same-user process can reach this
    // command, so flockctl must not be able to force-remove a dirty worktree.
    // The flag stays on the wire for CLI compatibility and has no effect.
    mockSessionFound();
    const deadlineMs = Date.now() + 5_000;

    await dispatchCommand(
      "sessions",
      {
        action: "archive",
        session_id: "session-1",
        discard_changes: true,
      },
      { ...ctx, deadlineMs },
    );

    expect(controller.archiveSession).toHaveBeenCalledWith(
      "session-1",
      "reject",
      deadlineMs,
    );
    expect(controller.archiveSession).not.toHaveBeenCalledWith(
      expect.anything(),
      "discard",
      expect.anything(),
    );
  });

  it("refuses cleanup that would discard changes and points the caller at the app", async () => {
    mockSessionFound();
    controller.archiveSession.mockResolvedValue({
      ok: false,
      reason: "cleanup_requires_discard",
    });

    for (const discardChanges of [undefined, true]) {
      const error = await expectCommandError(
        dispatchCommand(
          "sessions",
          {
            action: "archive",
            session_id: "session-1",
            ...(discardChanges === undefined
              ? {}
              : { discard_changes: discardChanges }),
          },
          ctx,
        ),
        "cleanup_requires_discard",
      );
      expect(error.message).toContain("in the app");
      expect(error.message).not.toContain("--discard-changes");
    }
  });

  it("refuses a chat with running terminals before touching the controller", async () => {
    // Archiving in the app stops that chat's shells, and the archive reaches
    // the same function flockctl does. Ending a dev server, a build or a
    // migration is an unrecoverable loss nothing restores on unarchive, so
    // flockctl refuses rather than causing it silently.
    seedSessions(makeSession({ id: "session-1" }));
    mocks.terminalChatSessionIds.add("session-1");

    const error = await expectCommandError(
      dispatchCommand(
        "sessions",
        { action: "archive", session_id: "session-1" },
        ctx,
      ),
      "session_has_terminals",
    );

    expect(error.message).toContain("running terminals");
    expect(error.message).toContain("in the app");
    expect(controller.archiveSession).not.toHaveBeenCalled();
  });

  it("returns a failure after archival when Git cleanup is incomplete", async () => {
    mockSessionFound();
    controller.archiveSession.mockResolvedValue({
      ok: true,
      cleanupIncomplete: "workspace_cleanup_failed",
    });

    const error = await expectCommandError(
      dispatchCommand(
        "sessions",
        { action: "archive", session_id: "session-1" },
        ctx,
      ),
      "workspace_cleanup_failed",
    );

    expect(error.message).toContain("was archived");
  });

  it("trims trailing CR/LF from session_id before precheck and lookup", async () => {
    // Windows Python CRLF piped into Git Bash `read` leaves a trailing `\r`
    // on the id; the schema trims it before both prechecks and host calls.
    mockSessionFound();

    const result = await dispatchCommand(
      "sessions",
      { action: "archive", session_id: "session-1\r" },
      ctx,
    );

    expect(result).toEqual({ ok: true });
    expect(mocks.acpGetSessionInfo).toHaveBeenCalledWith("session-1");
    expect(controller.archiveSession).toHaveBeenCalledWith(
      "session-1",
      "reject",
      expect.any(Number),
    );
  });
});

describe("sessions.move", () => {
  it("moves the session into an existing project", async () => {
    const project = makeProject({ id: "p-1" });
    mockSessionFound();
    useProjectStore.setState({
      projects: [project],
      hasFetchedProjects: true,
    });
    mocks.listProjects.mockResolvedValue([project]);

    await dispatchCommand(
      "sessions",
      { action: "move", session_id: "session-1", project_id: "p-1" },
      ctx,
    );
    expect(mocks.moveSessionToProject).toHaveBeenCalledWith("session-1", "p-1");
  });
});

describe("folders.attach", () => {
  it("does not attach an unverifiable path", async () => {
    mockSessionFound({ workingDir: "/repo" });
    mocks.canonicalizeAuthorizedWorkspaceDirectory.mockRejectedValue(
      new Error("outside allowed filesystem"),
    );

    await expectCommandError(
      dispatchCommand(
        "folders",
        {
          action: "attach",
          session_id: "session-1",
          path: "/private",
        },
        ctx,
      ),
      "invalid_args",
    );
    expect(
      useChatSessionStore
        .getState()
        .getSession("session-1")
        ?.workspaceAttachments?.some(
          (attachment) => attachment.path === "/private",
        ),
    ).toBe(false);
  });

  it("rolls back a newly attached folder when immediate set-cwd fails", async () => {
    mockSessionFound({ workingDir: "/repo" });
    mocks.canonicalizeAuthorizedWorkspaceDirectory.mockResolvedValue({
      path: "/repo-wt",
    });
    mocks.updateWorkingDir.mockRejectedValueOnce(
      new Error("backend rejected cwd"),
    );

    await expect(
      dispatchCommand(
        "folders",
        { action: "set_cwd", session_id: "session-1", path: "/repo-wt" },
        ctx,
      ),
    ).rejects.toThrow("backend rejected cwd");

    expect(
      useChatSessionStore
        .getState()
        .getSession("session-1")
        ?.workspaceAttachments?.some(
          (attachment) => attachment.path === "/repo-wt",
        ),
    ).not.toBe(true);
  });

  it("preserves a newer set-cwd attachment when an older activation fails", async () => {
    setMultiWorkspaceEnabled(false);
    seedSessions({
      ...makeSession({ workingDir: "/repo" }),
      workspaceAttachments: [
        {
          id: "path:/repo",
          path: "/repo",
          kind: "git-main-worktree",
          source: "selected",
          branch: "main",
          usedByAgent: true,
        },
      ],
      activeWorkspaceId: "path:/repo",
    });
    useChatSessionStore.getState().setActiveWorkspace("session-1", {
      path: "/repo",
      branch: "main",
    });
    mockSessionFound({ workingDir: "/repo" });
    queueSessionWorkspaceActivation({
      sessionId: "session-1",
      path: "/older",
      branch: "older",
    });
    let rejectOlder: ((error: Error) => void) | undefined;
    mocks.updateWorkingDir.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectOlder = reject;
        }),
    );
    const olderActivation = applyPendingSessionWorkspaceActivation("session-1");
    await vi.waitFor(() => expect(rejectOlder).toBeTypeOf("function"));
    mocks.canonicalizeAuthorizedWorkspaceDirectory.mockResolvedValue({
      path: "/repo-wt",
    });

    const newerSetCwd = dispatchCommand(
      "folders",
      { action: "set_cwd", session_id: "session-1", path: "/repo-wt" },
      ctx,
    );
    await vi.waitFor(() =>
      expect(getPendingSessionWorkspaceActivation("session-1")).toMatchObject({
        path: "/repo-wt",
      }),
    );
    rejectOlder?.(new Error("older activation failed"));

    await expect(olderActivation).rejects.toThrow("older activation failed");
    await expect(newerSetCwd).rejects.toThrow("older activation failed");
    expect(getPendingSessionWorkspaceActivation("session-1")).toMatchObject({
      path: "/repo-wt",
    });
    expect(
      useChatSessionStore
        .getState()
        .getSession("session-1")
        ?.workspaceAttachments?.some(
          (attachment) => attachment.path === "/repo-wt",
        ),
    ).toBe(true);
    expect(
      useChatSessionStore.getState().activeWorkspaceBySession["session-1"],
    ).toMatchObject({ path: "/repo-wt" });
  });

  it("set-cwd queues safely while the chat is running", async () => {
    mockSessionFound({ workingDir: "/repo" });
    useChatStore.getState().setChatState("session-1", "streaming");
    mocks.canonicalizeAuthorizedWorkspaceDirectory.mockResolvedValue({
      path: "/repo-wt",
    });
    mocks.getGitState.mockResolvedValue({
      isGitRepo: true,
      currentBranch: "feature",
      dirtyFileCount: 0,
      incomingCommitCount: 0,
      worktrees: [],
      isWorktree: true,
      mainWorktreePath: "/repo",
      localBranches: ["main", "feature"],
    });

    await expect(
      dispatchCommand(
        "folders",
        { action: "set_cwd", session_id: "session-1", path: "/repo-wt" },
        ctx,
      ),
    ).resolves.toMatchObject({ status: "pending" });
    expect(mocks.updateWorkingDir).not.toHaveBeenCalled();
    expect(getPendingSessionWorkspaceActivation("session-1")).toMatchObject({
      path: "/repo-wt",
    });
  });
});

describe("projects", () => {
  describe("set_startup_mode", () => {
    const mainWorkspace = {
      id: "ws-main",
      path: "/projects/repo",
      kind: "git-main-worktree" as const,
      source: "selected" as const,
      branch: "main",
      usedByAgent: false,
      startupMode: "none" as const,
      repositoryPath: "/projects/repo",
      worktreePath: "/projects/repo",
    };
    const docsWorkspace = {
      id: "ws-docs",
      path: "/projects/docs",
      kind: "non-git-directory" as const,
      source: "selected" as const,
      branch: null,
      usedByAgent: false,
      startupMode: "none" as const,
    };

    it("rejects branch/worktree mode when the project has no Git workspaces", async () => {
      const project = makeProject({
        id: "p-1",
        workingDirs: [docsWorkspace.path],
        projectWorkspaces: [docsWorkspace],
      });
      useProjectStore.setState({
        projects: [project],
        hasFetchedProjects: true,
      });
      mocks.listProjects.mockResolvedValue([project]);
      mocks.getGitState.mockResolvedValue({
        isGitRepo: false,
        currentBranch: null,
        dirtyFileCount: 0,
        incomingCommitCount: 0,
        worktrees: [],
        isWorktree: false,
        mainWorktreePath: null,
        localBranches: [],
      });

      await expectCommandError(
        dispatchCommand(
          "projects",
          { action: "set_startup_mode", project_id: "p-1", mode: "worktree" },
          ctx,
        ),
        "invalid_args",
      );
      expect(mocks.updateProject).not.toHaveBeenCalled();
    });

    it("does not overwrite a project whose folders change during Git inspection", async () => {
      const project = makeProject({
        id: "p-1",
        workingDirs: [mainWorkspace.path],
        projectWorkspaces: [mainWorkspace],
      });
      useProjectStore.setState({
        projects: [project],
        hasFetchedProjects: true,
      });
      mocks.listProjects.mockResolvedValue([project]);
      mocks.getGitState.mockImplementationOnce(async () => {
        useProjectStore.setState({
          projects: [
            makeProject({
              id: "p-1",
              workingDirs: [mainWorkspace.path, docsWorkspace.path],
              projectWorkspaces: [mainWorkspace, docsWorkspace],
            }),
          ],
        });
        return {
          isGitRepo: true,
          currentBranch: "main",
          dirtyFileCount: 0,
          incomingCommitCount: 0,
          worktrees: [],
          isWorktree: false,
          mainWorktreePath: mainWorkspace.path,
          localBranches: ["main"],
        };
      });

      await expectCommandError(
        dispatchCommand(
          "projects",
          { action: "set_startup_mode", project_id: "p-1", mode: "worktree" },
          ctx,
        ),
        "internal_error",
      );
      expect(mocks.updateProject).not.toHaveBeenCalled();
    });
  });
});

describe("agents", () => {
  it("create stores an offered effort and fast mode on the persona", async () => {
    seedModelRows("codex-acp", CODEX_ROWS);
    mocks.createPersona.mockResolvedValue({
      id: "/agents/planner.md",
      displayName: "Planner",
      systemPrompt: "Plan migrations",
      isBuiltin: false,
      writable: true,
    });

    const result = await dispatchCommand(
      "agents",
      {
        action: "create",
        name: "Planner",
        system_prompt: "Plan migrations",
        provider: "codex-acp",
        model: "gpt-5.6-sol",
        effort: "xhigh",
        fast_mode: true,
      },
      ctx,
    );

    expect(mocks.createPersona).toHaveBeenCalledWith({
      displayName: "Planner",
      systemPrompt: "Plan migrations",
      provider: "codex-acp",
      modelProviderId: "codex-acp",
      model: "gpt-5.6-sol",
      effort: "xhigh",
      fastMode: true,
    });
    expect(result).toEqual({ agent_id: "/agents/planner.md" });
  });

  it("create takes a model by an alias that info models leaves out", async () => {
    seedModelRows("claude-acp", [
      {
        id: "claude-opus-5-6",
        name: "Opus 5.6",
        efforts: [{ id: "high", name: "High" }],
      },
      {
        id: "opus[1m]",
        name: "Opus 5.6",
        aliasOf: "claude-opus-5-6",
        efforts: [{ id: "high", name: "High" }],
      },
    ]);
    mocks.createPersona.mockResolvedValue({
      id: "/agents/planner.md",
      displayName: "Planner",
      systemPrompt: "Plan migrations",
      isBuiltin: false,
      writable: true,
    });

    const listed = (await dispatchCommand(
      "info",
      { action: "list_models", harness_id: "claude-acp" },
      ctx,
    )) as { harnesses: Array<{ models: Array<{ model_id: string }> }> };
    expect(listed.harnesses[0]?.models.map((model) => model.model_id)).toEqual([
      "claude-opus-5-6",
    ]);

    // The effort makes it check the id against what the harness lists.
    const result = await dispatchCommand(
      "agents",
      {
        action: "create",
        name: "Planner",
        system_prompt: "Plan migrations",
        provider: "claude-acp",
        model: "opus[1m]",
        effort: "high",
      },
      ctx,
    );

    expect(mocks.createPersona).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "claude-acp",
        model: "opus[1m]",
        effort: "high",
      }),
    );
    expect(result).toEqual({ agent_id: "/agents/planner.md" });
  });
});

describe("skills", () => {
  it("list scopes project skills to the given project's working dirs", async () => {
    const project = makeProject({ id: "p-1", workingDirs: ["/projects/one"] });
    useProjectStore.setState({
      projects: [project],
      hasFetchedProjects: true,
    });
    mocks.listProjects.mockResolvedValue([project]);

    await dispatchCommand("skills", { action: "list", project_id: "p-1" }, ctx);
    expect(mocks.listSkills).toHaveBeenCalledWith(["/projects/one"]);
  });
});

describe("info", () => {
  it("list_models reports a harness that manages its model outside the app as empty with a warning", async () => {
    // amp-acp's catalog entry has supportsModelList: false, so it exposes no
    // model list; the hint surfaces through `warning` instead of an error.
    mocks.discoverAcpProviders.mockResolvedValue([
      { id: "claude-acp", label: "Claude Code" },
      { id: "amp-acp", label: "Amp" },
    ]);
    mocks.readinessFromReport.mockReturnValue(
      new Map([
        ["claude-acp", "ready"],
        ["amp-acp", "ready"],
      ]),
    );

    const result = await dispatchCommand(
      "info",
      { action: "list_models", harness_id: "amp-acp" },
      ctx,
    );

    expect(result).toEqual({
      harnesses: [
        {
          harness_id: "amp-acp",
          models: [],
          allowance: { state: "unknown", resets_at: null },
          warning: "Use the Amp CLI to configure the model.",
        },
      ],
    });
  });

  it("list_models shows one row per model, as the model picker does, while create still takes an alias", async () => {
    seedModelRows("claude-acp", [
      { id: "claude-opus-5-6", name: "Opus 5.6" },
      { id: "opus[1m]", name: "Opus 5.6", aliasOf: "claude-opus-5-6" },
      { id: "opus", name: "Opus 5.6", aliasOf: "opus[1m]" },
      { id: "default", name: "Opus 5.6" },
      { id: "claude-fable-5-2[1m]", name: "Fable 5.2", opensOnModel: true },
      { id: "fable", name: "Fable 5.2", aliasOf: "claude-fable-5-2[1m]" },
      // Nothing listed stands for this alias, so it is the model's only row.
      { id: "haiku", name: "Haiku 5.5", aliasOf: "claude-haiku-5-5" },
    ]);

    const result = (await dispatchCommand(
      "info",
      { action: "list_models", harness_id: "claude-acp" },
      ctx,
    )) as { harnesses: Array<{ models: Array<{ model_id: string }> }> };

    expect(result.harnesses[0]?.models.map((model) => model.model_id)).toEqual([
      "claude-opus-5-6",
      "claude-fable-5-2[1m]",
      "haiku",
    ]);

    await dispatchCommand(
      "sessions",
      { action: "create", prompt: "hello", model_id: "opus[1m]" },
      ctx,
    );
    expect(mocks.acpCreateSession).toHaveBeenCalledWith(
      "claude-acp",
      "/resolved/cwd",
      expect.objectContaining({ modelId: "opus[1m]" }),
    );
  });

  it("list_harnesses says which ready harness has spent its allowance and until when", async () => {
    mocks.getNewChatAccountSelection.mockImplementation(
      async (providerId: string) =>
        providerId === "codex-acp"
          ? {
              state: "wait",
              accountId: "account-2",
              nextReset: 1_900_000_000_000,
              resetTokensAvailable: false,
            }
          : { state: "ready", accountId: "account-1" },
    );

    const result = await dispatchCommand(
      "info",
      { action: "list_harnesses" },
      ctx,
    );

    expect(result).toEqual({
      harnesses: [
        {
          harness_id: "claude-acp",
          name: "Claude Code",
          is_default: true,
          status: "ready",
          allowance: { state: "available", resets_at: null },
        },
        {
          harness_id: "codex-acp",
          name: "Codex",
          is_default: false,
          status: "ready",
          allowance: {
            state: "spent",
            resets_at: new Date(1_900_000_000_000).toISOString(),
          },
        },
      ],
    });
  });
});
