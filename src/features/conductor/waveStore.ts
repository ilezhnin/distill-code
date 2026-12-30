/**
 * Persisted wave-engine state: the waves in flight and the tombstones that keep
 * a plan message from ever being processed twice.
 *
 * It is a sibling localStorage key rather than an extension of the conductor
 * graph, so wave bookkeeping can be cleared, migrated or dropped without
 * touching the graph the whole UI renders from.
 *
 * Every mutation helper is a pure function over the state object; the module
 * keeps one in-memory copy and writes it through to localStorage.
 */

import { z } from "zod";
import type { ScratchAcceptance, ScratchReceipt } from "@/shared/api/hostTypes";
import { isModelPreferenceClassId } from "@/features/agents/lib/modelRanking";

import {
  CONDUCTOR_WAVES_DOCUMENT,
  conductorDocument,
} from "./conductorDocuments";
import type { WaveStepBudget } from "./flockWave";
import { displayPrefix, normalizeArtifacts } from "./orchestratorReport";
import { notePersistFailure } from "./persistHealth";
import { conductorProcessStartedAt } from "./processClock";
import {
  WAVE_PHASES,
  WAVE_STEP_PHASES,
  type WavePhase,
  type WaveState,
  type WaveStepPhase,
  type WaveStepState,
  type WaveVerdictIssue,
} from "./waveEngine";
import type { CompletedWaveStepReport } from "./wavePrompts";
import type { StructuredReport } from "./types";
import {
  ROADMAP_STAGE_STATUSES,
  ROADMAP_STATUSES,
  type ConductorRoadmap,
} from "./flockRoadmap";

export const CONDUCTOR_WAVES_STORAGE_KEY = "flock:conductor-waves";

/**
 * Cap on remembered plan messages. Tombstones are tiny and only grow one entry
 * per conductor plan, but the key must not grow without bound across years of
 * use; the oldest entries fall off first.
 */
export const MAX_WAVE_TOMBSTONES = 500;

/**
 * Cap on remembered per-conductor watermarks.
 *
 * One entry per conductor chat that ever produced a plan, and a deleted chat's
 * entry is never cleaned up, so the record is trimmed like the tombstones are.
 * The oldest watermarks go first, and a conductor whose watermark is gone falls
 * back to the tombstones — the same guard it had before watermarks existed.
 */
export const MAX_WAVE_WATERMARKS = 200;

/** What happened to a plan message the engine has already looked at. */
export type WaveTombstoneOutcome =
  /** The plan was admitted and its wave was created. */
  | "spawned"
  /** The fence was invalid (or refused by the engine); nothing was spawned. */
  | "rejected";

export interface WaveTombstone {
  planMessageId: string;
  conductorSessionId: string;
  outcome: WaveTombstoneOutcome;
  at: number;
}

/**
 * Current schema version.
 *
 * v1 (2a) held only running waves. v2 (3a) adds the closed-loop fields — the
 * lifecycle phase, the root request identity, the revision count, the digest
 * attempt and the carried reports of a revision. v1 payloads are migrated in
 * place rather than discarded: a wave persisted mid-run resumes as `running`
 * with a fresh root identity, which is exactly what it was.
 */
export const WAVE_ENGINE_STATE_VERSION = 2;

const identity = z.string().refine((id) => id.trim().length > 0);
const acceptance = z.strictObject({
  conductorSessionId: identity,
  rootRequestId: identity,
  acceptedWaveId: identity,
  verdictMessageId: identity,
  evidenceClear: z.literal(true),
});
const receipt = acceptance.extend({
  members: z
    .array(z.strictObject({ sessionId: identity, generation: z.uuid() }))
    .min(1)
    .max(1024),
});

// A partially readable outbox could hide a competing decision for the same root.
function scratchOutbox(
  raw: { version?: unknown; waves?: unknown },
  waveCount: number,
) {
  if (
    raw.version !== 2 ||
    !Array.isArray(raw.waves) ||
    raw.waves.length !== waveCount
  )
    return {};
  const parsed = z
    .object({
      pendingScratchChecks: z.array(acceptance).optional(),
      pendingScratchReleases: z.array(receipt).optional(),
    })
    .safeParse(raw);
  if (!parsed.success) {
    console.error("[scratch] Ignoring malformed release records");
    return {};
  }
  return parsed.data;
}

export interface WaveEngineState {
  /** Saved with acceptance, then replaced with the exact native membership before release. */
  pendingScratchChecks?: ScratchAcceptance[];
  pendingScratchReleases?: ScratchReceipt[];
  version: 2;
  /**
   * Waves the engine still has something to do with. Accepted and superseded
   * waves are dropped (the tombstone remains); waves parked on `needsOperator`
   * are kept, because they back the manual retry.
   */
  waves: WaveState[];
  tombstones: WaveTombstone[];
  /**
   * Per conductor, the `created` time of the newest message this engine has
   * already dealt with — a plan it admitted or refused, or a verdict it read.
   *
   * The tombstones are the precise guard; this is the one that survives them.
   * They are capped, and a conductor's own transcript is replayed in full every
   * time its chat is opened, so once the tombstone of an old plan has fallen
   * off the list that plan looks brand new and spawns real executors from a
   * months-old instruction. A plan message older than this mark was, by
   * construction, already behind the engine when the mark was set.
   */
  newestProcessedMessageCreatedAt: Record<string, number>;
  /**
   * The conductors whose new work the operator holds. Nothing new starts
   * for one of them: no wave, no revision, no turn toward its goal and no
   * session under its tree. What is already running finishes. Only the
   * operator sets and lifts it; an instruction to "only finish what is
   * started" used to be a sentence the conductor could ignore (11-14).
   * Absent on a document written before holds existed.
   */
  heldConductors?: string[];
  /**
   * Per conductor, the newest roadmap it published: the goal it pursues on
   * its own, its stages, and the continue turn in flight. Kept here rather
   * than in a document of its own so it rides the same hydration and the same
   * conductor-id remap as the waves it drives.
   */
  roadmaps: Record<string, ConductorRoadmap>;
}

