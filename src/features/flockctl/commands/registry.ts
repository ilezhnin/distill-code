import type { ZodError } from "zod/v4";

import { archiveProjectCommand } from "./impl/archiveProject";
import { archiveSessionCommand } from "./impl/archiveSession";
import { configureSessionCommand } from "./impl/configureSession";
import { stopSessionCommand } from "./impl/stopSession";
import { attachSessionFolderCommand } from "./impl/attachSessionFolder";
import { clearGoalCommand } from "./impl/clearGoal";
import { createCronCommand } from "./impl/createCron";
import { createLoopCommand } from "./impl/createLoop";
import { detachSessionFolderCommand } from "./impl/detachSessionFolder";
import { getCronCommand } from "./impl/getCron";
import { getGoalCommand } from "./impl/getGoal";
import { getPluginCommand } from "./impl/getPlugin";
import { listCronRunsCommand } from "./impl/listCronRuns";
import { listCronsCommand } from "./impl/listCrons";
import { listLoopsCommand } from "./impl/listLoops";
import { listPluginsCommand } from "./impl/listPlugins";
import { listSessionFoldersCommand } from "./impl/listSessionFolders";
import { pauseCronCommand } from "./impl/pauseCron";
import { pauseGoalCommand } from "./impl/pauseGoal";
import { pauseLoopCommand } from "./impl/pauseLoop";
import { replaceSessionFolderCommand } from "./impl/replaceSessionFolder";
import { resumeCronCommand } from "./impl/resumeCron";
import { resumeGoalCommand } from "./impl/resumeGoal";
import { resumeLoopCommand } from "./impl/resumeLoop";
import { runCronCommand } from "./impl/runCron";
import { setGoalCommand } from "./impl/setGoal";
import { setSessionFolderCwdCommand } from "./impl/setSessionFolderCwd";
import { stopCronCommand } from "./impl/stopCron";
import { stopLoopCommand } from "./impl/stopLoop";
import { clearSessionProjectCommand } from "./impl/clearSessionProject";
import { createAgentCommand } from "./impl/createAgent";
import { createProjectCommand } from "./impl/createProject";
import { createSessionCommand } from "./impl/createSession";
import { createSkillCommand } from "./impl/createSkill";
import { forkSessionCommand } from "./impl/forkSession";
import { getContextCommand } from "./impl/getContext";
import { getProjectCommand } from "./impl/getProject";
import { getSessionCommand } from "./impl/getSession";
import { getSkillCommand } from "./impl/getSkill";
import { listAgentsCommand } from "./impl/listAgents";
import { listHarnessesCommand } from "./impl/listHarnesses";
import { listJobsCommand } from "./impl/listJobs";
import { listModelsCommand } from "./impl/listModels";
import { listProjectsCommand } from "./impl/listProjects";
import { listSessionsCommand } from "./impl/listSessions";
import { listSkillsCommand } from "./impl/listSkills";
import { amendWaveStepCommand } from "./impl/amendWaveStep";
import { restartWaveStepCommand } from "./impl/restartWaveStep";
import { validateWaveCommand } from "./impl/validateWave";
import { cancelWaveCommand } from "./impl/cancelWave";
import { getRoadmapCommand } from "./impl/getRoadmap";
import { getWaveCommand } from "./impl/getWave";
import { listWavesCommand } from "./impl/listWaves";
import { skipWaveStepCommand } from "./impl/skipWaveStep";
import { steerWaveCommand } from "./impl/steerWave";
import { moveSessionCommand } from "./impl/moveSession";
import { openSessionCommand } from "./impl/openSession";
import { renameSessionCommand } from "./impl/renameSession";
import { reportJobCommand } from "./impl/reportJob";
import { sendSessionCommand } from "./impl/sendSession";
import { setProjectStartupModeCommand } from "./impl/setProjectStartupMode";
import { commandBridgeTimeoutMs } from "./timeouts";
import { CommandError, type CommandContext, type ToolGroup } from "./types";

