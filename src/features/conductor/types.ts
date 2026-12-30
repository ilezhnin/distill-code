export type SessionRole =
  | "conductor"
  | "orchestrator"
  | "worker"
  | "plain-chat";

/**
 * Which machine owns a session node's lifecycle.
 *
 * - `ui` — spawned/registered by the current UI heuristics (also the migration
 *   default for graphs persisted before this field existed).
 * - `wave` — owned by the wave engine; only these nodes are driven by it.
 * - `agent-cli` — registered from outside the UI (flockctl).
 * - `harness` — run by a harness inside another chat's session. Never in the
 *   graph: see `agentNodeStore`.
 */
export type SessionManagedBy = "ui" | "wave" | "agent-cli" | "harness";

export type RunStatus =
  | "starting"
  | "running"
  | "waiting"
  | "completed"
  | "failed"
  | "cancelled"
  | "stopped";

export interface SessionNode {
  sessionId: string;
  projectId: string;
  role: SessionRole;
  managedBy: SessionManagedBy;
  parentSessionId: string | null;
  rootConductorId: string | null;
  runId: string | null;
  harnessId: string;
  modelProviderId?: string;
  modelId?: string;
  /**
   * The reasoning effort and fast mode the node was spawned to run at, beside
   * `modelId` and never inside it. Absent on nodes recorded before the two
   * were separate choices, whose `modelId` may still carry the effort; readers
   * split that at read time and the record itself is left as written.
   */
  effort?: string;
  fast?: boolean;
  displayName: string;
  icon?: string;
  personaId?: string;
  roleId?: string;
  status: RunStatus;
  task?: string;
  createdAt?: number;
  /**
   * First transition into a terminal run status, stamped by `patchNode`.
   * With `createdAt` it is the run's wall-clock duration — the fact wave
   * telemetry records and nothing else was keeping.
   */
  finishedAt?: number;
  anchorMessageId?: string;
  /**
   * The calls that led to an agent a harness runs, nearest first: the one that
   * started it, then those that started the agents above it. Its chip goes on
   * the message that made one of them.
   */
  anchorToolCallIds?: readonly string[];
  /** What its harness calls an agent a harness runs, where a call names it. */
  harnessAgentId?: string;
  /**
   * The app asked this executor for the report block it ended a turn
   * without. Asked once per run, so the mark outlives a restart.
   */
  reportNudged?: boolean;
  /** Wave that produced this node. Set only for `managedBy: "wave"` children. */
  waveId?: string;
  /** Zero-based index of the wave step this node executes. */
  stepIndex?: number;
  /**
   * What this agent may spend before the app stops it (P49).
   *
   * Until this existed the only brake on a wave was the operator noticing.
   * A step that started looping cost whatever it cost, and the operator found
   * out from the bill. Whichever ceiling is reached first ends the run, and
   * the run says why in its report rather than simply stopping.
   */
  budget?: NodeBudget;
  /**
   * When this agent is expected to report upwards.
   *
   * `on-completion` is the protocol as built: one report, at the end.
   * `on-milestone` asks for an interim report at each meaningful step, for
   * long-running work whose parent should not wait blind. `on-request` means
   * it reports only when asked — the poke, or a parent that comes looking.
   */
  reportPolicy?: ReportPolicy;
  /**
   * The root request this agent's work belongs to, carried down the tree.
   *
   * The graph already links a node to its parent and to its conductor; this
   * is the identifier that stays the same across a revision, so the work of
   * one operator request can be counted as one thing however many waves it
   * took.
   */
  taskId?: string;
  /**
   * True once the parent has taken the operator's intervention into account.
   *
   * The operator can stop, steer or answer a child directly. Its parent finds
   * out from the report, and until it has said so, "the operator intervened"
   * is a fact about the child that nothing above it has acted on.
   */
  parentAcknowledged?: boolean;
  /**
   * Why this agent was stopped or cancelled, when the app knows: the
   * operator's stop, a blocked sibling, a stalled wave, a budget ceiling, or
   * a restart that ended the process under it. A worker shown as "cancelled"
   * with no reason was the operator's blind spot; this is the one line that
   * answers it, and the digest carries it too. For an agent a harness runs it
   * is what the provider answered when the agent failed.
   */
  stopReason?: string;
  /**
   * True when the startup reconcile ended this node: the process that ran
   * it died, and nothing it did is known. The wave engine reads this to
   * resume the step once in a new session, which is not a retry of a failed
   * step — the step never failed, the app went down under it.
   */
  interruptedByRestart?: boolean;
  /**
   * The session that took this node's wave step over after a restart. The
   * node stays in the graph (the operator can still open its chat), but the
   * wave engine no longer reads it as the step's executor.
   */
  supersededBySessionId?: string;
}

export interface NodeBudget {
  /** Dollars, when the provider prices its tokens. */
  usd?: number;
  /** Total tokens across this agent's run. */
  tokens?: number;
  /** Wall-clock minutes since the agent was registered. */
  minutes?: number;
}

export type ReportPolicy = "on-completion" | "on-milestone" | "on-request";

export interface StructuredReport {
  runId: string;
  /**
   * `completed`/`failed`/`cancelled` mirror the run's own terminal outcomes.
   * `blocked` is different in kind: it is the worker's *claim*, made in its
   * report fence, that the step could not be done at all — a missing input, a
   * contradiction in the instructions, something only the operator can
   * resolve — and that no result was produced or invented. It never comes
   * from a run status; only the report parser writes it.
   */
  status: "completed" | "failed" | "cancelled" | "blocked";
  summary: string;
  /**
   * Why a `blocked` report is blocked, in the worker's own words. Present
   * exactly when `status` is `"blocked"`: the parser synthesizes a stand-in
   * when the worker forgot one, so a blocked report can always say why.
   */
  reason?: string;
  decisions: string[];
  artifacts: Array<{ label: string; path?: string; url?: string }>;
  risks: string[];
  needsOperator: boolean;
  nextSuggestedTask: string | null;
  publishedToParent?: boolean;
  operatorIntervened?: boolean;
  /**
   * True when the app wrote this report itself because the run ended without
   * a word of its own — "The agent was cancelled." and its siblings. It is a
   * stand-in for the digest, never evidence that the step reported: the wave
   * engine's "did anyone report at all?" must not count it.
   */
  synthesized?: boolean;
  /**
   * True when this report was read from the report block the executor sent,
   * not from the last words of a run that ended without one. Absent
   * otherwise, and on every report stored before the app recorded it. Only
   * such a report lets a worker's chat be archived while its wave is live.
   */
  fromReportBlock?: boolean;
}

export const DEFAULT_ORCHESTRATOR_NAME = "Atlas";

/** App measurements are independent of worker claims. Checked includes missing. */
export interface WaveArtifactFacts {
  checked: number;
  missing: readonly string[];
  unknown?: readonly string[];
  excluded?: readonly string[];
  source?: "native";
}
