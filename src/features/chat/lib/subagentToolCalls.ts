/**
 * Harness-agnostic classification of subagent tool calls.
 *
 * Each harness represents "spawn/await a subagent" as an ordinary tool call
 * whose real meaning rides in metadata or the tool name:
 *
 * - Goose: `delegate` (spawn, sync or async) and `load` with a task-id
 *   `source` (await/peek/cancel a background subagent). `load` with a named
 *   source (recipe/skill) is NOT a subagent run.
 * - Claude Code: `Task` / `Agent`, and `SendMessage` to an agent.
 * - Codex: collaboration lifecycle tools such as `spawn_agent`,
 *   `followup_task`, and `wait_agent`, paired with thread activity.
 * - Google Antigravity: `invoke_subagent`, `swarm`, `manage_subagents`,
 *   `send_message` (PascalCase `Recipient`/`Message`), and `run_workflow`.
 *
 * Tool names arrive on `ToolRequestContent.toolName` (extracted from `_meta`
 * at the ACP edge by `getToolCallIdentity`). Titles are server-authored and
 * sometimes LLM-rewritten, so classification never keys off the title.
 */

import {
  CODEX_SUBAGENT_ACTIVITY,
  isCodexCollaborationInput,
} from "@/shared/api/acpToolCallIdentity";
import type { MessageContent } from "@/shared/types/messages";

export type SubagentActivity =
  | "delegating"
  | "messaging"
  | "waiting"
  | "checking"
  | "cancelling"
  | "interrupting";

export interface SubagentToolCallInfo {
  activity: SubagentActivity;
  /** Short human label: the task description or message, when provided. */
  label?: string;
  /** Named delegate source or collaboration target, when exactly one is known. */
  agentName?: string;
  /** Collaboration targets when an operation truthfully applies to several. */
  agentNames?: string[];
  /** The harness's own ids of the targets, when the call names them by id. */
  agentIds?: string[];
  /** Source-only Goose delegates run the configured task owned by the source. */
  sourceDefinesTask?: boolean;
  /** Background-task id (e.g. `20260807_72`) for await/peek/cancel. */
  taskId?: string;
}

/** Background-task ids look like `20260807_72`. */
const GOOSE_TASK_ID_PATTERN = /^\d{8}_\w+$/;

/** Standard UUID v4/generic pattern (never display raw UUIDs as human agent names). */
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value.trim());
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Match the task id as a whole token: ids share prefixes (`20260807_7` is a
 * prefix of `20260807_72`), so a raw substring check could attribute a task
 * to the wrong delegate. Reject matches followed by another word character.
 */
function mentionsTaskId(text: string, taskId: string): boolean {
  return new RegExp(`${escapeRegExp(taskId)}(?!\\w)`).test(text);
}

function toolResponseMentionsTask(
  block: Extract<MessageContent, { type: "toolResponse" }>,
  taskId: string,
): boolean {
  if (mentionsTaskId(block.result, taskId)) return true;
  if (block.structuredContent !== undefined) {
    try {
      return mentionsTaskId(JSON.stringify(block.structuredContent), taskId);
    } catch {
      return false;
    }
  }
  return false;
}

/** Context recovered from the delegate that spawned an async Goose task. */
export interface ResolvedSubagentContext {
  subagentAgentName?: string;
  subagentTaskLabel?: string;
  /** The named Goose source owns a configured task when no instructions were supplied. */
  subagentTaskIsConfigured?: boolean;
}