/**
 * The flockctl command surface: one group per domain, dispatching on an
 * `action` discriminator. Each action keeps its own schema. Bridge timeouts
 * are pushed to the broker as each group's per-action maximum (lifecycle.ts
 * groupTimeoutsMs), so at runtime the timeout granularity is per group; the
 * per-action bridgeTimeoutMs is the input to that max (plus dispatch's
 * test-only deadline fallback below). The flockctl CLI's noun/verb surface
 * mirrors these groups/actions via src-tauri/crates/flockctl/cli-surface.json,
 * which is generated from this registry's `cli` metadata
 * (`pnpm generate:flockctl-contract`) and asserted fresh on both sides.
 *
 * `cli.noun` is the CLI's (singular) noun for the group; `cli.about` is the
 * noun's one-line entry in `flockctl --help`'s command list; verbs default to
 * the action names, with `cli.verbs` (verb → action) for the cases where the
 * CLI spelling diverges.
 */
export const ALL_TOOL_GROUPS = {
  sessions: {
    description:
      "Manage the user's chat sessions: create (fire-and-forget, on any " +
      "installed agent harness), send, open, list, get, rename, move, " +
      "clear project, fork, archive, stop, configure.",
    cli: {
      noun: "session",
      about:
        "Manage chat sessions: create, send, open, list, get, rename, move, clear project, fork, archive, stop, configure",
      verbs: {
        create: "create",
        send: "send",
        open: "open",
        list: "list",
        get: "get",
        rename: "rename",
        move: "move",
        "clear-project": "clear_project",
        fork: "fork",
        archive: "archive",
        stop: "stop",
        configure: "configure",
      },
    },
    actions: {
      create: createSessionCommand,
      send: sendSessionCommand,
      open: openSessionCommand,
      list: listSessionsCommand,
      get: getSessionCommand,
      rename: renameSessionCommand,
      move: moveSessionCommand,
      clear_project: clearSessionProjectCommand,
      fork: forkSessionCommand,
      archive: archiveSessionCommand,
      stop: stopSessionCommand,
      configure: configureSessionCommand,
    },
  },
  folders: {
    description:
      "Manage folders attached to chat sessions: attach, detach, replace, set cwd, list.",
    cli: {
      noun: "folder",
      about:
        "Manage attached chat folders: attach, detach, replace, set cwd, list",
      verbs: {
        attach: "attach",
        detach: "detach",
        replace: "replace",
        "set-cwd": "set_cwd",
        list: "list",
      },
    },
    actions: {
      attach: attachSessionFolderCommand,
      detach: detachSessionFolderCommand,
      replace: replaceSessionFolderCommand,
      set_cwd: setSessionFolderCwdCommand,
      list: listSessionFoldersCommand,
    },
  },
  projects: {
    description:
      "Manage the user's projects: create, list, get, set startup mode, archive.",
    cli: {
      noun: "project",
      about: "Manage projects: create, list, get, set startup mode, archive",
      verbs: {
        create: "create",
        list: "list",
        get: "get",
        "set-startup-mode": "set_startup_mode",
        archive: "archive",
      },
    },
    actions: {
      create: createProjectCommand,
      list: listProjectsCommand,
      get: getProjectCommand,
      set_startup_mode: setProjectStartupModeCommand,
      archive: archiveProjectCommand,
    },
  },
  agents: {
    description: "Manage the user's agents (personas): create, list.",
    cli: { noun: "agent", about: "Manage agents (personas): create, list" },
    actions: {
      create: createAgentCommand,
      list: listAgentsCommand,
    },
  },
  skills: {
    description: "Manage the user's skills: create, list, get.",
    cli: { noun: "skill", about: "Manage skills: create, list, get" },
    actions: {
      create: createSkillCommand,
      list: listSkillsCommand,
      get: getSkillCommand,
    },
  },
  plugins: {
    description:
      "Read-only view of the plugins installed in Flock: list, get. " +
      "Plugins are installed, switched and removed in the app's Settings.",
    cli: {
      noun: "plugin",
      about: "Look up installed plugins: list, get",
    },
    actions: {
      list: listPluginsCommand,
      get: getPluginCommand,
    },
  },
  waves: {
    description:
      "Inspect and steer the conductor's waves: list, get, cancel, steer the " +
      "running executors, amend or skip a pending step, read the roadmap.",
    cli: {
      noun: "wave",
      about:
        "Inspect and steer the conductor's waves: list, get, cancel, steer, amend, skip, roadmap",
      verbs: {
        list: "list",
        get: "get",
        cancel: "cancel",
        steer: "steer",
        amend: "amend",
        skip: "skip",
        restart: "restart",
        validate: "validate",
        roadmap: "roadmap",
      },
    },
    actions: {
      list: listWavesCommand,
      get: getWaveCommand,
      cancel: cancelWaveCommand,
      steer: steerWaveCommand,
      amend: amendWaveStepCommand,
      skip: skipWaveStepCommand,
      restart: restartWaveStepCommand,
      validate: validateWaveCommand,
      roadmap: getRoadmapCommand,
    },
  },
  jobs: {
    description:
      "The long-running jobs flock-monitor runs for sessions: list them; " +
      "report is how flock-monitor tells the app a job started, runs or ended.",
    cli: {
      noun: "job",
      about:
        "List the jobs flock-monitor runs for sessions (report is flock-monitor's own)",
    },
    actions: {
      list: listJobsCommand,
      report: reportJobCommand,
    },
  },
  cron: {
    description:
      "Built-in scheduled jobs (cron expressions, intervals, one-shot) that run " +
      "shell commands with zero tokens or LLM prompts, displayed in the Jobs timeline.",
    cli: {
      noun: "cron",
      about:
        "Manage built-in Flock cron schedules: create, list, get, pause, resume, stop, run, runs",
      verbs: {
        create: "create",
        list: "list",
        get: "get",
        pause: "pause",
        resume: "resume",
        stop: "stop",
        run: "run",
        runs: "runs",
      },
    },
    actions: {
      create: createCronCommand,
      list: listCronsCommand,
      get: getCronCommand,
      pause: pauseCronCommand,
      resume: resumeCronCommand,
      stop: stopCronCommand,
      run: runCronCommand,
      runs: listCronRunsCommand,
    },
  },
  loops: {
    description:
      "In-chat repeating /loop schedules on a session or its descendants.",
    cli: {
      noun: "loop",
      about:
        "Manage in-chat /loop schedules: create, list, pause, resume, stop",
      verbs: {
        create: "create",
        list: "list",
        pause: "pause",
        resume: "resume",
        stop: "stop",
      },
    },
    actions: {
      create: createLoopCommand,
      list: listLoopsCommand,
      pause: pauseLoopCommand,
      resume: resumeLoopCommand,
      stop: stopLoopCommand,
    },
  },
  goals: {
    description:
      "Autonomous multi-turn /goal objectives on a session or its descendants.",
    cli: {
      noun: "goal",
      about:
        "Manage autonomous /goal objectives: set, status, pause, resume, clear",
      verbs: {
        set: "set",
        status: "status",
        pause: "pause",
        resume: "resume",
        clear: "clear",
      },
    },
    actions: {
      set: setGoalCommand,
      status: getGoalCommand,
      pause: pauseGoalCommand,
      resume: resumeGoalCommand,
      clear: clearGoalCommand,
    },
  },
  info: {
    description:
      "Read-only app information: installed agent harnesses, available " +
      "models, and the current app context.",
    cli: {
      noun: "info",
      about:
        "Look up installed harnesses, available models, and the app context",
      verbs: {
        harnesses: "list_harnesses",
        models: "list_models",
        context: "get_context",
      },
    },
    actions: {
      list_harnesses: listHarnessesCommand,
      list_models: listModelsCommand,
      get_context: getContextCommand,
    },
  },
} as const satisfies Record<string, ToolGroup>;

