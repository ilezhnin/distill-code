/**
 * The spawn ACL for the flockctl path (P42).
 *
 * `flockctl session create` / `session fork` create sessions programmatically.
 * The CLI sends an `actor` on the call envelope when the harness exports
 * AGENT_SESSION_ID into the session's shell, and this gate then runs the
 * same check `spawnConductorChildSession` runs.
 *
 * Semantics, deliberately conservative:
 * - No actor → the operator's own terminal, a deep link, or an app-internal
 *   dispatch. Allowed: the ACL constrains agents, not the person. Logged to
 *   the app log so the reading is auditable (see below for why it is the
 *   common case).
 * - Actor that resolves to no conductor-graph node → an ordinary chat's
 *   session. Treated as the operator acting through that chat (allowed) —
 *   the same reading `sessionSpawnPolicyPrompt` gives a personaless chat.
 * - Actor that resolves to a node → enforced exactly like the in-app
 *   chokepoint: role + persona override → `checkSpawnAllowed`, refusal
 *   posted into the actor's own transcript first (D5), then a CommandError.
 *
 * Who is calling: the built-in agent host never exports AGENT_SESSION_ID —
 * it runs one bridge process per harness, serving every session of that
 * harness, so a process-level env var cannot carry a per-session id. What
 * it does export is FLOCK_AGENT_SHELL, which says the call comes from an
 * agent's shell and not which one. Such a call must prove its session with
 * `--session-token`, the token the app preamble gives every session that
 * may start others (`sessionToken.ts`): the session it proves is the
 * actor. Without the proof the call is refused — naming a session with
 * `--parent-session-id` is a claim, and naming none is not the operator.
 * Before, a worker that may start nobody did either and was obeyed (11-14).
 *
 * A call that carries no agent-shell mark is the operator's own terminal
 * or an app-internal dispatch and needs no token: there a named parent is
 * the actor, and no parent is the operator.
 *
 * The proof is a guardrail, not a security boundary: an agent has a shell
 * and can read another session's token from its transcript, or unset the
 * variable. It ends the bypass by one flag, which is the one that happened.
 *
 * `session create` hangs the new session under `--parent-session-id`, so a
 * chat that starts sessions to do part of its work gets them as its
 * children — the same link the conductor's own spawns record.
 */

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
import { resetPersonaHandoff } from "@/shared/api/acpPersonaHandoff";
import { logRendererEvent } from "@/shared/api/rendererLog";
import { createSystemNotificationMessage } from "@/shared/types/messages";

import { sessionTokensAvailable, verifySessionToken } from "../../sessionToken";
import { CommandError } from "../types";

/**
 * Records an anonymous spawn in the app log (`flock.log`, the same channel
 * the renderer's other diagnostics use). The reading — anonymous is the
 * operator — is a product decision; the log line makes it visible that a
 * session was started without any attributable caller, which with the
 * built-in host is every flockctl spawn.
 */
export function logAnonymousFlockctlSpawn(args: {
  verb: "create" | "fork";
  targetLayer: RoleLayer;
  targetPersonaName?: string;
}): void {
  const target = args.targetPersonaName
    ? `${args.targetLayer} (agent "${args.targetPersonaName}")`
    : args.targetLayer;
  void logRendererEvent(
    "info",
    `[flockctl] session ${args.verb} carried no actor (the agent host does not export AGENT_SESSION_ID); treating the call as the operator and allowing a ${target} session without a spawn ACL check`,
  );
}

/** The actor's graph node, when the actor names a registered agent session. */
export function actorNode(
  actor: string | null | undefined,
): SessionNode | undefined {
  if (!actor) return undefined;
  return useConductorGraphStore.getState().getNode(actor);
}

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

/**
 * Enforces the spawn ACL for one flockctl-created session. Resolves the
 * actor, and when it is a registered agent session, refuses layers outside
 * its effective ACL — posting the refusal into the actor's transcript before
 * throwing, so no caller can turn it into a silent failure (D5). An
 * anonymous call is allowed as the operator and logged.
 */
