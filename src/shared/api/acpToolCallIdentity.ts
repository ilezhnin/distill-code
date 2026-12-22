import type { SessionUpdate } from "@agentclientprotocol/sdk";
import { isRecord } from "@/shared/lib/isRecord";

export const CODEX_SUBAGENT_ACTIVITY = "codex_subagent_activity";

// ACP v1 sends a collaboration action in the title and thread identities
// in rawInput. A title alone can be any user-defined tool.
const codexActions = new Map([
  ["spawnAgent", "spawn_agent"],
  ["sendInput", "send_input"],
  ["sendMessage", "send_message"],
  ["followupTask", "followup_task"],
  ["resumeAgent", "resume_agent"],
  ["wait", "wait_agent"],
  ["closeAgent", "close_agent"],
  ["interruptAgent", "interrupt_agent"],
  ["listAgents", "list_agents"],
]);

export function isCodexCollaborationInput(input: unknown): input is {
  senderThreadId: string;
  receiverThreadIds: string[];
  agentsStates: Record<string, unknown>;
} {
  return (
    isRecord(input) &&
    typeof input.senderThreadId === "string" &&
    Array.isArray(input.receiverThreadIds) &&
    input.receiverThreadIds.every(
      (id) => typeof id === "string" && id.trim(),
    ) &&
    isRecord(input.agentsStates)
  );
}

export interface ToolCallIdentity {
  toolName?: string;
  extensionName?: string;
}

/** Claude stamps calls made inside an Agent/Task with the launch call id. */
export function getParentToolCallId(update: SessionUpdate): string | undefined {
  const claude = update._meta?.claudeCode;
  if (!isRecord(claude)) return undefined;
  const parent = claude.parentToolUseId;
  return typeof parent === "string" && parent.trim() ? parent : undefined;
}

export function getToolCallIdentity(update: SessionUpdate): ToolCallIdentity {
  if (
    "name" in update &&
    typeof update.name === "string" &&
    update.name.trim()
  ) {
    return { toolName: update.name };
  }
  if (
    "title" in update &&
    typeof update.title === "string" &&
    "rawInput" in update &&
    isCodexCollaborationInput(update.rawInput)
  ) {
    const action = codexActions.get(update.title);
    if (action) return { toolName: action };
  }
  if (!isRecord(update._meta)) {
    return {};
  }

  // Claude Code's ACP adapter stamps the underlying tool name (e.g. "Task"
  // for subagent spawns) under `_meta.claudeCode.toolName`.
  const claudeCode = update._meta.claudeCode;
  if (isRecord(claudeCode) && typeof claudeCode.toolName === "string") {
    return { toolName: claudeCode.toolName };
  }

  // Kimi Code's adapter names no tool. The host names the `Agent` call it
  // saw start a subagent, under `_meta.kimiCode.toolName`, from the CLI's own
  // session record.
  const kimiCode = update._meta.kimiCode;
  if (isRecord(kimiCode) && typeof kimiCode.toolName === "string") {
    return { toolName: kimiCode.toolName };
  }

  // Codex's ACP adapter reports collaboration tools (e.g. "spawn_agent")
  // under `_meta.codex.collaboration.tool`.
  const codex = update._meta.codex;
  if (isRecord(codex)) {
    const collaboration = codex.collaboration;
    if (isRecord(collaboration) && typeof collaboration.tool === "string") {
      return { toolName: collaboration.tool };
    }
  }

  const jetbrains = update._meta.jetbrains;
  if (
    isRecord(jetbrains) &&
    isRecord(jetbrains.air) &&
    jetbrains.air.subagent === true &&
    "rawInput" in update &&
    isRecord(update.rawInput) &&
    typeof update.rawInput.activityKind === "string"
  ) {
    return { toolName: CODEX_SUBAGENT_ACTIVITY };
  }

  return {};
}
