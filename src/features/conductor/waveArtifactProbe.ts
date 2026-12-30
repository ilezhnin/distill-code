/**
 * Check evidence independently of the workers. Each eligible path starts
 * unknown until disk or the sealed repository gives a definite answer.
 */
import {
  ownedTaskExecution,
  type OwnedTaskArtifactFacts,
} from "@/features/benchmarks/lib/ownedTaskExecution";
import { taskBindingId } from "@/features/chat/lib/executionOwnership";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { localArtifactExists } from "@/shared/api/system";
import { toComparablePath, toIdentityKey } from "@/shared/lib/pathIdentity";

import {
  attachedFoldersOf,
  isInsideConductorFolders,
} from "./conductorFolders";
import { useConductorGraphStore } from "./conductorGraphStore";
import type { StructuredReport, WaveArtifactFacts } from "./types";
import type { WaveState, WaveStepState } from "./waveEngine";
import {
  getWaveEngineState,
  updateWaveEngineState,
  withWave,
} from "./waveStore";

/**
 * Outer bound on the whole check. The wave's digest waits on this, so it is
 * bounded the same way the git probe is: a dead IPC bridge must not park a
 * wave on `digestPending` forever.
 */
export const WAVE_ARTIFACT_PROBE_TIMEOUT_MS = 10_000;

/** Native request size, never a limit on the wave. */
export const MAX_CHECKED_ARTIFACT_PATHS = 40;

/**
 * Bound on the owned-wave check. The host regenerates the final tree through
 * the sandbox helper (native limit 60 s), so it gets more room than a disk
 * lookup while still never parking the digest indefinitely.
 */
export const WAVE_NATIVE_ARTIFACT_PROBE_TIMEOUT_MS = 70_000;

interface WaveArtifactProbeIo {
  canProbe: () => boolean;
  exists: (path: string) => Promise<boolean>;
  workingDirOf: (sessionId: string) => string | undefined;
  /** The folders attached to the chat, beside its working folder. */
  attachedFoldersOf: (sessionId: string) => string[];
  /** The native task binding a child session executes, if it is owned. */
  bindingOf: (sessionId: string) => string | null;
  /** True when the child's graph node reached `completed`. */
  completed: (sessionId: string) => boolean;
  nativeFacts: (
    bindingId: string,
    paths: readonly string[],
  ) => Promise<OwnedTaskArtifactFacts>;
}

const defaultIo: WaveArtifactProbeIo = {
  canProbe: () =>
    typeof window !== "undefined" && Boolean(window.__TAURI_INTERNALS__),
  exists: localArtifactExists,
  workingDirOf: (sessionId) =>
    useChatSessionStore.getState().getSession(sessionId)?.workingDir?.trim() ||
    undefined,
  attachedFoldersOf,
  bindingOf: taskBindingId,
  completed: (sessionId) =>
    useConductorGraphStore.getState().getNode(sessionId)?.status ===
    "completed",
  nativeFacts: ownedTaskExecution.artifactFacts,
};

/**
 * Whether a wave ran native owned tasks, and which binding holds its final
 * sealed artifact: the latest completed owned step in step order. An owned
 * wave's files live in task copies, never in the conductor's folder, so it is
 * never checked against that folder.
 */
export function ownedWaveFinalBinding(
  steps: readonly Pick<WaveStepState, "stepIndex" | "sessionId">[],
): { owned: boolean; bindingId: string | null } {
  let owned = false;
  let bindingId: string | null = null;
  for (const step of [...steps].sort((a, b) => a.stepIndex - b.stepIndex)) {
    const binding = step.sessionId ? io.bindingOf(step.sessionId) : null;
    if (!binding || !step.sessionId) continue;
    owned = true;
    if (io.completed(step.sessionId)) bindingId = binding;
  }
  return { owned, bindingId };
}

let io: WaveArtifactProbeIo = defaultIo;

/** Waves with a check in flight. */
const inFlightProbes = new Map<string, symbol>();
const encoder = new TextEncoder();

/**
 * Every distinct path the wave's reports named, in the order they were named.
 *
 * Only `path` is read. A `url` artifact is a link to something that does not
 * live on this disk, and reporting it as "missing" would be a false accusation
 * from a check that never looked.
 */
export function artifactPathsOf(
  reports: readonly StructuredReport[],
): string[] {
  const seen = new Set<string>();
  const paths: string[] = [];
  for (const report of reports) {
    for (const artifact of report.artifacts) {
      const path =
        typeof artifact.path === "string" ? artifact.path.trim() : "";
      if (!path || seen.has(path)) continue;
      seen.add(path);
      paths.push(path);
    }
  }
  return paths;
}