/** Pair a lifecycle event or a follow-up call with the delegated task. */
export function resolveSubagentContext(
  toolName: string | undefined,
  args: Record<string, unknown>,
  messages: ReadonlyArray<{ content: readonly MessageContent[] }>,
): ResolvedSubagentContext | undefined {
  const activity = getCodexSubagentActivity(toolName, args);
  const threadId =
    activity?.kind === "started"
      ? activity.threadId
      : isCodexCollaborationInput(args) && args.receiverThreadIds.length === 1
        ? args.receiverThreadIds[0]
        : undefined;
  if (threadId) {
    // Codex reports the task on a collaboration call and the human name
    // on an activity event. Join by thread even for agents with equal names.
    let name = activity?.agentName;
    let task = stringArg(args, "prompt");
    for (let m = messages.length - 1; m >= 0 && (!name || !task); m--) {
      const content = messages[m].content;
      for (let i = content.length - 1; i >= 0 && (!name || !task); i--) {
        const block = content[i];
        if (block.type !== "toolRequest") continue;
        const prior = getCodexSubagentActivity(block.toolName, block.arguments);
        if (prior?.threadId === threadId) name ??= prior.agentName;
        if (
          (block.toolName === "spawn_agent" ||
            block.toolName === "followup_task" ||
            block.toolName === "send_input") &&
          isCodexCollaborationInput(block.arguments) &&
          block.arguments.receiverThreadIds.includes(threadId)
        ) {
          task ??= stringArg(block.arguments, "prompt");
        }
      }
    }
    return {
      ...(name ? { subagentAgentName: name } : {}),
      ...(task ? { subagentTaskLabel: truncateLabel(task) } : {}),
    };
  }
  if (toolName === "load") {
    const source = stringArg(args, "source")?.trim();
    if (!source || !GOOSE_TASK_ID_PATTERN.test(source)) return undefined;
    return resolveDelegateContextForTask(messages, source);
  }
  if (toolName === "send_message") {
    const recipient = stringArg(args, "Recipient")?.trim();
    if (!recipient || !isUuid(recipient)) return undefined;
    return resolveAntigravitySubagentContext(messages, recipient);
  }
  if (toolName === "manage_subagents") {
    const ids = stringArrayArg(args, "ConversationIds");
    if (!ids || ids.length !== 1 || !isUuid(ids[0])) return undefined;
    return resolveAntigravitySubagentContext(messages, ids[0]);
  }
  return undefined;
}

function findInvokeSubagentRequestForConversation(
  messages: ReadonlyArray<{ content: readonly MessageContent[] }>,
  conversationId: string,
): Extract<MessageContent, { type: "toolRequest" }> | undefined {
  const matchingResponseIds = new Set<string>();
  for (let m = messages.length - 1; m >= 0; m -= 1) {
    const content = messages[m].content;
    for (let b = content.length - 1; b >= 0; b -= 1) {
      const block = content[b];
      if (
        block.type === "toolResponse" &&
        toolResponseMentionsTask(block, conversationId)
      ) {
        matchingResponseIds.add(block.id);
      } else if (
        block.type === "toolRequest" &&
        block.toolName === "invoke_subagent" &&
        matchingResponseIds.has(block.id)
      ) {
        return block;
      }
    }
  }
  return undefined;
}

function resolveAntigravitySubagentContext(
  messages: ReadonlyArray<{ content: readonly MessageContent[] }>,
  conversationId: string,
): ResolvedSubagentContext | undefined {
  const request = findInvokeSubagentRequestForConversation(
    messages,
    conversationId,
  );
  if (!request) return undefined;
  const agentName =
    stringArg(request.arguments, "Role")?.trim() ??
    stringArg(request.arguments, "TypeName")?.trim();
  const prompt = stringArg(request.arguments, "Prompt");
  const context: ResolvedSubagentContext = {
    ...(agentName ? { subagentAgentName: agentName } : {}),
    ...(prompt ? { subagentTaskLabel: truncateLabel(prompt) } : {}),
  };
  return Object.keys(context).length > 0 ? context : undefined;
}

/**
 * Find the `delegate` request whose response announced a background task id.
 *
 * Walks the transcript backwards so the newest delegate wins, collecting the
 * responses that mention the id and returning the request they belong to.
 */
