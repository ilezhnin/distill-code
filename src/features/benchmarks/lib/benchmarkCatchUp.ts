// A catch-up run fills the gaps of one leaderboard row. The row carries the
// configuration its newest attempt observed, including that attempt's runtime
// revision, which the runner refuses once the runtime changed. Catch-up
// therefore re-selects the row's model from today's inventory.
import type {
  Configuration,
  InventoryModel,
  LeaderboardRow,
  RunSummary,
} from "../types";
import { onMovingAlias } from "./benchmarkBoards";
import { CLI_DEFAULT_EFFORT, explicitEfforts } from "./benchmarkEffort";

export type CatchUpResolution =
  | { configuration: Configuration }
  /**
   * `variantMissing`: the model is offered, but not the longer-context
   * variant the row was measured on (Claude Code's `[1m]` ids come and go
   * with the account's entitlement), which is another row.
   */
  | { issue: "missing" | "changed" | "variantMissing" }
  | { issue: "unavailable"; reason: string | null };

/** Claude Code's longer-context variant of a model id: `opus[1m]` of `opus`. */
const CONTEXT_VARIANT = /\[1m\]$/;

/** The model a longer-context variant id is a variant of, or null. */
function variantBaseModelId(modelId: string): string | null {
  return CONTEXT_VARIANT.test(modelId)
    ? modelId.replace(CONTEXT_VARIANT, "")
    : null;
}

/** An evidence label still retries through the original text profile. */
function executionProfile(profile: string): string {
  return profile === "native_text_auxiliary" ? "native_text" : profile;
}

/** The execution profiles a model's tests run on, text first. */
export const EXECUTION_PROFILES = [
  "native_text",
  "protected_repository",
] as const;
export type ExecutionProfile = (typeof EXECUTION_PROFILES)[number];

/**
 * The profile a test runs on (repository::is_repository_case): a repository
 * case on the model's repository configuration, every other on its text one.
 */
export function executionProfileOf(manifest: {
  evaluator: { kind: string };
}): ExecutionProfile {
  return manifest.evaluator.kind === "repository"
    ? "protected_repository"
    : "native_text";
}

/** Inventory groups a model's profiles, but keeps accounts and moving aliases distinct. */
export function inventoryKey(c: Configuration): string {
  return JSON.stringify([
    c.providerId,
    c.accountId,
    c.modelId,
    onMovingAlias(c) ? (c.modelName ?? null) : null,
    c.billingMode,
  ]);
}

/** The row's model, effort and billing, pinned to today's runtime. */
export function resolveCatchUpConfiguration(
  row: Configuration,
  inventory: InventoryModel[],
): CatchUpResolution {
  if (row.fastMode) return { issue: "changed" };
  const profile = executionProfile(row.executionProfile);
  const offered = (modelId: string) =>
    inventory.find(
      (entry) =>
        entry.configuration.providerId === row.providerId &&
        entry.configuration.accountId === row.accountId &&
        entry.configuration.modelId === modelId &&
        entry.configuration.executionProfile === profile,
    );
  const key = inventoryKey(row);
  const model = inventory.find(
    (entry) =>
      entry.configuration.executionProfile === profile &&
      inventoryKey(entry.configuration) === key,
  );
  if (!model) {
    const listed = offered(row.modelId);
    if (listed && listed.configuration.billingMode !== row.billingMode)
      return { issue: "changed" };
    const base = variantBaseModelId(row.modelId);
    return { issue: base && offered(base) ? "variantMissing" : "missing" };
  }
  // Listed but blocked, for example while a changed runtime awaits verification.
  if (!model.available)
    return { issue: "unavailable", reason: model.reason ?? null };
  // The row's own level, which the model must still list. A model with an
  // effort control never runs unset, and the CLI's "default" names no level,
  // so a row measured at it cannot run again.
  const effort = row.effort || null;
  if (
    effort === CLI_DEFAULT_EFFORT ||
    (effort
      ? !model.efforts.includes(effort)
      : explicitEfforts(model.efforts).length > 0) ||
    model.configuration.fastMode === true
  )
    return { issue: "changed" };
  const fastMode = model.supportsFastMode ? (row.fastMode ?? null) : null;
  const configuration: Configuration = {
    ...row,
    effort,
    fastMode,
    // The observed profile may carry an evidence label the runner never accepts.
    executionProfile: model.configuration.executionProfile,
    inventoryRevision: model.configuration.inventoryRevision,
    modelName: model.configuration.modelName ?? row.modelName ?? null,
  };
  configuration.id = JSON.stringify([key, effort, fastMode, profile]);
  return { configuration };
}

