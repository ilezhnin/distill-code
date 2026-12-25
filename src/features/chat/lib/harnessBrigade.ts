/**
 * Projection of in-harness subagents onto brigade chips.
 *
 * Claude Code (`Task`/`Agent`), Ultracode workflows, Goose (`delegate` +
 * `load <task-id>`) and Codex (`spawn_agent`/`wait_agent`/…) all run their
 * subagents *inside* the host turn: there is no session, no graph node and
 * nothing to stop. What the turn shows of them is a sequence of tool calls,
 * already classified by `subagentToolCalls.ts`. Of most harnesses the host
 * finds the agents and keeps a chat for each (`ChatSession.harnessAgent`);
 * the chips made here stand in for the rest.
 *
 * This module turns one assistant turn's content into ephemeral entries that
 * the reusable brigade chip can render. It is pure: no stores, no graph
 * writes, no session creation — the same content always yields the same
 * entries.
 */

import { isWorkingStatus } from "@/features/conductor/brigadeActivity";
import { isCodexCollaborationInput } from "@/shared/api/acpToolCallIdentity";
import type { RunStatus } from "@/features/conductor/types";
import type {
  MessageContent,
  ToolCallStatus,
  ToolRequestContent,
  ToolResponseContent,
} from "@/shared/types/messages";

import {
  findDelegateRequestForTask,
  getCodexSubagentActivity,
  getSubagentToolCallInfo,
  type SubagentToolCallInfo,
} from "./subagentToolCalls";

/** One in-harness subagent, as far as this turn's tool calls reveal it. */
export interface HarnessBrigadeEntry {
  /**
   * Stable identity across re-renders: the original tool-call id or the
   * Codex thread id. Follow-up events retain the same identity.
   */
  key: string;
  /**
   * Chip label: the harness-provided agent name, else the task description,
   * else the Goose task id. Absent when the harness named nothing at all —
   * the UI supplies a localized fallback.
   */
  name?: string;
  /** Plain-language task, when the tool call carried one. */
  label?: string;
  /**
   * The agent the harness named: a configured agent, a Goose source, or
   * only a kind such as `fork`. Six subagents of one kind share it, which
   * is why the chip leads with the task and shows this beside it.
   */
  agentName?: string;
  /** When the call that started the subagent began, for its running time. */
  startedAt?: number;
  /** What the subagent spent, when its result says. */
  usage?: HarnessSubagentUsage;
  /** The harness's own ids of who the entry stands for, when calls name them. */
  agentIds?: readonly string[];
  /** Stage-0 contract #4 status. */
  status: RunStatus;
  /**
   * The most recent tool call driving this entry — the card a chip click
   * expands and scrolls to. Always a call from the projected content.
   */
  latestToolCallId: string;
}

/** What a finished subagent reports having spent. Any part may be absent. */
export interface HarnessSubagentUsage {
  tokens?: number;
  toolUses?: number;
  durationMs?: number;
}

/**
 * The usage a subagent's result ends with. Claude Code closes an agent's
 * answer with a `<usage>` block, written as tags
 * (`<subagent_tokens>105405</subagent_tokens>`) or as lines
 * (`total_tokens: 105405`); both are read, and a result without one is
 * nothing to show.
 */
export function subagentUsageFromResult(
  result: string | undefined,
): HarnessSubagentUsage | undefined {
  if (!result) return undefined;
  const start = result.lastIndexOf("<usage>");
  if (start < 0) return undefined;
  const end = result.indexOf("</usage>", start);
  const block = result.slice(start, end < 0 ? undefined : end);
  const read = (names: string): number | undefined => {
    const match = new RegExp(`(?:${names})\\W{0,3}(\\d{1,12})`).exec(block);
    return match ? Number(match[1]) : undefined;
  };
  const tokens = read("subagent_tokens|total_tokens");
  const toolUses = read("tool_uses");
  const durationMs = read("duration_ms");
  if (
    tokens === undefined &&
    toolUses === undefined &&
    durationMs === undefined
  )
    return undefined;
  return {
    ...(tokens !== undefined ? { tokens } : {}),
    ...(toolUses !== undefined ? { toolUses } : {}),
    ...(durationMs !== undefined ? { durationMs } : {}),
  };
}

