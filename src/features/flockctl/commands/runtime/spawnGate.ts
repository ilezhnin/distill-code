import { useAgentStore } from "@/features/agents/stores/agentStore";
import { personaAgentRefs } from "@/shared/lib/agentSpawns";
import type { Persona } from "@/shared/types/agents";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { useChatStore } from "@/features/chat/stores/chatStore";
import { childSessionLink } from "@/features/conductor/childSessionLink";
import { useConductorGraphStore } from "@/features/conductor/conductorGraphStore";
import { checkSpawnAllowed } from "@/features/conductor/spawnAcl";
import type { RoleLayer } from "@/features/conductor/roleCatalog";
import type { SessionNode, SessionRole } from "@/features/conductor/types";
import { NEW_WORK_ON_HOLD_DETAIL } from "@/features/conductor/waveEngine";
import { spawnAclDeniedNoticeText } from "@/features/conductor/waveNotices";
import {
  getWaveEngineState,
  isConductorHeld,
} from "@/features/conductor/waveStore";
import { logRendererEvent } from "@/shared/api/rendererLog";
import { createSystemNotificationMessage } from "@/shared/types/messages";

import type { CommandContext } from "../types";
import { CommandError } from "../types";

/**
 * The layer a fork of `sourceSessionId` lands on: forking a session
 * reproduces a session of the same rank, so the target layer is the source's
 * own role. A source without a node is an ordinary chat and forks as a
 * worker-rank session.
 */
export function forkTargetLayer(sourceSessionId: string): RoleLayer {
  const role: SessionRole | undefined = useConductorGraphStore
    .getState()
    .getNode(sourceSessionId)?.role;
  if (role === "conductor" || role === "orchestrator") return role;
  return "worker";
}

/**
 * The persona a fork of `sourceSessionId` will run: the source node's
 * persona, which the fork inherits with the history. A source without a
 * node or persona forks persona-less.
 */
export function forkTargetPersona(
  sourceSessionId: string,
): Persona | undefined {
  const personaId = useConductorGraphStore
    .getState()
    .getNode(sourceSessionId)?.personaId;
  if (!personaId) return undefined;
  return useAgentStore
    .getState()
    .personas.find((candidate) => candidate.id === personaId);
}

/** Check the verified caller and live role before starting new work. */
export function enforceFlockctlSpawnAcl(args: {
  principal: CommandContext["principal"];
  parentSessionId?: string;
  verb: "create" | "fork";
  targetLayer: RoleLayer;
  /** Persona the new session will run, when the call named one. */
  targetPersona?: Persona | null;
}): void {
  if (
    args.principal?.kind === "internal" &&
    args.verb === "create" &&
    !args.parentSessionId
  )
    return;
  const caller = resolveFlockctlCaller(args);
  const actor =
    caller.kind === "session" ? caller.sessionId : args.parentSessionId;
  if (!actor) {
    const target = args.targetPersona
      ? `${args.targetLayer} (agent "${args.targetPersona.displayName}")`
      : args.targetLayer;
    void logRendererEvent(
      "info",
      "[flockctl] session " +
        args.verb +
        " verified operator started a " +
        target +
        " session",
    );
    return;
  }
  const node = useConductorGraphStore.getState().getNode(actor);
  if (!node) {
    if (!useChatSessionStore.getState().getSession(actor))
      throw new CommandError(
        "spawn_not_allowed",
        "The calling session is unavailable.",
      );
    return;
  }
  // The operator's hold on a conductor covers its whole tree: a session
  // under it is new work, whoever on that tree asks for it.
  const conductorId =
    node.role === "conductor" ? node.sessionId : node.rootConductorId;
  if (isConductorHeld(getWaveEngineState(), conductorId)) {
    throw new CommandError(
      "spawn_not_allowed",
      `New work is on hold in this chat's conductor: ${NEW_WORK_ON_HOLD_DETAIL}`,
    );
  }
  const persona = node.personaId
    ? useAgentStore
        .getState()
        .personas.find((candidate) => candidate.id === node.personaId)
    : undefined;
  const check = checkSpawnAllowed({
    initiatorRole: node.role,
    initiatorPersona: persona,
    targetLayer: args.targetLayer,
    targetAgentRefs: args.targetPersona
      ? personaAgentRefs(args.targetPersona)
      : [],
    targetAgentName: args.targetPersona?.displayName,
  });
  if (check.allowed) return;
  const noticeText = spawnAclDeniedNoticeText({
    initiatorName: node.displayName,
    initiatorLayer: check.initiatorRole,
    targetLayer: check.targetLayer,
    allowedLayers: check.allowedLayers,
    refusal: check.refusal,
    allowedAgents: check.allowedAgents,
    targetAgent: check.targetAgent,
  });
  useChatStore
    .getState()
    .addMessage(
      node.sessionId,
      createSystemNotificationMessage(noticeText, "error"),
    );
  throw new CommandError(
    "spawn_not_allowed",
    check.refusal === "agent"
      ? `This session's named allowlist permits starting: ` +
          `${check.allowedAgents && check.allowedAgents.length > 0 ? check.allowedAgents.join(", ") : "no agents"}. ` +
          `Starting "${check.targetAgent ?? "an unnamed agent"}" was refused by the spawn ACL.`
      : `Sessions on the "${check.initiatorRole}" layer may start: ` +
          `${check.allowedLayers.length > 0 ? check.allowedLayers.join(", ") : "nothing"}. ` +
          `Starting a "${check.targetLayer}"-layer session was refused by the spawn ACL.`,
  );
}

const TOKEN_WHERE =
  "Pass `--session-token` with the token from your app context, where it " +
  "stands beside your session id; a script you started reads it from " +
  "FLOCK_SESSION_TOKEN in its environment.";