/** Run states after which no further attempt starts. */
const FINISHED_RUN_STATES = new Set(["completed", "cancelled", "cancelling"]);

/** An effort as the ledger keys it: none and "default" are one cell. */
function ledgerEffort(effort: string | null | undefined): string {
  return !effort || effort === "default" ? "default" : effort;
}

/**
 * Whether a requested configuration produces attempts for this row. A request
 * that left effort or fast mode to the provider lands on what its attempts
 * acknowledged; before any has run, it may land on any of them.
 */
export function requests(
  requested: Configuration,
  row: Configuration,
  run: RunSummary,
): boolean {
  // A row stands for a model on every account of its provider, so a run
  // that went on on another account still plans the row's gaps; another
  // billing mode is another row.
  if (
    requested.providerId !== row.providerId ||
    requested.modelId !== row.modelId ||
    requested.billingMode !== row.billingMode ||
    executionProfile(requested.executionProfile) !==
      executionProfile(row.executionProfile)
  )
    return false;
  const observed = (run.observedSelections ?? []).filter(
    (selection) => selection.configurationId === requested.id,
  );
  const effort =
    ledgerEffort(requested.effort) !== "default"
      ? requested.effort === row.effort
      : observed.length === 0 ||
        observed.some(
          (selection) =>
            ledgerEffort(selection.effort) === ledgerEffort(row.effort),
        );
  const fastMode =
    requested.fastMode != null
      ? requested.fastMode === (row.fastMode ?? false)
      : observed.length === 0 ||
        observed.some(
          (selection) =>
            (selection.fastMode ?? false) === (row.fastMode ?? false),
        );
  return effort && fastMode;
}

/**
 * Splits the row's gaps into cases a catch-up may still run and cases an
 * unfinished run already plans for this model, so no gap is paid for twice.
 */
export function catchUpCases(
  row: LeaderboardRow,
  runs: RunSummary[],
): { owed: string[]; queuedRunId: string | null } {
  const missing = new Set(row.missingVersionIds);
  const queued = new Set<string>();
  let queuedRun: RunSummary | null = null;
  for (const run of runs) {
    if (run.request.preview || FINISHED_RUN_STATES.has(run.state)) continue;
    const matching = new Set(
      run.request.configurations
        .filter((entry) => requests(entry, row.configuration, run))
        .map((entry) => entry.id),
    );
    if (matching.size === 0) continue;
    // A run never retries a cell it settled, scored or not, so only its open
    // cells still plan the gap. A summary without open cells predates them
    // and counts the whole request.
    const planned = run.openCells
      ? run.openCells
          .filter((cell) => matching.has(cell.configurationId))
          .map((cell) => cell.versionId)
      : run.request.versionIds;
    const covered = planned.filter((id) => missing.has(id));
    if (covered.length === 0) continue;
    for (const id of covered) queued.add(id);
    if (!queuedRun || run.createdAt > queuedRun.createdAt) queuedRun = run;
  }
  return {
    owed: row.missingVersionIds.filter((id) => !queued.has(id)),
    queuedRunId: queuedRun?.id ?? null,
  };
}

/**
 * Whether a run planned `planned` on a runtime today's inventory no longer
 * lists: the runner refuses every further test of it, so resuming or
 * finishing the run can only fail and a new run is the way on.
 */
export function stalePin(
  planned: Configuration,
  inventory: InventoryModel[],
): boolean {
  const today = resolveCatchUpConfiguration(planned, inventory);
  return (
    "configuration" in today &&
    planned.inventoryRevision != null &&
    today.configuration.inventoryRevision != null &&
    planned.inventoryRevision !== today.configuration.inventoryRevision
  );
}