export interface HarnessBrigadeInput {
  /** One assistant turn's content (or one agent-work slice of it). */
  content: readonly MessageContent[];
  /**
   * Whether the turn is over. Entries still non-terminal at that point are
   * terminalized as `cancelled`: nobody is going to report on them.
   */
  turnFinished: boolean;
  /**
   * Transcript consulted only to link a Goose `load <task-id>` back to the
   * `delegate` that announced the id. Defaults to the projected content
   * itself, which is where the pair virtually always lives.
   */
  messages?: ReadonlyArray<{ content: readonly MessageContent[] }>;
}

/** Shared empty result so idle turns keep a stable array identity. */
export const NO_HARNESS_BRIGADE: readonly HarnessBrigadeEntry[] = Object.freeze(
  [],
);

/**
 * Tools that *start* a subagent. Everything else classified by
 * `getSubagentToolCallInfo` (await, peek, cancel, message, follow-up) acts on
 * a subagent that already exists.
 */
const SPAWN_TOOL_NAMES: ReadonlySet<string> = new Set([
  "delegate",
  "Task",
  "Agent",
  "spawn_agent",
  "invoke_subagent",
  "run_workflow",
]);

function isSubagentSpawnCall(
  toolName: string | undefined,
  info: SubagentToolCallInfo,
): boolean {
  if (!toolName) return false;
  if (SPAWN_TOOL_NAMES.has(toolName)) return true;
  return toolName === "swarm" && info.activity === "delegating";
}

/** Stage-0 contract #4: the fixed tool-status → run-status mapping. */
const RUN_STATUS_BY_TOOL_STATUS: Record<ToolCallStatus, RunStatus> = {
  pending: "running",
  in_progress: "running",
  completed: "completed",
  failed: "failed",
  stopped: "cancelled",
};

interface DraftEntry {
  key: string;
  agentName?: string;
  label?: string;
  taskId?: string;
  startedAt?: number;
  usage?: HarnessSubagentUsage;
  agentIds?: readonly string[];
  status: RunStatus;
  latestToolCallId: string;
}

function runStatusForCall(
  request: ToolRequestContent,
  response: ToolResponseContent | undefined,
): RunStatus {
  // A response is the ground truth the tool card itself trusts; the request
  // status is what we have while the call is still open.
  if (response) return response.isError ? "failed" : "completed";
  return RUN_STATUS_BY_TOOL_STATUS[request.status] ?? "running";
}

function firstNonEmpty(
  ...values: Array<string | undefined>
): string | undefined {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) return trimmed;
  }
  return undefined;
}

/** Every subagent name a single call speaks about, in call order. */
function callAgentNames(info: SubagentToolCallInfo): string[] {
  if (info.agentNames?.length) return info.agentNames;
  return info.agentName ? [info.agentName] : [];
}

/** The most recently created entry that carries this agent name. */
function findEntryByAgentName(
  drafts: ReadonlyMap<string, DraftEntry>,
  agentName: string,
): DraftEntry | undefined {
  let match: DraftEntry | undefined;
  for (const draft of drafts.values()) {
    if (draft.agentName === agentName) match = draft;
  }
  return match;
}