/** Validate the whole ancestry, including the part above the claimed ancestor. */
export function isInSessionTree(
  sessionId: string,
  ancestorId: string,
): boolean {
  const graph = useConductorGraphStore.getState();
  const seen = new Set<string>();
  let current: string | null | undefined = sessionId;
  while (current) {
    if (seen.has(current)) return false;
    seen.add(current);
    const node: SessionNode | undefined = graph.getNode(current);
    if (!node) {
      const chat = useChatSessionStore.getState().getSession(current);
      return !!chat && seen.has(ancestorId);
    }
    if (node.sessionId !== current) return false;
    current = node.parentSessionId;
  }
  return seen.has(ancestorId);
}

export type FlockctlCaller =
  | { kind: "operator" }
  | { kind: "session"; sessionId: string };

export function resolveFlockctlCaller(ctx: CommandContext): FlockctlCaller {
  const principal = ctx?.principal;
  if (principal?.kind === "operator") return { kind: "operator" };
  if (principal?.kind === "agent" && principal.sessionId?.trim())
    return { kind: "session", sessionId: principal.sessionId };
  throw new CommandError("unauthorized", TOKEN_WHERE);
}

export async function resolveFlockctlSpawnCaller(
  args: CommandContext & {
    parentSessionId?: string | null;
  },
): Promise<{ parentSessionId: string | undefined }> {
  const parent = args.parentSessionId?.trim() || undefined;
  if (args.principal?.kind === "internal" && !parent && !args.viaBroker)
    return { parentSessionId: undefined };
  const caller = resolveFlockctlCaller(args);
  if (caller.kind === "operator") return { parentSessionId: parent };
  if (parent && !isInSessionTree(parent, caller.sessionId)) {
    throw new CommandError(
      "invalid_args",
      "The parent must be the calling session or its descendant.",
    );
  }
  return { parentSessionId: parent ?? caller.sessionId };
}

/**
 * Downward-subtree authorization for commands that mutate a chat session's
 * automation or settings (`cron`, `loop`, `goal`, `session configure`):
 * - Verified operator may act on any session.
 * - An agent proven by `--session-token` may act on its own session or any
 *   descendant started under its subtree (never a parent, sibling, or
 *   unrelated chat).
 * - Outside that subtree, refuses with a message instructing the agent to send
 *   a request via `flockctl session send` explaining why, so the target can
 *   decide or ask the operator.
 */
export async function assertFlockctlCanControlSession(args: {
  ctx: CommandContext;
  targetSessionId: string;
  actionDescription: string;
}): Promise<{ kind: "operator" } | { kind: "session"; sessionId: string }> {
  await args.ctx.recheck?.();
  const caller = resolveFlockctlCaller(args.ctx);
  if (caller.kind === "operator") return caller;
  if (!isInSessionTree(args.targetSessionId, caller.sessionId)) {
    throw new CommandError(
      "session_not_allowed",
      `Session "${caller.sessionId}" cannot ${args.actionDescription} for session "${args.targetSessionId}": an agent may only change its own session or sessions started under its subtree (never a parent, sibling, or unrelated chat). Send a request to "${args.targetSessionId}" via \`flockctl session send\` explaining why this change is needed so it can decide or ask the operator.`,
    );
  }
  return caller;
}

/**
 * The parent's message the new session was started from: its latest assistant
 * reply, which is the turn running the command. The parent's chat shows the
 * child on that message, and a child with no anchor falls back to the
 * latest one (`brigadeAnchors.ts`).
 */
function spawningMessageId(parentSessionId: string): string | undefined {
  const messages =
    useChatStore.getState().messagesBySession[parentSessionId] ?? [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role === "user") return undefined;
    if (message?.role === "assistant") return message.id;
  }
  return undefined;
}

/**
 * Registers a flockctl-created session under the session that started it, by
 * the same rule every in-app spawn follows (`childSessionLink`): it is drawn
 * under that chat in the sidebar instead of as a chat of its own, the chat
 * shows it on the message that started it, and its result is delivered back
 * to the chat when its turn ends (`publishGroups.ts`). The parent may be an
 * ordinary chat with no node of its own. Sessions created with no parent stay
 * unregistered — they are the operator's own chats.
 */
export function registerFlockctlChildNode(args: {
  parentSessionId: string | null | undefined;
  sessionId: string;
  role: RoleLayer;
  harnessId: string;
  displayName: string;
  /** The child's own project, when it has one; the parent's otherwise. */
  projectId?: string;
  modelId?: string;
  effort?: string;
  fast?: boolean;
  personaId?: string;
  task?: string;
}): void {
  const parentSessionId = args.parentSessionId?.trim();
  if (!parentSessionId || parentSessionId === args.sessionId) return;
  const parentSession = useChatSessionStore
    .getState()
    .getSession(parentSessionId);
  const link = childSessionLink(parentSessionId, [
    parentSession?.clientSessionId,
  ]);
  const anchorMessageId = spawningMessageId(parentSessionId);
  useConductorGraphStore.getState().registerNode({
    sessionId: args.sessionId,
    projectId:
      args.projectId ??
      parentSession?.projectId ??
      link.parentNode?.projectId ??
      "",
    role: args.role,
    managedBy: "agent-cli",
    parentSessionId: link.parentSessionId,
    rootConductorId: link.rootConductorId,
    runId: crypto.randomUUID(),
    harnessId: args.harnessId,
    ...(args.modelId ? { modelId: args.modelId } : {}),
    ...(args.effort ? { effort: args.effort } : {}),
    ...(args.fast !== undefined ? { fast: args.fast } : {}),
    displayName: args.displayName,
    personaId: args.personaId,
    status: "starting",
    task: args.task,
    createdAt: Date.now(),
    ...(anchorMessageId ? { anchorMessageId } : {}),
  });
}