export function emptyWaveEngineState(): WaveEngineState {
  return {
    version: WAVE_ENGINE_STATE_VERSION,
    waves: [],
    tombstones: [],
    newestProcessedMessageCreatedAt: {},
    roadmaps: {},
  };
}

/** A persisted roadmap, keeping only what reads back as one. */
function parseRoadmap(value: unknown): ConductorRoadmap | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<ConductorRoadmap>;
  if (
    typeof raw.conductorSessionId !== "string" ||
    !raw.conductorSessionId ||
    typeof raw.goal !== "string" ||
    !raw.goal ||
    !(ROADMAP_STATUSES as readonly unknown[]).includes(raw.status) ||
    typeof raw.sourceMessageId !== "string"
  ) {
    return null;
  }
  const stages = Array.isArray(raw.stages)
    ? raw.stages.flatMap((stage) => {
        if (!stage || typeof stage !== "object") return [];
        const candidate = stage as Partial<ConductorRoadmap["stages"][number]>;
        if (
          typeof candidate.title !== "string" ||
          !(ROADMAP_STAGE_STATUSES as readonly unknown[]).includes(
            candidate.status,
          )
        )
          return [];
        return [
          {
            title: candidate.title,
            status:
              candidate.status as ConductorRoadmap["stages"][number]["status"],
            evidence: Array.isArray(candidate.evidence)
              ? candidate.evidence.filter(
                  (item): item is string => typeof item === "string",
                )
              : [],
          },
        ];
      })
    : [];
  const turn = raw.continueTurn;
  const continueTurn =
    turn &&
    typeof turn === "object" &&
    typeof turn.attempt === "number" &&
    (turn.phase === "pending" ||
      turn.phase === "dispatching" ||
      turn.phase === "awaiting")
      ? {
          attempt: turn.attempt,
          phase: turn.phase,
          startedAt: typeof turn.startedAt === "number" ? turn.startedAt : 0,
        }
      : undefined;
  return {
    conductorSessionId: raw.conductorSessionId,
    goal: raw.goal,
    status: raw.status as ConductorRoadmap["status"],
    stages,
    ...(typeof raw.note === "string" && raw.note ? { note: raw.note } : {}),
    updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : 0,
    sourceMessageId: raw.sourceMessageId,
    sourceCreatedAt:
      typeof raw.sourceCreatedAt === "number" ? raw.sourceCreatedAt : 0,
    continueTurns:
      typeof raw.continueTurns === "number" &&
      Number.isInteger(raw.continueTurns) &&
      raw.continueTurns >= 0
        ? raw.continueTurns
        : 0,
    ...(continueTurn ? { continueTurn } : {}),
  };
}

function parseRoadmaps(value: unknown): Record<string, ConductorRoadmap> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const roadmaps: Record<string, ConductorRoadmap> = {};
  for (const [conductorSessionId, raw] of Object.entries(
    value as Record<string, unknown>,
  )) {
    const parsed = parseRoadmap(raw);
    if (parsed && parsed.conductorSessionId === conductorSessionId) {
      roadmaps[conductorSessionId] = parsed;
    }
  }
  return roadmaps;
}

/** Replaces one conductor's roadmap. */
export function withRoadmap(
  state: WaveEngineState,
  roadmap: ConductorRoadmap,
): WaveEngineState {
  if (state.roadmaps[roadmap.conductorSessionId] === roadmap) return state;
  return {
    ...state,
    roadmaps: { ...state.roadmaps, [roadmap.conductorSessionId]: roadmap },
  };
}

/**
 * Both guards are derived from the engine's own phase arrays rather than
 * re-listing the members here. A hand-written second schema is what dropped
 * every wave holding a `"failed"` step on reload — the union grew, the guard
 * did not, and a wave that could not be parsed took its live children with it.
 */
function isPhase(value: unknown): value is WaveStepPhase {
  return (WAVE_STEP_PHASES as readonly unknown[]).includes(value);
}

function parseStep(value: unknown): WaveStepState | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<WaveStepState>;
  if (
    typeof raw.stepIndex !== "number" ||
    !Number.isInteger(raw.stepIndex) ||
    raw.stepIndex < 0 ||
    typeof raw.role !== "string" ||
    !raw.role ||
    typeof raw.subtask !== "string" ||
    !raw.subtask ||
    !isPhase(raw.phase)
  ) {
    return null;
  }
  const access =
    raw.access === "all"
      ? ("all" as const)
      : Array.isArray(raw.access) && raw.access.length === 0
        ? ([] as const)
        : null;
  if (access === null) return null;
  const budget = parseStepBudget(raw.budget);
  return {
    stepIndex: raw.stepIndex,
    role: raw.role,
    subtask: raw.subtask,
    access,
    ...(typeof raw.label === "string" && raw.label ? { label: raw.label } : {}),
    ...(typeof raw.model === "string" && raw.model ? { model: raw.model } : {}),
    ...(budget ? { budget } : {}),
    ...(isModelPreferenceClassId(raw.modelClass)
      ? { modelClass: raw.modelClass }
      : {}),
    ...(typeof raw.effort === "string" && raw.effort.trim()
      ? { effort: raw.effort.trim() }
      : {}),
    ...(typeof raw.fast === "boolean" ? { fast: raw.fast } : {}),
    phase: raw.phase,
    ...(typeof raw.sessionId === "string" ? { sessionId: raw.sessionId } : {}),
    ...(typeof raw.runId === "string" ? { runId: raw.runId } : {}),
    ...(raw.phase === "failed" &&
    typeof raw.failureReason === "string" &&
    raw.failureReason
      ? { failureReason: displayPrefix(raw.failureReason, 2000) }
      : {}),
    ...(typeof raw.executorKey === "string" && raw.executorKey
      ? { executorKey: raw.executorKey.slice(0, 300) }
      : {}),
    ...(typeof raw.dispatchNote === "string" && raw.dispatchNote
      ? { dispatchNote: displayPrefix(raw.dispatchNote, 1000) }
      : {}),
    ...(typeof raw.resumeCount === "number" &&
    Number.isInteger(raw.resumeCount) &&
    raw.resumeCount > 0
      ? { resumeCount: raw.resumeCount }
      : {}),
    ...(typeof raw.resumedFromSessionId === "string" && raw.resumedFromSessionId
      ? { resumedFromSessionId: raw.resumedFromSessionId }
      : {}),
    ...(raw.reportDegraded === true ? { reportDegraded: true } : {}),
    ...(raw.blockedAnnounced === true ? { blockedAnnounced: true } : {}),
    ...(raw.reportVerified === true ? { reportVerified: true } : {}),
    ...(raw.verificationFailed === true ? { verificationFailed: true } : {}),
    ...(typeof raw.verificationDetail === "string" && raw.verificationDetail
      ? { verificationDetail: raw.verificationDetail }
      : {}),
  };
}