export function findDelegateRequestForTask(
  messages: ReadonlyArray<{ content: readonly MessageContent[] }>,
  taskId: string,
): Extract<MessageContent, { type: "toolRequest" }> | undefined {
  const matchingResponseIds = new Set<string>();
  for (let m = messages.length - 1; m >= 0; m -= 1) {
    const content = messages[m].content;
    for (let b = content.length - 1; b >= 0; b -= 1) {
      const block = content[b];
      if (
        block.type === "toolResponse" &&
        toolResponseMentionsTask(block, taskId)
      ) {
        matchingResponseIds.add(block.id);
      } else if (
        block.type === "toolRequest" &&
        block.toolName === "delegate" &&
        matchingResponseIds.has(block.id)
      ) {
        return block;
      }
    }
  }
  return undefined;
}

/**
 * Resolve the delegate request whose response announced a background task id.
 * Both identity and task are retained: follow-up activity must not discard
 * facts that were already present in the transcript.
 */
export function resolveDelegateContextForTask(
  messages: ReadonlyArray<{ content: readonly MessageContent[] }>,
  taskId: string,
): ResolvedSubagentContext | undefined {
  const request = findDelegateRequestForTask(messages, taskId);
  if (!request) return undefined;
  const agentName = stringArg(request.arguments, "source")?.trim();
  const taskLabel = stringArg(request.arguments, "instructions");
  const context: ResolvedSubagentContext = {
    ...(agentName ? { subagentAgentName: agentName } : {}),
    ...(taskLabel
      ? { subagentTaskLabel: truncateLabel(taskLabel) }
      : agentName
        ? { subagentTaskIsConfigured: true }
        : {}),
  };
  return Object.keys(context).length > 0 ? context : undefined;
}

const MAX_LABEL_LENGTH = 60;

function truncateLabel(value: string): string {
  const collapsed = value.replace(/\s+/g, " ").trim();
  if (collapsed.length <= MAX_LABEL_LENGTH) return collapsed;
  return `${collapsed.slice(0, MAX_LABEL_LENGTH - 1).trimEnd()}…`;
}

function stringArg(
  args: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = args[key];
  return typeof value === "string" && value.trim().length > 0
    ? value
    : undefined;
}

function stringArrayArg(
  args: Record<string, unknown>,
  key: string,
): string[] | undefined {
  const value = args[key];
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const items: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || item.trim().length === 0) return undefined;
    items.push(item.trim());
  }
  return items;
}

export function getCodexSubagentActivity(
  toolName: string | undefined,
  args: Record<string, unknown>,
) {
  if (toolName !== CODEX_SUBAGENT_ACTIVITY) return undefined;
  const threadId = stringArg(args, "agentThreadId");
  const kind = args.activityKind;
  if (
    !threadId ||
    (kind !== "started" &&
      kind !== "interacted" &&
      kind !== "completed" &&
      kind !== "interrupted")
  )
    return undefined;
  const prompt = stringArg(args, "prompt");
  return {
    kind,
    threadId,
    agentName: stringArg(args, "agentPath")?.split("/").filter(Boolean).at(-1),
    label: prompt && truncateLabel(prompt),
  } as const;
}

export function getSubagentToolCallContext(
  toolName: string | undefined,
  args: Record<string, unknown>,
): ResolvedSubagentContext | undefined {
  const info = getSubagentToolCallInfo({ toolName, arguments: args });
  if (!info) return undefined;
  const context: ResolvedSubagentContext = {
    ...(info.agentName ? { subagentAgentName: info.agentName } : {}),
    ...(info.label ? { subagentTaskLabel: info.label } : {}),
    ...(info.sourceDefinesTask ? { subagentTaskIsConfigured: true } : {}),
  };
  return Object.keys(context).length > 0 ? context : undefined;
}