/** A URI scheme — two characters or more, so `C://x` stays a drive path. */
const URI_SCHEME_PATTERN = /^[a-z][a-z0-9+.-]+:\/\//i;

/** A URI or unexpanded home path cannot be checked as a local file. */
export function isCheckableArtifactPath(reported: string): boolean {
  const path = reported.trim();
  if (!path) return false;
  if (path.startsWith("~")) return false;
  return !URI_SCHEME_PATTERN.test(path);
}

/** Resolve relative citations against the working folder, omitting line and column numbers. */
export function resolveArtifactPath(
  reported: string,
  workingDir: string | undefined,
): string {
  const trimmed = reported.trim();
  const path = URI_SCHEME_PATTERN.test(trimmed)
    ? trimmed
    : trimmed.replace(/^(.+?):\d+(?::\d+)?$/, "$1");
  if (!workingDir) return path;
  if (
    path.startsWith("/") ||
    path.startsWith("\\") ||
    path.startsWith("~") ||
    /^[A-Za-z]:[\\/]/.test(path) ||
    URI_SCHEME_PATTERN.test(path)
  ) {
    return path;
  }
  const separator = workingDir.includes("\\") ? "\\" : "/";
  return `${workingDir.replace(/[\\/]+$/, "")}${separator}${path.replace(/^\.[\\/]/, "")}`;
}

interface Lookup {
  reported: string;
  target: string;
  outcome: "present" | "missing" | "unknown" | "excluded";
}