/**
 * A persisted step budget (P49), keeping only the readable ceilings.
 *
 * Same salvage discipline as the rest of the record: one junk member drops
 * that member, not the step. A budget with nothing readable left reads as
 * "not set" rather than as an empty object, which the parser refuses too.
 */
function parseStepBudget(value: unknown): WaveStepBudget | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const budget: WaveStepBudget = {};
  for (const key of ["usd", "tokens", "minutes"] as const) {
    const amount = raw[key];
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) {
      continue;
    }
    budget[key] = amount;
  }
  return Object.keys(budget).length > 0 ? budget : null;
}

function isWavePhase(value: unknown): value is WavePhase {
  return (WAVE_PHASES as readonly unknown[]).includes(value);
}

/** Why a parked wave was closed, as recorded when it was closed. */
function parseClosure(value: unknown): WaveState["closure"] | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as Record<string, unknown>;
  if (typeof raw.reason !== "string" || !raw.reason) return undefined;
  const text = (input: unknown) =>
    typeof input === "string" && input ? displayPrefix(input, 4000) : undefined;
  const note = text(raw.note);
  const detail = text(raw.detail);
  return {
    reason: raw.reason as NonNullable<WaveState["closure"]>["reason"],
    ...(note ? { note } : {}),
    ...(detail ? { detail } : {}),
  };
}

/** The Q5 retry note: why the last answer to this wave's digest was unusable. */
function parseVerdictIssue(value: unknown): WaveVerdictIssue | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<WaveVerdictIssue>;
  if (
    raw.reason !== "missing" &&
    raw.reason !== "invalid" &&
    raw.reason !== "accept-refused"
  ) {
    return null;
  }
  return {
    reason: raw.reason,
    ...(typeof raw.detail === "string" && raw.detail
      ? { detail: raw.detail }
      : {}),
  };
}

function parseStructuredReport(value: unknown): StructuredReport | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<StructuredReport>;
  if (typeof raw.runId !== "string" || typeof raw.summary !== "string") {
    return null;
  }
  if (
    raw.status !== "completed" &&
    raw.status !== "failed" &&
    raw.status !== "cancelled" &&
    raw.status !== "blocked"
  ) {
    return null;
  }
  const strings = (input: unknown): string[] =>
    Array.isArray(input)
      ? input.filter((item): item is string => typeof item === "string")
      : [];
  return {
    runId: raw.runId,
    status: raw.status,
    ...(typeof raw.reason === "string" && raw.reason
      ? { reason: raw.reason }
      : {}),
    summary: raw.summary,
    decisions: strings(raw.decisions),
    artifacts: normalizeArtifacts(raw.artifacts),
    risks: strings(raw.risks),
    needsOperator: raw.needsOperator === true,
    nextSuggestedTask:
      typeof raw.nextSuggestedTask === "string" ? raw.nextSuggestedTask : null,
    ...(raw.publishedToParent ? { publishedToParent: true } : {}),
    ...(raw.operatorIntervened ? { operatorIntervened: true } : {}),
  };
}

/**
 * Carried reports are the Q4 handoff of a revision wave. A carried report that
 * cannot be read is dropped rather than failing the whole wave: losing one
 * entry degrades the handoff, losing the wave would strand live children.
 */
function parseCarriedReports(value: unknown): CompletedWaveStepReport[] {
  if (!Array.isArray(value)) return [];
  const entries: CompletedWaveStepReport[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Partial<CompletedWaveStepReport>;
    const report = parseStructuredReport(raw.report);
    if (
      typeof raw.stepIndex !== "number" ||
      !Number.isInteger(raw.stepIndex) ||
      typeof raw.role !== "string" ||
      typeof raw.subtask !== "string" ||
      !report
    ) {
      continue;
    }
    entries.push({
      stepIndex: raw.stepIndex,
      role: raw.role,
      subtask: raw.subtask,
      report,
      ...(raw.fromPreviousWave ? { fromPreviousWave: true } : {}),
    });
  }
  return entries;
}