function upsert(
  drafts: Map<string, DraftEntry>,
  key: string,
  seed: {
    agentName?: string;
    label?: string;
    taskId?: string;
    startedAt?: number;
    usage?: HarnessSubagentUsage;
    agentIds?: readonly string[];
  },
  status: RunStatus,
  toolCallId: string,
): void {
  const existing = drafts.get(key);
  if (existing) {
    // Facts already recovered from the spawn are never discarded by a
    // follow-up call that happens to know less.
    existing.agentName ??= seed.agentName;
    existing.label ??= seed.label;
    existing.taskId ??= seed.taskId;
    existing.agentIds ??= seed.agentIds;
    // The subagent started with its first call; what it spent is in
    // whichever result came last.
    existing.startedAt ??= seed.startedAt;
    existing.usage = seed.usage ?? existing.usage;
    existing.status = status;
    existing.latestToolCallId = toolCallId;
    return;
  }
  drafts.set(key, {
    key,
    ...(seed.agentName ? { agentName: seed.agentName } : {}),
    ...(seed.label ? { label: seed.label } : {}),
    ...(seed.taskId ? { taskId: seed.taskId } : {}),
    ...(seed.startedAt !== undefined ? { startedAt: seed.startedAt } : {}),
    ...(seed.usage ? { usage: seed.usage } : {}),
    ...(seed.agentIds ? { agentIds: seed.agentIds } : {}),
    status,
    latestToolCallId: toolCallId,
  });
}

/**
 * Project one assistant turn's content onto ephemeral brigade entries.
 *
 * Entries come back in spawn order. The status of an entry is the status of
 * the most recent call that touched it, which is what makes a Goose
 * `delegate` → `load <task-id>` pair read as one subagent whose chip follows
 * the await rather than freezing at the delegate's own result.
 */