export function getSubagentToolCallInfo(input: {
  toolName?: string;
  arguments: Record<string, unknown>;
}): SubagentToolCallInfo | undefined {
  const { toolName, arguments: args } = input;
  if (!toolName) return undefined;

  const activity = getCodexSubagentActivity(toolName, args);
  if (activity?.kind === "started") {
    return {
      activity: "delegating",
      agentName: activity.agentName,
      label: activity.label,
    };
  }

  // Goose: delegate spawns a subagent. Keep the agent (source) and the task
  // (instructions) separate so titles can show both: "Delegating to Rivet ·
  // Count markdown files…".
  if (toolName === "delegate") {
    const agentName = stringArg(args, "source");
    const label = stringArg(args, "instructions");
    // A named Goose source owns a configured task even when no inline
    // instructions are present. Unknown task facts remain absent.
    return {
      activity: "delegating",
      ...(agentName ? { agentName: agentName.trim() } : {}),
      ...(label ? { label: truncateLabel(label) } : {}),
      ...(!label && agentName ? { sourceDefinesTask: true } : {}),
    };
  }

  // load(task_id) waits on / peeks at / cancels a background subagent.
  if (toolName === "load") {
    const source = stringArg(args, "source");
    if (!source || !GOOSE_TASK_ID_PATTERN.test(source.trim())) {
      return undefined;
    }
    const activity: SubagentActivity =
      args.cancel === true
        ? "cancelling"
        : args.peek === true
          ? "checking"
          : "waiting";
    return { activity, taskId: source.trim() };
  }

  // Claude addresses a running agent by its assigned name. Several agents
  // can share a role (subagent_type), including the default general-purpose.
  if (toolName === "Task" || toolName === "Agent") {
    const role = stringArg(args, "subagent_type")?.trim();
    const agentName =
      stringArg(args, "name")?.trim() ??
      (role !== "general-purpose" ? role : undefined);
    const label = stringArg(args, "description") ?? stringArg(args, "prompt");
    return {
      activity: "delegating",
      ...(agentName ? { agentName } : {}),
      ...(label ? { label: truncateLabel(label) } : {}),
    };
  }

  if (toolName === "SendMessage") {
    const to = stringArg(args, "to")?.trim();
    const label = stringArg(args, "summary") ?? stringArg(args, "message");
    return {
      activity: "messaging",
      ...(to && to !== "*" && !isUuid(to) && !/^a[\da-f]{6,}$/i.test(to)
        ? { agentName: to }
        : {}),
      ...(label ? { label: truncateLabel(label) } : {}),
    };
  }

  // Codex ACP thread ids are correlation keys. Older adapters used
  // receiverThreadIds for display names instead.
  const receivers = isCodexCollaborationInput(args)
    ? undefined
    : stringArrayArg(args, "receiverThreadIds");
  const receiver = receivers?.length === 1 ? receivers[0] : undefined;
  if (toolName === "spawn_agent") {
    const agentName = stringArg(args, "task_name") ?? receiver;
    const label = stringArg(args, "message") ?? stringArg(args, "prompt");
    return {
      activity: "delegating",
      ...(agentName ? { agentName: agentName.trim() } : {}),
      ...(label ? { label: truncateLabel(label) } : {}),
    };
  }

  // Codex / Antigravity message delivery does not start a turn. Keep it
  // distinct from follow-up delegation while retaining the recipient and
  // message text. Antigravity passes PascalCase `Recipient` (often a UUID,
  // resolved from the transcript instead of shown raw) and `Message`.
  if (toolName === "send_message") {
    const rawRecipient = stringArg(args, "Recipient")?.trim();
    const recipientId =
      rawRecipient && isUuid(rawRecipient) ? rawRecipient : undefined;
    const agentName =
      stringArg(args, "target") ??
      receiver ??
      (recipientId ? undefined : rawRecipient);
    const label =
      stringArg(args, "message") ??
      stringArg(args, "Message") ??
      stringArg(args, "prompt");
    return {
      activity: "messaging",
      ...(agentName ? { agentName: agentName.trim() } : {}),
      ...(recipientId ? { agentIds: [recipientId] } : {}),
      ...(label ? { label: truncateLabel(label) } : {}),
    };
  }

  // Codex input and follow-up calls start work on the target agent.
  if (toolName === "send_input" || toolName === "followup_task") {
    const agentName = stringArg(args, "target") ?? receiver;
    const label = stringArg(args, "message") ?? stringArg(args, "prompt");
    return {
      activity: "delegating",
      ...(agentName ? { agentName: agentName.trim() } : {}),
      ...(label ? { label: truncateLabel(label) } : {}),
    };
  }

  if (toolName === "resume_agent") {
    const agentName =
      stringArg(args, "target") ?? stringArg(args, "id") ?? receiver;
    return {
      activity: "delegating",
      ...(agentName ? { agentName: agentName.trim() } : {}),
    };
  }

  if (toolName === "wait_agent") {
    const agentNames = stringArrayArg(args, "targets") ?? receivers;
    return {
      activity: "waiting",
      ...(agentNames?.length === 1 ? { agentName: agentNames[0] } : {}),
      ...(agentNames && agentNames.length > 1 ? { agentNames } : {}),
    };
  }

  if (toolName === "close_agent") {
    const agentName = stringArg(args, "target") ?? receiver;
    return {
      activity: "cancelling",
      ...(agentName ? { agentName: agentName.trim() } : {}),
    };
  }

  if (toolName === "interrupt_agent") {
    const agentName = stringArg(args, "target") ?? receiver;
    return {
      activity: "interrupting",
      ...(agentName ? { agentName: agentName.trim() } : {}),
    };
  }

  // Google Antigravity: invoke_subagent launches a background subagent.
  if (toolName === "invoke_subagent") {
    const agentName = stringArg(args, "Role") ?? stringArg(args, "TypeName");
    const label = stringArg(args, "Prompt");
    return {
      activity: "delegating",
      ...(agentName ? { agentName: agentName.trim() } : {}),
      ...(label ? { label: truncateLabel(label) } : {}),
    };
  }

  // Google Antigravity: swarm orchestrates named workers on a shared board.
  if (toolName === "swarm") {
    const action = stringArg(args, "action")?.trim().toLowerCase();
    const workerName = stringArg(args, "name")?.trim();
    if (action === "add") {
      const label = stringArg(args, "brief") ?? stringArg(args, "title");
      return {
        activity: "delegating",
        ...(workerName ? { agentName: workerName } : {}),
        ...(label ? { label: truncateLabel(label) } : {}),
      };
    }
    if (action === "kill") {
      return {
        activity: "cancelling",
        ...(workerName ? { agentName: workerName } : {}),
      };
    }
    if (action === "status" || action === "models") {
      return {
        activity: "checking",
        ...(workerName ? { agentName: workerName } : {}),
      };
    }
    return undefined;
  }

  // Google Antigravity: manage_subagents lists or kills direct subagents.
  if (toolName === "manage_subagents") {
    const action = stringArg(args, "Action")?.trim().toLowerCase();
    if (action === "kill_all") {
      return {
        activity: "cancelling",
        agentName: "all subagents",
      };
    }
    if (action === "kill") {
      const ids = stringArrayArg(args, "ConversationIds");
      const humanNames = ids?.filter((id) => !isUuid(id));
      const agentIds = ids?.filter(isUuid);
      return {
        activity: "cancelling",
        ...(humanNames?.length === 1 ? { agentName: humanNames[0] } : {}),
        ...(humanNames && humanNames.length > 1
          ? { agentNames: humanNames }
          : {}),
        ...(agentIds?.length ? { agentIds } : {}),
      };
    }
    if (action === "list" || action === "status") {
      return { activity: "checking" };
    }
    return undefined;
  }

  // Google Antigravity: run_workflow orchestrates parallel/staged agents.
  if (toolName === "run_workflow") {
    const label = stringArg(args, "Description");
    return {
      activity: "delegating",
      agentName: "Workflow",
      ...(label ? { label: truncateLabel(label) } : {}),
    };
  }

  return undefined;
}