function parseWave(value: unknown): WaveState | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<WaveState>;
  if (
    typeof raw.waveId !== "string" ||
    !raw.waveId ||
    typeof raw.conductorSessionId !== "string" ||
    !raw.conductorSessionId ||
    typeof raw.planMessageId !== "string" ||
    !raw.planMessageId ||
    !Array.isArray(raw.steps) ||
    raw.steps.length === 0
  ) {
    return null;
  }
  const steps: WaveStepState[] = [];
  for (const step of raw.steps) {
    const parsed = parseStep(step);
    // An unreadable *step* is dropped; the wave is not. Dropping the wave is
    // the most destructive possible response to a parse miss — the tombstone
    // survives, so nothing is ever re-admitted, and the wave's still-running
    // children are orphaned with no digest and no notice. A wave short one
    // step still digests, still asks for a verdict, and is still visible.
    if (!parsed) continue;
    steps.push(parsed);
  }
  // Nothing readable is left: there is no wave to resume.
  if (steps.length === 0) return null;
  const carriedReports = parseCarriedReports(raw.carriedReports);
  const verdictIssue = parseVerdictIssue(raw.verdictIssue);
  return {
    ...(raw.scratchHistoryClear === true ? { scratchHistoryClear: true } : {}),
    waveId: raw.waveId,
    conductorSessionId: raw.conductorSessionId,
    planMessageId: raw.planMessageId,
    createdAt: typeof raw.createdAt === "number" ? raw.createdAt : 0,
    steps: steps.sort((left, right) => left.stepIndex - right.stepIndex),
    ...(typeof raw.maxParallel === "number" &&
    Number.isInteger(raw.maxParallel) &&
    raw.maxParallel >= 1
      ? { maxParallel: raw.maxParallel }
      : {}),
    // v1 → v2 migration, applied per wave rather than in a separate pass: a
    // wave persisted before 3a was by construction still running, served its
    // own plan message as the root request, and had spent no revisions.
    phase: isWavePhase(raw.phase) ? raw.phase : "running",
    rootRequestId:
      typeof raw.rootRequestId === "string" && raw.rootRequestId
        ? raw.rootRequestId
        : raw.planMessageId,
    revisionCount:
      typeof raw.revisionCount === "number" &&
      Number.isInteger(raw.revisionCount) &&
      raw.revisionCount >= 0
        ? raw.revisionCount
        : 0,
    digestAttempt:
      typeof raw.digestAttempt === "number" &&
      Number.isInteger(raw.digestAttempt) &&
      raw.digestAttempt >= 0
        ? raw.digestAttempt
        : 0,
    ...(carriedReports.length > 0 ? { carriedReports } : {}),
    ...(parseCarriedBindingIds(raw.carriedBindingIds).length > 0
      ? { carriedBindingIds: parseCarriedBindingIds(raw.carriedBindingIds) }
      : {}),
    ...(verdictIssue ? { verdictIssue } : {}),
    ...(raw.phase === "needsOperator" && parseClosure(raw.closure)
      ? { closure: parseClosure(raw.closure) }
      : {}),
    ...(isDirtyCount(raw.gitDirtyAtAdmission)
      ? { gitDirtyAtAdmission: raw.gitDirtyAtAdmission }
      : {}),
    ...(isDirtyCount(raw.gitDirtyAtDigest)
      ? { gitDirtyAtDigest: raw.gitDirtyAtDigest }
      : {}),
    ...(raw.gitDigestProbed === true ? { gitDigestProbed: true } : {}),
    ...parseArtifactProbe(raw),
    ...(typeof raw.lastProgressAt === "number" && raw.lastProgressAt > 0
      ? { lastProgressAt: raw.lastProgressAt }
      : {}),
    ...(typeof raw.stallCount === "number" &&
    Number.isInteger(raw.stallCount) &&
    raw.stallCount > 0
      ? { stallCount: raw.stallCount }
      : {}),
    ...(raw.stalled === true ? { stalled: true } : {}),
  };
}

// Never reuse the old 40-path snapshot or a partially written result.
function parseArtifactProbe(raw: Partial<WaveState>): Partial<WaveState> {
  const counts = raw.artifactCounts;
  const {
    presentArtifacts: present,
    missingArtifacts: missing = [],
    unknownArtifacts: unknown = [],
    excludedArtifacts: excluded = [],
  } = raw;
  if (
    raw.artifactsProbed !== true ||
    raw.artifactProbeRevision !== 1 ||
    !counts ||
    ![present, missing, unknown, excluded].every(
      (list) =>
        Array.isArray(list) &&
        list.every((path) => typeof path === "string" && path.trim()),
    ) ||
    !present ||
    raw.checkedArtifacts !== present.length + missing.length ||
    counts.missing !== missing.length ||
    counts.unknown !== unknown.length ||
    counts.excluded !== excluded.length
  ) {
    return {};
  }
  return {
    artifactProbeRevision: 1,
    artifactsProbed: !(raw.phase === "digestPending" && unknown.length > 0),
    checkedArtifacts: raw.checkedArtifacts,
    artifactCounts: counts,
    presentArtifacts: present,
    ...(missing.length ? { missingArtifacts: missing } : {}),
    ...(unknown.length ? { unknownArtifacts: unknown } : {}),
    ...(excluded.length ? { excludedArtifacts: excluded } : {}),
    ...(raw.artifactSource === "native"
      ? { artifactSource: "native" as const }
      : {}),
    ...(isDirtyCount(raw.nativeChangedFiles)
      ? { nativeChangedFiles: raw.nativeChangedFiles }
      : {}),
  };
}

/**
 * A revision's native lineage. It is all-or-nothing: a lineage with an
 * unreadable entry would no longer be the exact prefix the host committed,
 * so it is dropped and the revision refuses at spawn with a stated reason.
 */
function parseCarriedBindingIds(value: unknown): string[] {
  if (
    !Array.isArray(value) ||
    value.length > 64 ||
    !value.every((id) => typeof id === "string" && id.length > 0)
  )
    return [];
  return [...value];
}

function isDirtyCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function parseTombstone(value: unknown): WaveTombstone | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<WaveTombstone>;
  if (
    typeof raw.planMessageId !== "string" ||
    !raw.planMessageId ||
    typeof raw.conductorSessionId !== "string" ||
    (raw.outcome !== "spawned" && raw.outcome !== "rejected")
  ) {
    return null;
  }
  return {
    planMessageId: raw.planMessageId,
    conductorSessionId: raw.conductorSessionId,
    outcome: raw.outcome,
    at: typeof raw.at === "number" ? raw.at : 0,
  };
}