export function enforceFlockctlSpawnAcl(args: {
  actor: string | null | undefined;
  /** The spawning verb, named in the anonymous-call log line. */
  verb: "create" | "fork";
  targetLayer: RoleLayer;
  /** Persona the new session will run, when the call named one. */
  targetPersona?: Persona | null;
}): void {
  if (!args.actor) {
    logAnonymousFlockctlSpawn({
      verb: args.verb,
      targetLayer: args.targetLayer,
      targetPersonaName: args.targetPersona?.displayName,
    });
    return;
  }
  const node = actorNode(args.actor);
  if (!node) return;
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

/**
 * The session a flockctl spawn hangs under: the parent the caller named
 * (`--parent-session-id`, the caller's own id from the app preamble), else the
 * actor the harness exported. Both are claims about the same thing — which
 * session is asking — so a call that carries two different ones is refused
 * rather than resolved in favour of either.
 */
export function resolveFlockctlSpawnParent(args: {
  actor: string | null | undefined;
  parentSessionId: string | null | undefined;
}): string | undefined {
  const actor = args.actor?.trim() || undefined;
  const parent = args.parentSessionId?.trim() || undefined;
  if (actor && parent && actor !== parent) {
    throw new CommandError(
      "invalid_args",
      `--parent-session-id "${parent}" is not the calling session "${actor}"; a session can only start sessions under itself.`,
    );
  }
  return parent ?? actor;
}

/** Who a flockctl spawn is made by, and where the new session hangs. */
export interface FlockctlSpawnCaller {
  /** The session the spawn ACL is checked against; none is the operator. */
  actor: string | undefined;
  /** The session the new one hangs under; none is an independent chat. */
  parentSessionId: string | undefined;
}

export const TOKEN_WHERE =
  "Pass `--session-token` with the token from your app context, where it " +
  "stands beside your session id; a script you started reads it from " +
  "FLOCK_SESSION_TOKEN in its environment.";

export const TOKEN_NOT_THIS_APPS =
  "`--session-token` is not a token this app gave a session. Pass the one from your own app context, unchanged.";

/** How far up the tree a named parent is looked for its starter. */
const MAX_PARENT_DEPTH = 32;

/**
 * Whether `sessionId` is `ancestorId` or was started, at any depth, under
 * it. A session's dispatcher hangs what it starts where the work is: under
 * the session itself, or under an executor that session started.
 */
export function isInSessionTree(
  sessionId: string,
  ancestorId: string,
): boolean {
  const graph = useConductorGraphStore.getState();
  let current: string | null | undefined = sessionId;
  for (let depth = 0; current && depth < MAX_PARENT_DEPTH; depth += 1) {
    if (current === ancestorId) return true;
    current = graph.getNode(current)?.parentSessionId;
  }
  return false;
}
const TOKEN_NONE_FOR_SOME =
  "A session that was told it starts no other sessions has no token and " +
  "may not start one.";

/**
 * Resolves the caller of one flockctl spawn.
 *
 * A valid `--session-token` proves the session the call is made for —
 * by the session itself or by a script it handed the token to — and the
 * new session may hang under it or anywhere in its own tree. A call from
 * an agent's shell without one is refused, whichever session it names. Everything
 * else — the operator's terminal, a harness that exports its own actor, a
 * renderer that cannot make tokens — is read as before.
 */
export async function resolveFlockctlSpawnCaller(args: {
  actor: string | null | undefined;
  fromAgent: boolean | undefined;
  parentSessionId: string | null | undefined;
  sessionToken: string | null | undefined;
}): Promise<FlockctlSpawnCaller> {
  const parent = resolveFlockctlSpawnParent(args);
  const token = args.sessionToken?.trim() || undefined;
  if (token) {
    const proven = await verifySessionToken(token);
    if (!proven) {
      throw new CommandError("spawn_not_allowed", TOKEN_NOT_THIS_APPS);
    }
    if (parent && !isInSessionTree(parent, proven.sessionId)) {
      throw new CommandError(
        "invalid_args",
        `Session "${parent}" is neither the session this token was given to ("${proven.sessionId}") nor one started under it; a session can only start sessions under itself or under its own executors.`,
      );
    }
    return { actor: proven.sessionId, parentSessionId: parent };
  }
  const actor = args.actor?.trim() || undefined;
  if (!args.fromAgent || actor || !(await sessionTokensAvailable())) {
    return { actor: parent, parentSessionId: parent };
  }
  if (parent) {
    // The named chat may be the caller with its context compacted away:
    // its next message carries the context, and so the token, again.
    resetPersonaHandoff(parent);
    throw new CommandError(
      "spawn_not_allowed",
      `This call names session "${parent}" without proving it comes from it. ${TOKEN_WHERE} If you no longer have it, the app sends that context again with the next message your chat receives. ${TOKEN_NONE_FOR_SOME}`,
    );
  }
  throw new CommandError(
    "spawn_not_allowed",
    `This call comes from an agent's shell and does not say which session makes it, so it is not read as the operator's. ${TOKEN_WHERE} Add \`--parent-session-id\` with your session id when the new session takes on part of your work. ${TOKEN_NONE_FOR_SOME}`,
  );
}

/**
 * Who makes a flockctl call that acts on what one session owns: a wave its
 * conductor planned, a session another chat started.
 */
export type FlockctlCaller =
  /** No agent mark: the operator's own terminal, or the app itself. */
  | { kind: "operator" }
  /** A session: proven by its token, or named by its harness's own actor. */
  | { kind: "session"; sessionId: string }
  /** An agent's shell that proved no session. */
  | { kind: "unproven" }
  /** A token this app did not give a session. */
  | { kind: "bad-token" };

/**
 * Reads the caller of an owner-only command the way a spawn's caller is
 * read: a valid `--session-token` proves the session, a harness that exports
 * its own actor names it, and a call with no agent mark is the operator's.
 * The command decides what each caller may do, and words the refusal.
 *
 * The same guardrail as the spawn gate, with the same limit. The mark and
 * the actor come from the CLI, and a token can be read from its session's
 * transcript: this stops an agent that was confused or talked into the
 * call, not a process that sets out to pass as another.
 */
export async function resolveFlockctlCaller(args: {
  actor: string | null | undefined;
  fromAgent: boolean | undefined;
  sessionToken: string | null | undefined;
}): Promise<FlockctlCaller> {
  const token = args.sessionToken?.trim() || undefined;
  if (token) {
    const proven = await verifySessionToken(token);
    return proven
      ? { kind: "session", sessionId: proven.sessionId }
      : { kind: "bad-token" };
  }
  const actor = args.actor?.trim() || undefined;
  if (actor) return { kind: "session", sessionId: actor };
  // Where no session could be told a token, none can be asked for: the call
  // is read as it was before tokens (`sessionTokensAvailable`).
  if (!args.fromAgent || !(await sessionTokensAvailable())) {
    return { kind: "operator" };
  }
  return { kind: "unproven" };
}

/**
 * Downward-subtree authorization for commands that mutate a chat session's
 * automation or settings (`cron`, `loop`, `goal`, `session configure`):
 * - Operator (no agent mark) may act on any session.
 * - An agent proven by `--session-token` may act on its own session or any
 *   descendant started under its subtree (never a parent, sibling, or
 *   unrelated chat).
 * - Outside that subtree, refuses with a message instructing the agent to send
 *   a request via `flockctl session send` explaining why, so the target can
 *   decide or ask the operator.
 */
export async function assertFlockctlCanControlSession(args: {
  ctx: { actor?: string; fromAgent?: boolean };
  sessionToken?: string | null;
  targetSessionId: string;
  actionDescription: string;
}): Promise<{ kind: "operator" } | { kind: "session"; sessionId: string }> {
  const caller = await resolveFlockctlCaller({
    actor: args.ctx.actor,
    fromAgent: args.ctx.fromAgent,
    sessionToken: args.sessionToken,
  });
  if (caller.kind === "operator") {
    return caller;
  }
  if (caller.kind === "bad-token") {
    throw new CommandError("session_not_allowed", TOKEN_NOT_THIS_APPS);
  }
  if (caller.kind === "unproven") {
    throw new CommandError(
      "session_not_allowed",
      `This call comes from an agent's shell and does not prove which session makes it. ${TOKEN_WHERE}`,
    );
  }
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