export const TOOL_GROUPS: Record<string, ToolGroup> = ALL_TOOL_GROUPS;

function formatZodError(error: ZodError): string {
  const parts = error.issues.map((issue) =>
    issue.path.length > 0
      ? `${issue.path.map(String).join(".")}: ${issue.message}`
      : issue.message,
  );
  return parts.join("; ") || error.message;
}

type MutationPolicy =
  | "operator"
  | "subtree"
  | "descendant"
  | "spawn"
  | "text"
  | "report"
  | "wave"
  | "automation"
  | "cron";

export const mutationPolicy: Readonly<Record<string, MutationPolicy>> = {
  "skills.create": "operator",
  "agents.create": "operator",
  "projects.archive": "operator",
  "projects.create": "operator",
  "projects.set_startup_mode": "operator",
  "folders.attach": "operator",
  "folders.detach": "operator",
  "folders.replace": "operator",
  "folders.set_cwd": "operator",
  "sessions.open": "operator",
  "sessions.move": "operator",
  "sessions.clear_project": "operator",
  "sessions.rename": "subtree",
  "sessions.configure": "subtree",
  "sessions.archive": "descendant",
  "sessions.stop": "descendant",
  "sessions.send": "text",
  "sessions.create": "spawn",
  "sessions.fork": "spawn",
  "jobs.report": "report",
  "waves.cancel": "wave",
  "waves.steer": "wave",
  "waves.amend": "wave",
  "waves.skip": "wave",
  "waves.restart": "wave",
  "cron.create": "cron",
  "cron.run": "cron",
  "cron.resume": "cron",
  "cron.pause": "cron",
  "cron.stop": "cron",
  "goals.set": "automation",
  "goals.clear": "automation",
  "goals.pause": "automation",
  "goals.resume": "automation",
  "loops.create": "automation",
  "loops.pause": "automation",
  "loops.resume": "automation",
  "loops.stop": "automation",
};