/**
 * Strict parse of whatever the storage key holds. Never throws.
 *
 * There is deliberately no version gate: wiping on an unknown (future or
 * mangled) version erased the tombstones with the waves, and the same plan
 * message was then admitted again after reload — spawning duplicate children
 * beside the still-running originals (risk №5). Every wave and tombstone is
 * instead validated field by field; entries this build understands survive
 * any version stamp, and only genuinely unreadable ones drop.
 */
export function parseWaveEngineState(value: unknown): WaveEngineState {
  if (!value || typeof value !== "object") return emptyWaveEngineState();
  const raw = value as Omit<Partial<WaveEngineState>, "version"> & {
    version?: unknown;
  };
  const waves: WaveState[] = [];
  for (const wave of Array.isArray(raw.waves) ? raw.waves : []) {
    const parsed = parseWave(wave);
    if (parsed) waves.push(parsed);
  }
  const tombstones: WaveTombstone[] = [];
  for (const tombstone of Array.isArray(raw.tombstones) ? raw.tombstones : []) {
    const parsed = parseTombstone(tombstone);
    if (parsed) tombstones.push(parsed);
  }
  return {
    version: WAVE_ENGINE_STATE_VERSION,
    ...scratchOutbox(raw, waves.length),
    waves,
    tombstones,
    newestProcessedMessageCreatedAt: parseWatermarks(
      raw.newestProcessedMessageCreatedAt,
    ),
    roadmaps: parseRoadmaps(raw.roadmaps),
    ...(Array.isArray(raw.heldConductors) &&
    raw.heldConductors.some((id) => typeof id === "string" && id)
      ? {
          heldConductors: raw.heldConductors.filter(
            (id): id is string => typeof id === "string" && id.length > 0,
          ),
        }
      : {}),
  };
}

/** Whether the operator holds this conductor's new work. */
export function isConductorHeld(
  state: WaveEngineState,
  conductorSessionId: string | null | undefined,
): boolean {
  return Boolean(
    conductorSessionId && state.heldConductors?.includes(conductorSessionId),
  );
}

/** The state with this conductor's new work held, or released. */
export function withConductorHold(
  state: WaveEngineState,
  conductorSessionId: string,
  held: boolean,
): WaveEngineState {
  if (isConductorHeld(state, conductorSessionId) === held) return state;
  const others = (state.heldConductors ?? []).filter(
    (id) => id !== conductorSessionId,
  );
  const heldConductors = held ? [...others, conductorSessionId] : others;
  const { heldConductors: _previous, ...rest } = state;
  return heldConductors.length > 0 ? { ...rest, heldConductors } : rest;
}

/**
 * The watermarks a stored document carries, keeping only the readable ones.
 *
 * A junk entry drops that conductor's mark, not the document: the tombstones
 * still guard it, and refusing the whole state over one bad key would lose the
 * marks of every other conductor as well.
 */
function parseWatermarks(value: unknown): Record<string, number> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const marks: Record<string, number> = {};
  for (const [conductorSessionId, mark] of Object.entries(
    value as Record<string, unknown>,
  )) {
    if (!conductorSessionId) continue;
    if (typeof mark !== "number" || !Number.isFinite(mark) || mark <= 0) {
      continue;
    }
    marks[conductorSessionId] = mark;
  }
  return trimWatermarks(marks);
}

/** Keeps the newest {@link MAX_WAVE_WATERMARKS} marks. */
function trimWatermarks(marks: Record<string, number>): Record<string, number> {
  const entries = Object.entries(marks);
  if (entries.length <= MAX_WAVE_WATERMARKS) return marks;
  return Object.fromEntries(
    entries
      .sort((left, right) => left[1] - right[1])
      .slice(entries.length - MAX_WAVE_WATERMARKS),
  );
}

/**
 * The `created` time of the newest message the engine has already dealt with
 * for this conductor, or 0 when it has never dealt with one.
 */
export function newestProcessedMessageAt(
  state: WaveEngineState,
  conductorSessionId: string,
): number {
  return state.newestProcessedMessageCreatedAt[conductorSessionId] ?? 0;
}

/**
 * Moves a conductor's watermark forward to `createdAt`.
 *
 * Called wherever the engine finishes with one of a conductor's messages — a
 * plan admitted, a plan refused, a verdict read. Never moves backwards: a
 * transcript is replayed oldest-first, and an older message settling after a
 * newer one must not reopen the window the mark closed.
 */
export function withProcessedMessageWatermark(
  state: WaveEngineState,
  conductorSessionId: string,
  createdAt: number,
): WaveEngineState {
  if (!conductorSessionId) return state;
  if (!Number.isFinite(createdAt) || createdAt <= 0) return state;
  if (newestProcessedMessageAt(state, conductorSessionId) >= createdAt) {
    return state;
  }
  return {
    ...state,
    newestProcessedMessageCreatedAt: trimWatermarks({
      ...state.newestProcessedMessageCreatedAt,
      [conductorSessionId]: createdAt,
    }),
  };
}

/**
 * True when a candidate plan message is no newer than the newest message the
 * engine has already handled for that conductor — the eviction guard.
 *
 * The mark is set from a message the engine finished with, so a candidate
 * stamped at the mark itself is that very message coming round again and is
 * superseded too. Messages with no usable time (0, or a replay that could not
 * stamp one) are left to the tombstones, which is where this guard started.
 *
 * A candidate this process produced is never superseded, however the marks
 * read. The mark is only as good as the system clock that stamped it: a machine
 * whose clock ran a day fast stores a mark a day in the future, and after the
 * clock resyncs every new plan that conductor makes would be refused — with no
 * wave, no refusal notice and nothing in the transcript, because the candidate
 * is dropped before it is even scanned. The hazard the mark exists for (a
 * replayed transcript whose tombstones were evicted) is entirely in messages
 * that predate this process, so requiring that loses nothing and removes every
 * clock-skew false positive at once.
 */
