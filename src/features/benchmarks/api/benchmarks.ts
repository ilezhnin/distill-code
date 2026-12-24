import type {
  HistorySnapshot,
  ModelHistoryViewPoint,
} from "../hooks/useBenchmarks";
import type {
  WorkflowCampaign,
  WorkflowCampaignRequest,
  WorkflowCampaignReport,
} from "../lib/workflowCampaign";
import type {
  SelectorFitRequest,
  SelectorFitSummary,
  SelectorFitArtifact,
  SelectorPredictionRequest,
  SelectorPrediction,
} from "../lib/benchmarkLearning";
import type { SessionNotification } from "@agentclientprotocol/sdk";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { REQUIRED_REPETITIONS } from "../lib/benchmarkPlan";
import type {
  Attempt,
  AttemptSummary,
  BoardRow,
  DesignEntry,
  BenchmarkDefinition,
  BenchmarkDefinitionSummary,
  BenchmarkChange,
  BenchmarkDraft,
  BenchmarkDiagnosticPage,
  BenchmarkEvent,
  BenchmarkRun,
  BenchmarkVersion,
  CarryActivity,
  CarryStatus,
  CandidateObservation,
  CaseStats,
  HomeAdvantageReport,
  SelectorHarnessQuery,
  SelectorHarnessReport,
  Capability,
  Configuration,
  CatalogEntry,
  InventoryModel,
  JudgeCalibration,
  JudgePoolEntry,
  JudgePoolStatus,
  PoolRelease,
  ProviderDataUse,
  RunPreview,
  RunRequest,
  SandboxSetupAction,
  SandboxSetupProgress,
  SandboxSetupState,
  SandboxSignInClosed,
  SandboxSignInState,
  WorkflowPolicyRunRequest,
  WorkflowTrace,
  RunSummary,
  ValidationReport,
} from "../types";
import type {
  ExportResult,
  LeaderboardReport,
  LeaderboardRow,
  ResultQuery,
  Schedule,
  UsageLedgerEntry,
  RoutingEvidence,
  RoutingEvidenceQuery,
} from "../types";

/**
 * Whether an error is the sandbox refusing to start work for now (its CPU
 * or memory line, a busy broker): the request is asked again later, nothing
 * failed.
 */
export function isRefusal(error: unknown): boolean {
  return (
    error != null &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "resource_busy"
  );
}

export function benchmarkErrorMessage(error: unknown): string {
  if (error && typeof error === "object" && "message" in error)
    return String(error.message);
  return String(error);
}

async function listCompletedDesigns(
  query: ResultQuery,
): Promise<DesignEntry[]> {
  const entries = (
    await invoke<DesignEntry[]>("benchmark_list_designs", { query })
  ).filter((entry) => entry.phase === "terminal" && entry.score != null);
  const legacy = entries.filter((entry) => entry.completedRepetitions == null);
  const ungrouped = entries.filter(
    (entry) => entry.definitionId == null || entry.publishedAt == null,
  );
  if (legacy.length > 0 || ungrouped.length > 0) {
    // The UI may update while an older backend finishes a paid run. Read its
    // existing scoring endpoint until it can restart without losing that work.
    const definitions = await benchmarkApi.listDefinitions();
    const versions = new Map(
      definitions.flatMap((definition) =>
        definition.versions.map((version) => [version.id, version] as const),
      ),
    );
    // The catalog lists only the newest definitions. An older measurement
    // still belongs to its original published version.
    for (const { versionId } of [...legacy, ...ungrouped]) {
      if (!versions.has(versionId))
        versions.set(versionId, await benchmarkApi.getVersion(versionId));
    }
    for (const entry of ungrouped) {
      const version = versions.get(entry.versionId);
      if (!version) throw new Error("Published design version not found");
      entry.definitionId = version.definitionId;
      entry.publishedAt = version.publishedAt;
    }
    await Promise.all(
      [...new Set(legacy.map((entry) => entry.runId))].map(async (id) => {
        const run = await benchmarkApi.getRun(id);
        const own = legacy.filter((entry) => entry.runId === id);
        const attempts = run.attempts.filter((attempt) =>
          own.some(
            (entry) =>
              entry.versionId === attempt.versionId &&
              entry.configuration.id === attempt.configuration.id,
          ),
        );
        const scored = new Set<string>();
        for (let offset = 0; offset < attempts.length; offset += 100) {
          const summaries = await benchmarkApi.listAttempts({
            runId: id,
            attemptIds: attempts.slice(offset, offset + 100).map((a) => a.id),
            asOf: query.asOf,
            limit: 100,
          });
          for (const attempt of summaries) {
            if (attempt.phase === "terminal" && attempt.score != null)
              scored.add(attempt.id);
          }
        }
        for (const entry of own) {
          entry.requiredRepetitions = Math.max(
            REQUIRED_REPETITIONS,
            run.request.repetitions,
            versions.get(entry.versionId)?.manifest.repetitions ?? Infinity,
          );
          entry.completedRepetitions = new Set(
            attempts
              .filter(
                (attempt) =>
                  attempt.versionId === entry.versionId &&
                  attempt.configuration.id === entry.configuration.id &&
                  scored.has(attempt.id),
              )
              .map((attempt) => attempt.repetition),
          ).size;
        }
      }),
    );
  }
  return entries.filter(
    (entry) =>
      (entry.completedRepetitions ?? 0) >=
      Math.max(REQUIRED_REPETITIONS, entry.requiredRepetitions ?? Infinity),
  );
}