function deny(message: string): never {
  throw new CommandError("session_not_allowed", message);
}

async function authorize(
  key: string,
  args: Record<string, unknown>,
  ctx: CommandContext,
) {
  const policy = mutationPolicy[key];
  if (!policy) deny("This action has no authorization policy.");
  if (ctx.principal?.kind === "operator" || ctx.principal?.kind === "internal")
    return;
  if (ctx.principal?.kind !== "agent") deny("Missing session identity.");
  const actor = ctx.principal.sessionId;
  if (
    policy === "operator" ||
    args.computer_use === "on" ||
    args.computer_use === true ||
    (key === "cron.create" && args.command !== undefined)
  ) {
    deny("Only the operator can perform this action.");
  }
  if (policy === "report" && args.session_id !== actor)
    deny("A monitor can report only for its own session.");
  if (policy === "text") {
    if (!args.session_id) deny("A target session is required.");
    if (args.startup_name !== undefined)
      deny("Only the operator can change workspace startup settings.");
    if (
      (args.from === "flock-monitor" ||
        String(args.delivery_id).startsWith("distill-monitor-")) &&
      args.session_id !== actor
    ) {
      deny(
        "Monitor output may only return to the owning session. Refresh its grant.",
      );
    }
  }
  if (
    policy === "subtree" ||
    policy === "descendant" ||
    policy === "spawn" ||
    policy === "automation"
  ) {
    const { isInSessionTree } = await import("./runtime/spawnGate");
    const target =
      (policy === "spawn" && key === "sessions.create"
        ? args.parent_session_id
        : args.session_id) ?? actor;
    if (
      typeof target !== "string" ||
      (policy === "descendant" && target === actor) ||
      !isInSessionTree(target, actor)
    ) {
      deny(
        "Only the calling session and its authorized descendants are in scope. Send a request with flockctl session send.",
      );
    }
  }
  // The wave and cron handlers resolve prefixes to live records under the same principal.
}