export function isSupersededPlanMessage(
  state: WaveEngineState,
  conductorSessionId: string,
  createdAt: number,
): boolean {
  if (!Number.isFinite(createdAt) || createdAt <= 0) return false;
  if (createdAt >= conductorProcessStartedAt()) return false;
  const mark = newestProcessedMessageAt(state, conductorSessionId);
  return mark > 0 && createdAt <= mark;
}

/**
 * Tombstoned plan ids, as a set, built once per tombstone list.
 *
 * The engine asks this per candidate message, on a tick that runs on every
 * chat-store change — while a reply streams, once per token — and the list is
 * capped at {@link MAX_WAVE_TOMBSTONES}, so the linear scan was up to 500
 * comparisons per message per token. Every mutation helper replaces the array,
 * so an entry keyed on the array is valid for exactly as long as the answer is,
 * and a replaced array can be collected.
 */
const tombstoneIdsByList = new WeakMap<
  readonly WaveTombstone[],
  ReadonlySet<string>
>();

function tombstonedPlanMessageIds(
  tombstones: readonly WaveTombstone[],
): ReadonlySet<string> {
  let ids = tombstoneIdsByList.get(tombstones);
  if (!ids) {
    ids = new Set(tombstones.map((tombstone) => tombstone.planMessageId));
    tombstoneIdsByList.set(tombstones, ids);
  }
  return ids;
}

export function hasWaveTombstone(
  state: WaveEngineState,
  planMessageId: string,
): boolean {
  return tombstonedPlanMessageIds(state.tombstones).has(planMessageId);
}

/** Adds a tombstone (idempotent per plan message) and trims the oldest. */
export function withWaveTombstone(
  state: WaveEngineState,
  tombstone: WaveTombstone,
): WaveEngineState {
  if (hasWaveTombstone(state, tombstone.planMessageId)) return state;
  const tombstones = [...state.tombstones, tombstone];
  return {
    ...state,
    tombstones:
      tombstones.length > MAX_WAVE_TOMBSTONES
        ? tombstones.slice(tombstones.length - MAX_WAVE_TOMBSTONES)
        : tombstones,
  };
}

export function withWave(
  state: WaveEngineState,
  wave: WaveState,
): WaveEngineState {
  const index = state.waves.findIndex(
    (candidate) => candidate.waveId === wave.waveId,
  );
  if (index < 0) return { ...state, waves: [...state.waves, wave] };
  if (state.waves[index] === wave) return state;
  const waves = [...state.waves];
  waves[index] = wave;
  return { ...state, waves };
}

export function withoutWave(
  state: WaveEngineState,
  waveId: string,
): WaveEngineState {
  const waves = state.waves.filter((wave) => wave.waveId !== waveId);
  return waves.length === state.waves.length ? state : { ...state, waves };
}

/**
 * Drops the waves a conductor has parked on `needsOperator`.
 *
 * Called when that conductor admits a new plan: the new plan is a new root
 * request, so the parked record — and the retry it backs — is stale.
 */
export function withoutParkedWavesFor(
  state: WaveEngineState,
  conductorSessionId: string,
): WaveEngineState {
  const waves = state.waves.filter(
    (wave) =>
      wave.conductorSessionId !== conductorSessionId ||
      wave.phase !== "needsOperator",
  );
  return waves.length === state.waves.length ? state : { ...state, waves };
}

/**
 * Rewrites every reference to a conductor session id that has been promoted
 * from its draft (client) id to its backend id.
 *
 * A conductor chat can be created lazily: the graph node is registered under
 * the draft id, and the wave the conductor's first turn plans is created with
 * that same draft id. When the promotion lands, the graph node is remapped —
 * and a wave still holding the draft id would be deleted by
 * {@link pruneOrphanedWaves} on the very next tick, taking its live children
 * with it. `WaveStepState.sessionId` is deliberately *not* touched: it is
 * re-derived from the graph node on every `advanceWave` pass. Tombstones are
 * matched on `planMessageId`, so their session id is informational only, but
 * it is rewritten too so the record does not lie.
 */
export function withRemappedConductorSessionId(
  state: WaveEngineState,
  fromId: string,
  toId: string,
): WaveEngineState {
  if (!fromId || !toId || fromId === toId) return state;
  let changed = false;
  const waves = state.waves.map((wave) => {
    if (wave.conductorSessionId !== fromId) return wave;
    changed = true;
    return { ...wave, conductorSessionId: toId };
  });
  const tombstones = state.tombstones.map((tombstone) => {
    if (tombstone.conductorSessionId !== fromId) return tombstone;
    changed = true;
    return { ...tombstone, conductorSessionId: toId };
  });
  // The watermark is keyed by conductor, so a promotion that left it behind
  // would reopen the window for every plan message in that chat's transcript.
  let marks = state.newestProcessedMessageCreatedAt;
  const carried = marks[fromId];
  if (carried !== undefined) {
    changed = true;
    const { [fromId]: _dropped, ...rest } = marks;
    marks = { ...rest, [toId]: Math.max(carried, rest[toId] ?? 0) };
  }
  // The roadmap is keyed by conductor too, and a promotion that left it
  // behind would lose the goal the conductor is working toward.
  let roadmaps = state.roadmaps;
  const roadmap = roadmaps[fromId];
  if (roadmap) {
    changed = true;
    const { [fromId]: _moved, ...rest } = roadmaps;
    roadmaps = {
      ...rest,
      [toId]: { ...roadmap, conductorSessionId: toId },
    };
  }
  return changed
    ? {
        ...state,
        waves,
        tombstones,
        newestProcessedMessageCreatedAt: marks,
        roadmaps,
      }
    : state;
}