// Match repository::workspace_relative. The native host still decides
// whether each remaining name is allowed inside the sealed copy.
function ownedTarget(reported: string): string | null {
  const path = resolveArtifactPath(reported, undefined)
    .replace(/\\/g, "/")
    .replace(/^\/workspace\//, "")
    .replace(/^(\.\/)+/, "");
  if (
    !path ||
    path.includes(":") ||
    path.split("/").some((part) => !part || part === ".." || part === ".")
  )
    return null;
  return path;
}

function lookupsFor(
  paths: string[],
  sessionId: string,
  owned: boolean,
): Lookup[] {
  const cwd = owned ? undefined : io.workingDirOf(sessionId);
  const folders = owned ? [] : [cwd, ...io.attachedFoldersOf(sessionId)];
  const seen = new Set<string>();
  const lookups: Lookup[] = [];
  for (const reported of paths) {
    const checkable = isCheckableArtifactPath(reported);
    const target = owned
      ? ownedTarget(reported)
      : resolveArtifactPath(reported, cwd);
    // Without a working directory a relative path has no known lookup
    // location. Its eligibility cannot be decided from the host process cwd.
    if (!owned && !cwd && checkable && !/^(?:[\\/]|[A-Za-z]:)/.test(reported)) {
      lookups.push({ reported, target: "", outcome: "unknown" });
      continue;
    }
    if (
      !target ||
      !checkable ||
      (!owned && !isInsideConductorFolders(reported, target, folders))
    ) {
      lookups.push({ reported, target: "", outcome: "excluded" });
      continue;
    }
    const key = owned ? target : toIdentityKey(target);
    if (seen.has(key)) continue;
    seen.add(key);
    lookups.push({
      reported,
      target: owned ? reported : toComparablePath(target),
      outcome: "unknown",
    });
  }
  return lookups;
}

function applyNativeBatch(
  batch: Lookup[],
  facts: OwnedTaskArtifactFacts,
  bindingId: string,
  first: OwnedTaskArtifactFacts | undefined,
): boolean {
  const { checked, missing, excluded, lineage, afterTree, changedFiles } =
    facts;
  if (
    facts.bindingId !== bindingId ||
    typeof lineage !== "string" ||
    !lineage.trim() ||
    typeof afterTree !== "string" ||
    !afterTree.trim() ||
    !Number.isSafeInteger(changedFiles) ||
    changedFiles < 0 ||
    (first &&
      (first.lineage !== lineage ||
        first.afterTree !== afterTree ||
        first.changedFiles !== changedFiles)) ||
    !Array.isArray(missing) ||
    !Array.isArray(excluded) ||
    checked !== batch.length - excluded.length
  )
    return false;
  const targets = new Set(batch.map((item) => item.target));
  for (const path of [...missing, ...excluded])
    if (!targets.delete(path)) return false;
  for (const item of batch) {
    item.outcome = excluded.includes(item.target)
      ? "excluded"
      : missing.includes(item.target)
        ? "missing"
        : "present";
  }
  return true;
}

export function startWaveArtifactProbe(args: {
  waveId: string;
  conductorSessionId: string;
  reports: readonly StructuredReport[];
  steps?: readonly Pick<WaveStepState, "stepIndex" | "sessionId">[];
  onSettled?: () => void;
}): boolean {
  const { waveId, conductorSessionId } = args;
  if (inFlightProbes.has(waveId)) return true;
  const { owned, bindingId } = ownedWaveFinalBinding(args.steps ?? []);
  const paths = artifactPathsOf(args.reports);
  if (!owned && !paths.length) return false;
  const lookups = lookupsFor(paths, conductorSessionId, owned);
  const eligible = lookups.filter(
    (item) =>
      item.outcome === "unknown" &&
      item.target &&
      (!owned || encoder.encode(item.target).length <= 4096),
  );
  const attempt = getWaveEngineState().waves.find(
    (w) => w.waveId === waveId,
  )?.digestAttempt;
  const token = Symbol();
  inFlightProbes.set(waveId, token);
  let first: OwnedTaskArtifactFacts | undefined;
  const current = () => inFlightProbes.get(waveId) === token;
  async function check() {
    if (!io.canProbe() || (owned && !bindingId)) return;
    // Even a pathless owned wave can measure its cumulative patch.
    for (
      let start = 0;
      start < eligible.length || (owned && start === 0);
      start += MAX_CHECKED_ARTIFACT_PATHS
    ) {
      if (!current()) return;
      const batch = eligible.slice(start, start + MAX_CHECKED_ARTIFACT_PATHS);
      if (bindingId) {
        try {
          const facts = await io.nativeFacts(
            bindingId,
            batch.map((item) => item.target),
          );
          if (!current()) return;
          if (applyNativeBatch(batch, facts, bindingId, first)) first ??= facts;
        } catch {
          // This batch stays unknown. A later batch can still return facts.
        }
      } else {
        await Promise.allSettled(
          batch.map(async (item) => {
            const exists = await io.exists(item.target);
            if (current() && typeof exists === "boolean")
              item.outcome = exists ? "present" : "missing";
          }),
        );
      }
    }
  }
  void (async () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        check(),
        new Promise<void>((resolve) => {
          timer = setTimeout(
            resolve,
            owned
              ? WAVE_NATIVE_ARTIFACT_PROBE_TIMEOUT_MS
              : WAVE_ARTIFACT_PROBE_TIMEOUT_MS,
          );
        }),
      ]);
    } catch {
      // Host unavailable. Preserve completed lookups and publish the rest as unknown.
    } finally {
      clearTimeout(timer);
    }
    if (!current()) return;
    inFlightProbes.delete(waveId);
    const results: Record<Lookup["outcome"], string[]> = {
      present: [],
      missing: [],
      unknown: [],
      excluded: [],
    };
    for (const item of lookups) results[item.outcome].push(item.reported);
    const { present, missing, unknown, excluded } = results;
    updateWaveEngineState((state) => {
      const wave = state.waves.find((candidate) => candidate.waveId === waveId);
      if (!wave || wave.digestAttempt !== attempt) return state;
      return withWave(state, {
        ...wave,
        artifactsProbed: true,
        artifactProbeRevision: 1,
        checkedArtifacts: present.length + missing.length,
        presentArtifacts: present,
        artifactCounts: {
          missing: missing.length,
          unknown: unknown.length,
          excluded: excluded.length,
        },
        missingArtifacts: missing.length ? missing : undefined,
        unknownArtifacts: unknown.length ? unknown : undefined,
        excludedArtifacts: excluded.length ? excluded : undefined,
        artifactSource: owned ? "native" : undefined,
        nativeChangedFiles: first?.changedFiles,
      });
    });
    args.onSettled?.();
  })();
  return true;
}

export function waveArtifactFactsOf(
  wave: WaveState,
): WaveArtifactFacts | undefined {
  if (
    !wave.checkedArtifacts &&
    !wave.unknownArtifacts?.length &&
    !wave.excludedArtifacts?.length
  )
    return undefined;
  return {
    checked: wave.checkedArtifacts ?? 0,
    missing: wave.missingArtifacts ?? [],
    unknown: wave.unknownArtifacts ?? [],
    excluded: wave.excludedArtifacts ?? [],
    source: wave.artifactSource,
  };
}

/** Swaps the probe's IO. Tests only; call with no argument to restore. */
export function setWaveArtifactProbeIoForTests(
  next?: Partial<WaveArtifactProbeIo>,
): void {
  io = next ? { ...defaultIo, ...next } : defaultIo;
}

/** Clears the process-local guards. Tests only. */
export function resetWaveArtifactProbeForTests(): void {
  inFlightProbes.clear();
  io = defaultIo;
}