export function selectHarnessBrigade(
  input: HarnessBrigadeInput,
): readonly HarnessBrigadeEntry[] {
  const { content, turnFinished } = input;

  const responsesById = new Map<string, ToolResponseContent>();
  for (const block of content) {
    if (block.type === "toolResponse" && !responsesById.has(block.id)) {
      responsesById.set(block.id, block);
    }
  }

  const linkageMessages = input.messages ?? [{ content }];
  const drafts = new Map<string, DraftEntry>();

  for (const block of content) {
    if (block.type !== "toolRequest") continue;
    // Claude acknowledges the delivery, not the recipient's execution.
    // It can even be addressed to the parent or a whole team.
    if (block.toolName === "SendMessage") continue;
    const activity = getCodexSubagentActivity(block.toolName, block.arguments);
    if (activity) {
      // A successful ACP tool response acknowledges the event. The event's
      // kind tells us what happened to the subagent itself.
      const key = `codex:${activity.threadId}`;
      if (activity.kind === "interacted") continue;
      const previous = drafts.get(key);
      const status = {
        started: "running",
        completed: "completed",
        interrupted: "cancelled",
      } as const;
      if (
        previous &&
        activity.kind === "started" &&
        previous.status !== "running"
      ) {
        previous.startedAt = block.startedAt;
      }
      upsert(
        drafts,
        key,
        {
          agentName: activity.agentName,
          label: block.subagentTaskLabel ?? activity.label,
          startedAt: activity.kind === "started" ? block.startedAt : undefined,
          agentIds: [activity.threadId],
        },
        status[activity.kind],
        block.id,
      );
      continue;
    }
    const info = getSubagentToolCallInfo({
      toolName: block.toolName,
      arguments: block.arguments,
    });
    if (!info) continue;

    const response = responsesById.get(block.id);
    const status = runStatusForCall(block, response);
    const label = firstNonEmpty(info.label, block.subagentTaskLabel);
    const timing = {
      ...(block.startedAt !== undefined ? { startedAt: block.startedAt } : {}),
      usage: subagentUsageFromResult(response?.result),
    };

    if (isCodexCollaborationInput(block.arguments)) {
      // A completed spawn acknowledges delivery. Activity events report
      // the child's outcome. A wait or message never starts another child.
      if (info.activity === "delegating") {
        for (const thread of block.arguments.receiverThreadIds) {
          const key = `codex:${thread}`;
          const existing = drafts.get(key);
          if (existing && block.toolName === "spawn_agent") {
            existing.label ??= label;
            continue;
          }
          upsert(
            drafts,
            key,
            {
              agentName: block.subagentAgentName,
              label,
              agentIds: [thread],
              ...timing,
            },
            status === "completed" ? "running" : status,
            block.id,
          );
        }
      }
      continue;
    }

    // Goose await/peek/cancel: the task id points back at the delegate that
    // announced it, and that delegate's request id is the entry identity.
    if (info.taskId) {
      const delegate = findDelegateRequestForTask(linkageMessages, info.taskId);
      const delegateInfo = delegate
        ? getSubagentToolCallInfo({
            toolName: delegate.toolName,
            arguments: delegate.arguments,
          })
        : undefined;
      upsert(
        drafts,
        delegate?.id ?? block.id,
        {
          agentName: firstNonEmpty(
            delegateInfo?.agentName,
            block.subagentAgentName,
          ),
          label: firstNonEmpty(label, delegateInfo?.label),
          taskId: info.taskId,
          ...timing,
        },
        status,
        block.id,
      );
      continue;
    }

    const agentNames = callAgentNames(info);

    if (isSubagentSpawnCall(block.toolName, info)) {
      upsert(
        drafts,
        block.id,
        {
          agentName: firstNonEmpty(agentNames[0], block.subagentAgentName),
          label,
          ...timing,
        },
        status,
        block.id,
      );
      continue;
    }

    // Read-only swarm/subagent inspection calls (`swarm status/models`,
    // `manage_subagents list`) do not represent a subagent worker of their own.
    if (
      info.activity === "checking" &&
      (block.toolName === "swarm" || block.toolName === "manage_subagents")
    ) {
      continue;
    }

    // A follow-up call on an existing agent (Codex `wait_agent`,
    // `followup_task`, `close_agent`, Antigravity UUID-addressed
    // `send_message` / `manage_subagents`, …). It updates the spawn entry it
    // names and only mints an entry of its own when this turn never saw the spawn.
    if (agentNames.length === 0) {
      const resolvedName = block.subagentAgentName;
      // A message to nobody this transcript started goes the other way: a
      // subagent reports to the agent that started it.
      if (info.activity === "messaging" && !resolvedName) continue;
      const matched = resolvedName
        ? findEntryByAgentName(drafts, resolvedName)
        : undefined;
      upsert(
        drafts,
        matched?.key ?? block.id,
        {
          agentName: resolvedName,
          label,
          agentIds: info.agentIds,
          ...timing,
        },
        status,
        block.id,
      );
      continue;
    }
    for (const agentName of agentNames) {
      const matched = findEntryByAgentName(drafts, agentName);
      const key = matched
        ? matched.key
        : agentNames.length > 1
          ? `${block.id}:${agentName}`
          : block.id;
      upsert(drafts, key, { agentName, label, ...timing }, status, block.id);
    }
  }

  if (drafts.size === 0) return NO_HARNESS_BRIGADE;

  const entries: HarnessBrigadeEntry[] = [];
  for (const draft of drafts.values()) {
    const name = firstNonEmpty(draft.agentName, draft.label, draft.taskId);
    // Contract #4: a turn cannot end with a subagent still pending. Whatever
    // the harness left open, the operator will never hear back about.
    const status =
      turnFinished && isWorkingStatus(draft.status)
        ? "cancelled"
        : draft.status;
    entries.push({
      key: draft.key,
      ...(name ? { name } : {}),
      ...(draft.label ? { label: draft.label } : {}),
      ...(draft.agentName ? { agentName: draft.agentName } : {}),
      ...(draft.startedAt !== undefined ? { startedAt: draft.startedAt } : {}),
      ...(draft.usage ? { usage: draft.usage } : {}),
      ...(draft.agentIds ? { agentIds: draft.agentIds } : {}),
      status,
      latestToolCallId: draft.latestToolCallId,
    });
  }
  return entries;
}