/**
 * Waves belonging to conductor sessions the graph no longer knows about.
 *
 * `confirmedWaveIds`, when given, limits the prune to waves the caller has
 * already confirmed as orphaned (the runner requires two consecutive orphaned
 * ticks) — an unconfirmed orphan survives so a transient graph gap cannot
 * erase a live wave.
 */
export function pruneOrphanedWaves(
  state: WaveEngineState,
  knownConductorSessionIds: ReadonlySet<string>,
  confirmedWaveIds?: ReadonlySet<string>,
): WaveEngineState {
  const waves = state.waves.filter(
    (wave) =>
      knownConductorSessionIds.has(wave.conductorSessionId) ||
      (confirmedWaveIds !== undefined && !confirmedWaveIds.has(wave.waveId)),
  );
  return waves.length === state.waves.length ? state : { ...state, waves };
}

let cached: WaveEngineState | null = null;

function readStorage(): WaveEngineState {
  if (typeof window === "undefined") return emptyWaveEngineState();
  try {
    const stored = window.localStorage.getItem(CONDUCTOR_WAVES_STORAGE_KEY);
    if (!stored) return emptyWaveEngineState();
    return parseWaveEngineState(JSON.parse(stored));
  } catch {
    return emptyWaveEngineState();
  }
}

const wavesDocument = conductorDocument<WaveEngineState>({
  path: CONDUCTOR_WAVES_DOCUMENT,
  legacyStorageKey: CONDUCTOR_WAVES_STORAGE_KEY,
  scope: "waves",
  parse: parseWaveEngineState,
  serialize: (state) => state,
});

/** The live wave-engine state, hydrated from localStorage on first read. */
export function getWaveEngineState(): WaveEngineState {
  cached ??= readStorage();
  return cached;
}

/**
 * In-process subscribers, notified after every real change.
 *
 * The run journal (P27) is derived from these transitions rather than emitted
 * by the engine, so this is how it sees them. Deliberately not a window
 * event: the wave state is written and read inside one renderer.
 */
const waveStateListeners = new Set<
  (state: WaveEngineState, change: WaveStateChange) => void
>();

/** What kind of change a listener is being told about. */
export interface WaveStateChange {
  /**
   * True when the change is the folder's waves joining memory at startup.
   * Nothing moved: those waves were already in that state before this
   * process began, and a reader that diffs transitions must not report them
   * as newly admitted.
   */
  hydration: boolean;
}

/** Subscribes to wave-state changes. Returns the unsubscribe. */
export function subscribeWaveEngineState(
  listener: (state: WaveEngineState, change: WaveStateChange) => void,
): () => void {
  waveStateListeners.add(listener);
  return () => {
    waveStateListeners.delete(listener);
  };
}

/** Replaces the live state and writes it through. A no-op change is skipped. */
export function setWaveEngineState(
  next: WaveEngineState,
  change: Partial<WaveStateChange> = {},
): void {
  if (cached === next) return;
  cached = next;
  const notice: WaveStateChange = { hydration: change.hydration === true };
  for (const listener of [...waveStateListeners]) {
    try {
      listener(next, notice);
    } catch {
      // A reader that throws must not take the engine's write path with it.
    }
  }
  if (typeof window === "undefined") return;
  if (wavesDocument.active) {
    // Never before the folder has been read. The file is the only copy of
    // every tombstone and every parked wave of previous runs; a write from
    // the near-empty in-memory copy before the read landed — or after it
    // failed — would replace them all. The change is kept in memory and
    // written the moment a read succeeds.
    if (!wavesReadSucceeded) {
      wavesWriteHeld = true;
      return;
    }
    wavesDocument.write(next);
    return;
  }
  try {
    window.localStorage.setItem(
      CONDUCTOR_WAVES_STORAGE_KEY,
      JSON.stringify(next),
    );
  } catch (error) {
    // The in-memory copy still drives the run, so the wave finishes — but
    // from here a restart loses it, and P18 is what makes that sayable.
    notePersistFailure("waves", error);
  }
}

/**
 * Folds the folder's waves into the live state (P24).
 *
 * A wave already in memory wins: it is the one this session is driving, and
 * the file is at best a snapshot from before the app started. Everything else
 * the file knows about — the waves of the previous run — is added, which is
 * the whole point of persisting them.
 *
 * Tombstones merge the same way, because a tombstone the file holds and
 * memory does not is exactly the record that stops a restart from re-admitting
 * an old plan as a new root request.
 *
 * Rejects when the folder has a document that could not be read, and leaves
 * the store exactly as it was: not hydrated, writes still held. The caller
 * may try again; when it gives up it says so through
 * {@link markWaveEngineStateHydrationFailed}, so nothing waits forever.
 */
export async function hydrateWaveEngineState(): Promise<void> {
  if (!wavesDocument.active) return;
  const stored = await wavesDocument.read();
  // From here the file is known, so writing over it is safe: the merge
  // below is the first write, and it carries everything the file had.
  wavesReadSucceeded = true;
  if (stored) {
    mergeStoredWaveEngineState(stored);
  } else if (wavesWriteHeld) {
    wavesDocument.write(getWaveEngineState());
  }
  wavesWriteHeld = false;
  markWaveEngineStateHydrated();
}

/**
 * True once the folder's waves have been folded in — or when there is no
 * folder to wait for.
 *
 * The engine must not tick before this. On the desktop the synchronous load
 * finds an empty `localStorage` (the folder is the only copy after the P24
 * migration), so a tick in that window sees no waves and no tombstones: it
 * spends the one-shot "resume orphaned spawns" pass on nothing, and a plan
 * message already admitted in a previous run looks brand new and is admitted
 * again beside the children it already has.
 *
 * False after a failed read too — "the file could not be read" is not "the
 * file was read and held nothing", and the tick must not run on the second
 * story when the first is true.
 */
export function isWaveEngineStateHydrated(): boolean {
  if (wavesHydratedForTests !== null) return wavesHydratedForTests === true;
  return wavesHydration === "hydrated" || !wavesDocument.active;
}