export const benchmarkApi = {
  fitSelector: (request: SelectorFitRequest) =>
    invoke<SelectorFitSummary>("benchmark_fit_selector", { request }),
  listSelectorFits: () =>
    invoke<SelectorFitSummary[]>("benchmark_list_selector_fits"),
  getSelectorFit: (id: string) =>
    invoke<SelectorFitArtifact>("benchmark_get_selector_fit", { id }),
  predictSelector: (id: string, request: SelectorPredictionRequest) =>
    invoke<SelectorPrediction>("benchmark_predict_selector", { id, request }),
  /** Summaries; read a test's contents with getDefinition or getVersion. */
  listDefinitions: () =>
    invoke<BenchmarkDefinitionSummary[]>("benchmark_list_definitions"),
  getDefinition: (id: string) =>
    invoke<BenchmarkDefinition>("benchmark_get_definition", { id }),
  getVersion: (id: string) =>
    invoke<BenchmarkVersion>("benchmark_get_version", { id }),
  saveDraft: (
    id: string | null,
    expectedRevision: number | null,
    draft: BenchmarkDraft,
  ) =>
    invoke<BenchmarkDefinition>("benchmark_save_draft", {
      id,
      expectedRevision,
      draft,
    }),
  validateDraft: (draft: BenchmarkDraft) =>
    invoke<ValidationReport>("benchmark_validate_draft", { draft }),
  publishVersion: (id: string, expectedRevision: number) =>
    invoke<BenchmarkVersion>("benchmark_publish_version", {
      id,
      expectedRevision,
    }),
  /**
   * Publishes a definition as the next version of the test of its name,
   * keeping that test's measured answers; only the evaluator may differ.
   */
  republishEvaluator: (draft: BenchmarkDraft) =>
    invoke<BenchmarkVersion>("benchmark_republish_evaluator", { draft }),
  /** Starts evaluating the saved answers a version carries; no model call. */
  evaluateCarried: (versionId: string) =>
    invoke<CarryStatus>("benchmark_evaluate_carried", { versionId }),
  carryStatus: (versionId: string) =>
    invoke<CarryStatus>("benchmark_carry_status", { versionId }),
  /** Every test with saved answers left to evaluate, running or stopped. */
  carryActivity: () => invoke<CarryActivity[]>("benchmark_carry_activity"),
  duplicateDefinition: (id: string) =>
    invoke<BenchmarkDefinition>("benchmark_duplicate_definition", { id }),
  archiveDefinition: (id: string, archived: boolean) =>
    invoke<BenchmarkDefinition>("benchmark_archive_definition", {
      id,
      archived,
    }),
  generateVariant: (family: string, seed: number) =>
    invoke<BenchmarkDraft>("benchmark_generate_variant", { family, seed }),
  importDefinition: (draft: BenchmarkDraft) =>
    invoke<BenchmarkDefinition>("benchmark_import_definition", { draft }),
  previewRun: (request: RunRequest) =>
    invoke<RunPreview>("benchmark_preview_run", { request }),
  previewWorkflowPolicy: (request: WorkflowPolicyRunRequest) =>
    invoke<RunPreview>("benchmark_preview_workflow_policy", { request }),
  freezeWorkflowCampaign: (request: WorkflowCampaignRequest) =>
    invoke<WorkflowCampaign>("benchmark_freeze_workflow_campaign", { request }),
  listWorkflowCampaigns: () =>
    invoke<WorkflowCampaign[]>("benchmark_list_workflow_campaigns"),
  getWorkflowCampaign: (id: string) =>
    invoke<WorkflowCampaign>("benchmark_get_workflow_campaign", { id }),
  controlWorkflowCampaign: (
    id: string,
    action: "start" | "pause" | "resume" | "cancel",
  ) =>
    invoke<WorkflowCampaign>("benchmark_control_workflow_campaign", {
      id,
      action,
    }),
  workflowCampaignReport: (id: string) =>
    invoke<WorkflowCampaignReport>("benchmark_workflow_campaign_report", {
      id,
    }),
  startWorkflowPolicy: (request: WorkflowPolicyRunRequest) =>
    invoke<BenchmarkRun>("benchmark_start_workflow_policy", { request }),
  getWorkflowTrace: (rootAttemptId: string) =>
    invoke<WorkflowTrace>("benchmark_get_workflow_trace", { rootAttemptId }),
  startRun: (request: RunRequest, replaceRunId?: string) =>
    invoke<BenchmarkRun>("benchmark_start_run", {
      request,
      ...(replaceRunId ? { replaceRunId } : {}),
    }),
  listRuns: () => invoke<RunSummary[]>("benchmark_list_runs"),
  listAttempts: (query: ResultQuery) =>
    invoke<AttemptSummary[]>("benchmark_list_attempts", { query }),
  listDesigns: listCompletedDesigns,
  getRun: (id: string) => invoke<BenchmarkRun>("benchmark_get_run", { id }),
  pauseRun: (id: string) => invoke<BenchmarkRun>("benchmark_pause_run", { id }),
  resumeRun: (id: string) =>
    invoke<BenchmarkRun>("benchmark_resume_run", { id }),
  cancelRun: (id: string) =>
    invoke<BenchmarkRun>("benchmark_cancel_run", { id }),
  /**
   * Adds tests to a run inside its window and goes on with it; with none, a
   * resume. `configurations` joins the model's configuration of an execution
   * profile the run does not have yet, for added tests of that profile.
   */
  extendRun: (
    id: string,
    versionIds: string[],
    configurations: Configuration[] = [],
  ) =>
    invoke<BenchmarkRun>("benchmark_extend_run", {
      id,
      versionIds,
      configurations,
    }),
  getEvidence: (id: string) =>
    invoke<Attempt>("benchmark_get_evidence", { id }),
  /** The attempt's turn from its sealed evidence, as chat history replays it. */
  getTranscript: (id: string) =>
    invoke<SessionNotification[]>("benchmark_get_transcript", { id }),
  listDiagnostics: (id: string, before: number | null = null, limit = 50) =>
    invoke<BenchmarkDiagnosticPage>("benchmark_list_diagnostics", {
      id,
      before,
      limit,
    }),
  eventsSince: (afterSequence: number) =>
    invoke<BenchmarkEvent[]>("benchmark_events_since", { afterSequence }),
  getCapabilities: () => invoke<Capability[]>("benchmark_get_capabilities"),
  getCandidateObservations: () =>
    invoke<CandidateObservation[]>("benchmark_get_candidate_observations"),
  listCatalog: () => invoke<CatalogEntry[]>("benchmark_list_catalog"),
  saveCatalogEntry: (entry: CatalogEntry) =>
    invoke<CatalogEntry>("benchmark_save_catalog_entry", { entry }),
  deleteCatalogEntry: (id: string) =>
    invoke<void>("benchmark_delete_catalog_entry", { id }),
  /**
   * The leaderboard as it stands, without the scores of judge panels that
   * carry one of these marks. Counting it reads every attempt.
   */
  getLeaderboard: (excludeJudgeFlags: readonly string[]) =>
    invoke<LeaderboardReport<BoardRow>>("benchmark_get_leaderboard", {
      excludeJudgeFlags,
    }),
  /** The same leaderboard as it was last counted; null before the first. */
  getStoredLeaderboard: (excludeJudgeFlags: readonly string[]) =>
    invoke<LeaderboardReport<BoardRow> | null>(
      "benchmark_get_stored_leaderboard",
      { excludeJudgeFlags },
    ),
  /**
   * A model's row of the leaderboard last counted, with the attempts and
   * cases behind it; null for a model that leaderboard does not name.
   */
  getLeaderboardRow: (excludeJudgeFlags: readonly string[], key: string) =>
    invoke<LeaderboardRow | null>("benchmark_get_leaderboard_row", {
      excludeJudgeFlags,
      key,
    }),
  /** The held-out harness of every query's class: the selector against fixed policies. */
  selectorHarness: (queries: readonly SelectorHarnessQuery[]) =>
    invoke<SelectorHarnessReport[]>("benchmark_selector_harness", { queries }),
  /** The same comparison as it was last counted; null before the first. */
  getStoredSelectorHarness: (queries: readonly SelectorHarnessQuery[]) =>
    invoke<SelectorHarnessReport[] | null>(
      "benchmark_get_stored_selector_harness",
      { queries },
    ),
  /** Discrimination and flakiness of every pool case over the standing cells. */
  getCaseStats: () => invoke<CaseStats[]>("benchmark_get_case_stats"),
  /** The same statistics as they were last counted; null before the first. */
  getStoredCaseStats: () =>
    invoke<CaseStats[] | null>("benchmark_get_stored_case_stats"),
  getHomeAdvantage: (cutoffAt: number | null = null) =>
    invoke<HomeAdvantageReport>("benchmark_get_home_advantage", { cutoffAt }),
  /** The credit limit set for benchmark tests and what they spent so far. */
  getCreditSpend: () =>
    invoke<{ limit: number | null; spent: number }>(
      "benchmark_get_credit_spend",
    ),
  /**
   * The judge pool as the service reads it from the settings document, each
   * entry with its latest calibration for the current recipe and whether it
   * can take seats now, plus every stored calibration.
   */
  judgePool: () => invoke<JudgePoolStatus>("benchmark_judge_pool"),
  /**
   * Starts a calibration of `entry` in the background and returns it running;
   * a change notice follows when it finishes.
   */
  calibrateJudge: (entry: JudgePoolEntry) =>
    invoke<JudgeCalibration>("benchmark_calibrate_judge", { entry }),
  /**
   * What each native provider may do with what benchmark turns send it, as
   * the settings document states or the backend's default holds: one that
   * may train on submitted data runs only train tasks and never judges.
   * Reads the document without starting the benchmark service.
   */
  providerDataUse: () =>
    invoke<ProviderDataUse[]>("benchmark_get_provider_data_use"),
  getHistory: (configuration: Configuration, model = false) =>
    invoke<HistorySnapshot[]>("benchmark_get_history", {
      configuration,
      model,
    }),
  getModelHistoryView: (configuration: Configuration) =>
    invoke<ModelHistoryViewPoint[]>("benchmark_get_model_history_view", {
      configuration,
    }),
  getRoutingEvidence: (query: RoutingEvidenceQuery) =>
    invoke<RoutingEvidence>("benchmark_get_routing_evidence", { query }),
  getUsageLedger: () =>
    invoke<UsageLedgerEntry[]>("benchmark_get_usage_ledger"),
  listReleases: () => invoke<PoolRelease[]>("benchmark_list_releases"),
  /** Freezes live training/held-out versions; the name defaults to the next vN. */
  createRelease: (name: string | null) =>
    invoke<PoolRelease>("benchmark_create_release", { name }),
  submitReview: (
    id: string,
    score: number,
    reason: string,
    criteria: Record<string, number> | null = null,
  ) =>
    invoke<Attempt>("benchmark_submit_review", { id, score, reason, criteria }),
  rescore: (id: string) => invoke<Attempt>("benchmark_rescore", { id }),
  exportDataset: (includeHeldOut: boolean) =>
    invoke<ExportResult>("benchmark_export_dataset", { includeHeldOut }),
  listSchedules: () => invoke<Schedule[]>("benchmark_list_schedules"),
  saveSchedule: (schedule: Schedule) =>
    invoke<Schedule>("benchmark_save_schedule", { schedule }),
  getInventory: (
    providerId: string,
    accountId: string | null,
    refresh = false,
  ) =>
    invoke<InventoryModel[]>("benchmark_get_inventory", {
      providerId,
      accountId,
      refresh,
    }),
  renewPolicyCheck: (providerId: string) =>
    invoke<void>("benchmark_renew_policy_check", { providerId }),
  sandboxSetupStatus: () =>
    invoke<SandboxSetupState>("benchmark_sandbox_setup_status"),
  /** Installs WSL or sets the sandbox up; `providerId` also renews its policy check. */
  runSandboxSetup: (action: SandboxSetupAction, providerId: string | null) =>
    invoke<SandboxSetupState>("benchmark_sandbox_setup_run", {
      action,
      providerId,
    }),
  /**
   * Setup progress while it runs; when it ends, the state it reached (or
   * none when it failed and the status must be asked again).
   */
  listenSandboxSetup: (
    callback: (event: {
      running: SandboxSetupProgress | null;
      state: SandboxSetupState | null;
    }) => void,
  ) =>
    listen<{
      running: SandboxSetupProgress | null;
      state: SandboxSetupState | null;
    }>("benchmark-sandbox-setup", (event) => callback(event.payload)),
  /** Whether the account must sign in inside the sandbox, and whether it has. */
  sandboxSignInStatus: (providerId: string, accountId: string) =>
    invoke<SandboxSignInState>("benchmark_sandbox_sign_in_status", {
      providerId,
      accountId,
    }),
  /** Opens the window in which the operator signs the account in inside the sandbox. */
  openSandboxSignIn: (providerId: string, accountId: string) =>
    invoke<SandboxSignInState>("benchmark_sandbox_sign_in", {
      providerId,
      accountId,
    }),
  /** A sign-in window closed, with the account's state after it. */
  listenSandboxSignIn: (callback: (event: SandboxSignInClosed) => void) =>
    listen<SandboxSignInClosed>("benchmark-sandbox-sign-in", (event) =>
      callback(event.payload),
    ),
  listen: (callback: (change: BenchmarkChange) => void) =>
    listen<BenchmarkChange>("benchmark-changed", (event) =>
      callback(event.payload),
    ),
};