/** External events always need a pending Rust request. */
export async function dispatchBrokerCommand(
  name: string,
  rawArgs: unknown,
  ctx: CommandContext,
) {
  if (
    !ctx?.viaBroker ||
    !ctx.requestId ||
    !ctx.recheck ||
    !ctx.principal ||
    ctx.principal.kind === "internal"
  ) {
    throw new CommandError(
      "unauthorized",
      "Missing authenticated broker request.",
    );
  }
  return dispatch(name, rawArgs, ctx);
}

/** App entry for deep links and memory review. Never used by the broker. */
export async function dispatchCommand(
  name: string,
  rawArgs: unknown,
  ctx: CommandContext,
) {
  if (ctx?.viaBroker) return dispatchBrokerCommand(name, rawArgs, ctx);
  if (ctx && Object.keys(ctx).length === 0)
    return dispatch(name, rawArgs, { principal: { kind: "internal" } });
  return dispatch(name, rawArgs, ctx);
}

async function dispatch(
  name: string,
  rawArgs: unknown,
  ctx: CommandContext,
): Promise<unknown> {
  // Guard with Object.hasOwn before indexing: TOOL_GROUPS and each actions map
  // are plain objects, so prototype keys ("__proto__", "constructor", ...)
  // would otherwise resolve to inherited members and bypass the unknown check.
  if (!Object.hasOwn(TOOL_GROUPS, name)) {
    throw new CommandError("unknown_command", `No tool "${name}"`);
  }
  const group: ToolGroup = TOOL_GROUPS[name as keyof typeof TOOL_GROUPS];
  // The Rust broker rejects non-object args (400) and defaults a missing
  // `args` key to {}, so null only reaches dispatch from direct callers;
  // coalesce so action-only calls still parse.
  if (
    rawArgs != null &&
    (typeof rawArgs !== "object" || Array.isArray(rawArgs))
  ) {
    throw new CommandError("invalid_args", "Arguments must be an object");
  }
  const { action, ...actionArgs } = (rawArgs ?? {}) as Record<string, unknown>;
  if (typeof action !== "string" || !Object.hasOwn(group.actions, action)) {
    throw new CommandError(
      "unknown_action",
      `Tool "${name}" requires "action" to be one of: ${Object.keys(
        group.actions,
      ).join(", ")}`,
    );
  }
  const command = group.actions[action];

  const parsed = command.schema.safeParse(actionArgs);
  if (!parsed.success) {
    throw new CommandError("invalid_args", formatZodError(parsed.error));
  }
  const principal = ctx?.principal;
  const internal =
    principal?.kind === "internal" &&
    !ctx.viaBroker &&
    name === "sessions" &&
    (action === "open" || action === "create");
  if (
    !principal ||
    !(
      internal ||
      (principal.kind === "operator" && Object.keys(principal).length === 1) ||
      (principal.kind === "agent" &&
        typeof principal.sessionId === "string" &&
        principal.sessionId.trim() &&
        Object.keys(principal).length === 2)
    )
  ) {
    throw new CommandError(
      "unauthorized",
      "Missing authenticated principal. Refresh the session.",
    );
  }
  const deadline =
    ctx.deadlineMs ?? Date.now() + commandBridgeTimeoutMs(command);
  const enrichedCtx: CommandContext = {
    ...ctx,
    principal,
    deadlineMs: deadline,
    actor: principal.kind === "agent" ? principal.sessionId : undefined,
    fromAgent: principal.kind === "agent",
  };
  const recheck = async () => {
    await ctx.recheck?.();
    if (command.effect !== "read")
      await authorize(`${name}.${action}`, parsed.data, enrichedCtx);
    if (Date.now() > deadline)
      throw new CommandError(
        "timed_out",
        "The request expired before execution.",
      );
  };
  enrichedCtx.recheck = recheck;
  await recheck();
  if (command.precheck) {
    await command.precheck(parsed.data);
    await recheck();
  }
  return command.execute(parsed.data, enrichedCtx);
}