/**
 * True when the caller stopped trying to read the folder's waves. The store
 * is then neither hydrated nor going to be, and the engine stays off for the
 * session rather than running on an empty tombstone list.
 */
export function hasWaveEngineStateHydrationFailed(): boolean {
  if (wavesHydratedForTests !== null) return wavesHydratedForTests === "failed";
  return wavesHydration === "failed";
}

let wavesHydratedForTests: boolean | "failed" | null = null;

/** Where the folder read stands. `pending` until it settles either way. */
let wavesHydration: "pending" | "hydrated" | "failed" = "pending";
/** True once one read succeeded — the write gate, distinct from the phase. */
let wavesReadSucceeded = false;
/** True when a write was refused by the gate and is owed after the read. */
let wavesWriteHeld = false;
const hydrationWaiters = new Set<() => void>();

function releaseHydrationWaiters(): void {
  const waiters = [...hydrationWaiters];
  hydrationWaiters.clear();
  for (const waiter of waiters) {
    try {
      waiter();
    } catch {
      // One waiter that throws must not keep the others waiting.
    }
  }
}

function markWaveEngineStateHydrated(): void {
  wavesHydration = "hydrated";
  releaseHydrationWaiters();
}

/**
 * Records that the folder's waves will not be read this session.
 *
 * Called by the startup hydration after its last retry. The waiters run — a
 * waiter that never runs is an engine that never learns it must stay off —
 * and each one reads {@link isWaveEngineStateHydrated} (still false) and
 * {@link hasWaveEngineStateHydrationFailed} (now true) to decide.
 */
export function markWaveEngineStateHydrationFailed(): void {
  if (wavesHydration === "hydrated") return;
  wavesHydration = "failed";
  releaseHydrationWaiters();
}

/**
 * Calls `callback` once the folder read has settled — hydrated, or given up
 * on — and immediately when it already has. Never parks a caller forever.
 */
export function whenWaveEngineStateHydrated(callback: () => void): void {
  if (isWaveEngineStateHydrated() || hasWaveEngineStateHydrationFailed()) {
    callback();
    return;
  }
  hydrationWaiters.add(callback);
}

function mergeStoredWaveEngineState(stored: WaveEngineState): void {
  const live = getWaveEngineState();
  const liveWaveIds = new Set(live.waves.map((wave) => wave.waveId));
  const liveTombstoneIds = new Set(
    live.tombstones.map((tombstone) => tombstone.planMessageId),
  );
  setWaveEngineState(
    {
      ...stored,
      ...live,
      waves: [
        ...stored.waves.filter((wave) => !liveWaveIds.has(wave.waveId)),
        ...live.waves,
      ],
      tombstones: [
        ...stored.tombstones.filter(
          (tombstone) => !liveTombstoneIds.has(tombstone.planMessageId),
        ),
        ...live.tombstones,
      ],
      // The higher mark wins per conductor: the file's mark is what stops this
      // session from re-admitting the plans of previous ones, and memory's is
      // what this session has already handled.
      newestProcessedMessageCreatedAt: mergeWatermarks(
        stored.newestProcessedMessageCreatedAt,
        live.newestProcessedMessageCreatedAt,
      ),
      // The newer version per conductor: the file's, unless this session
      // already applied a roadmap the conductor published since.
      roadmaps: mergeRoadmaps(stored.roadmaps, live.roadmaps),
    },
    { hydration: true },
  );
}

function mergeRoadmaps(
  stored: Record<string, ConductorRoadmap>,
  live: Record<string, ConductorRoadmap>,
): Record<string, ConductorRoadmap> {
  const merged: Record<string, ConductorRoadmap> = { ...stored };
  for (const [conductorSessionId, roadmap] of Object.entries(live)) {
    const existing = merged[conductorSessionId];
    if (!existing || existing.updatedAt <= roadmap.updatedAt) {
      merged[conductorSessionId] = roadmap;
    }
  }
  return merged;
}

function mergeWatermarks(
  stored: Record<string, number>,
  live: Record<string, number>,
): Record<string, number> {
  const merged: Record<string, number> = { ...stored };
  for (const [conductorSessionId, mark] of Object.entries(live)) {
    merged[conductorSessionId] = Math.max(
      merged[conductorSessionId] ?? 0,
      mark,
    );
  }
  return trimWatermarks(merged);
}

/** Pushes a queued wave write to disk. Shutdown, and tests. */
export function flushWaveEngineWrites(): Promise<void> {
  return wavesDocument.flush();
}

/** Applies a pure update to the live state. */
export function updateWaveEngineState(
  update: (state: WaveEngineState) => WaveEngineState,
): WaveEngineState {
  const next = update(getWaveEngineState());
  setWaveEngineState(next);
  return next;
}

/** Drops the in-memory copy so the next read re-hydrates. Tests only. */
export function resetWaveEngineStateCache(): void {
  cached = null;
}

/**
 * Pins the hydration answer — read, not read, or given up on — or (`null`)
 * returns it to the real one. When pinned to true, parked waiters run.
 * Tests only.
 */
export function setWaveEngineStateHydratedForTests(
  hydrated: boolean | "failed" | null,
): void {
  wavesHydratedForTests = hydrated;
  // Pinning "not read" also forgets a real read, so that returning to the
  // real answer waits for the next hydration.
  if (hydrated === false) wavesHydration = "pending";
  if (hydrated === true) markWaveEngineStateHydrated();
  if (hydrated === "failed") markWaveEngineStateHydrationFailed();
}

/** Forgets every read, held write and waiter. Tests only. */
export function resetWaveEngineStateHydrationForTests(): void {
  wavesHydratedForTests = null;
  wavesHydration = "pending";
  wavesReadSucceeded = false;
  wavesWriteHeld = false;
  hydrationWaiters.clear();
}
