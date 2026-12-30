export interface Evaluator {
  kind: string;
  expected: string;
  rubric: string;
  revision: string;
  knownGood: string;
  knownBad: string;
}
export interface BenchmarkDraft {
  schemaVersion: number;
  name: string;
  description: string;
  category: string;
  taskFamily: string;
  split: string;
  prompt: string;
  source: string;
  license: string;
  executionProfile: string;
  measurementProfile: string;
  evaluator: Evaluator;
  permissions: { tools: string[]; network: boolean; context: string };
  limits: {
    timeoutSeconds: number;
    maxTurns: number;
    maxArtifactBytes: number;
  };
  repetitions: number;
  fixtures: { path: string; content: string }[];
  environment: unknown;
  workClassId: string;
  roleId: string | null;
  facets: TaskFacets;
  rolePrompt: string;
  roleContextHash: string;
  entryState: EntryState | null;
  workflow: WorkflowSpec | null;
}
export interface TaskFacets {
  language?: string | null;
  domain?: string | null;
  difficulty?: string | null;
  inputBytes?: number | null;
  outputFormat?: string | null;
}
export interface EntryState {
  schemaVersion: number;
  rootTaskId: string;
  stepId: string;
  parentStepId: string | null;
  fixtureSnapshotHash: string;
  conversationPrefix: string;
  previousReports: string[];
  remainingBudgetSeconds: number;
  contentHash: string;
}
export interface WorkflowSpec {
  schemaVersion: number;
  driverRevision: string;
  steps: {
    id: string;
    prompt: string;
    includePreviousOutput: boolean;
    /** Schema 2: this step's own role, class and time allowance. */
    scope?: WorkflowScope | null;
  }[];
}
export interface WorkflowScope {
  roleId: string;
  rolePrompt: string;
  workClassId: string;
  purpose: "implement" | "review" | "closing_qa";
  stepBudgetSeconds: number;
}
export interface BenchmarkVersion {
  id: string;
  definitionId: string;
  contentHash: string;
  publishedAt: number;
  manifest: BenchmarkDraft;
  /**
   * The version whose cells this one carries: published with only the
   * evaluator changed, at the operator's request to keep the measured
   * answers. An ordinary publication carries nothing.
   */
  carriesFrom?: string | null;
}
/** How far a version's evaluator has come through the answers it carries. */
export interface CarryStatus {
  versionId: string;
  /** Saved answers with a verdict to replace. */
  total: number;
  /** Of them, the ones this version's evaluator has evaluated. */
  evaluated: number;
  running: boolean;
  lastError?: string | null;
}
/** A test whose current version has saved answers left to evaluate. */
export interface CarryActivity extends CarryStatus {
  definitionId: string;
  name: string;
}
export interface BenchmarkDefinition {
  id: string;
  draftRevision: number;
  archived: boolean;
  /** When it was archived; null when live or archived before this was recorded. */
  archivedAt: number | null;
  /** Earlier archive periods a restore closed, as [archivedAt, restoredAt]; omitted when none. */
  archiveHistory?: [number, number][];
  draft: BenchmarkDraft;
  versions: BenchmarkVersion[];
}
/**
 * The listed part of a manifest, under the same paths, so a full manifest
 * reads as one too. Of the environment only `authoredBy`, `judgeSamples`, the seats of
 * `judgePanel.judges` (provider, model, effort), `splitGroup` and
 * `generator.family` are listed; fetch the version for anything else.
 */
export interface BenchmarkManifestSummary {
  name: string;
  category: string;
  taskFamily: string;
  split: string;
  executionProfile: string;
  measurementProfile: string;
  evaluator: Pick<Evaluator, "kind" | "revision">;
  limits: BenchmarkDraft["limits"];
  repetitions: number;
  workClassId: string;
  roleId: string | null;
  roleContextHash: string;
  facets: TaskFacets;
  entryState: Pick<EntryState, "contentHash"> | null;
  workflow: {
    steps: {
      id: string;
      scope?: Omit<WorkflowScope, "rolePrompt"> | null;
    }[];
  } | null;
  environment: unknown;
}
export interface BenchmarkVersionSummary
  extends Omit<BenchmarkVersion, "manifest"> {
  manifest: BenchmarkManifestSummary;
}
/** What the catalog lists; the test itself loads one definition at a time. */
export interface BenchmarkDefinitionSummary
  extends Omit<BenchmarkDefinition, "draft" | "versions"> {
  draft: BenchmarkManifestSummary;
  versions: BenchmarkVersionSummary[];
}
export interface ValidationReport {
  valid: boolean;
  issues: string[];
}
export interface Configuration {
  id: string;
  providerId: string;
  accountId: string | null;
  modelId: string;
  effort: string | null;
  fastMode: boolean | null;
  billingMode: string;
  executionProfile: string;
  inventoryRevision: string | null;
  /** Display name the bridge reported for the model id, for example "Opus 5.5". */
  modelName?: string | null;
}
export type DiagnosticConfiguration = Omit<Configuration, "id" | "modelName">;
export interface BenchmarkDiagnostic {
  sequence: number;
  firstAt: number;
  lastAt: number;
  occurrences: number;
  runId: string;
  attemptId: string;
  phase: string;
  stage: string;
  code: string;
  message: string;
  candidate: DiagnosticConfiguration;
  judge: DiagnosticConfiguration | null;
  context: Record<string, unknown>;
}
export interface BenchmarkDiagnosticPage {
  items: BenchmarkDiagnostic[];
  nextBefore: number | null;
}
/** Exact authorship identity; account, speed and runtime do not affect it. */
export type BenchmarkAuthor = Pick<
  Configuration,
  "providerId" | "modelId" | "effort"
>;
export interface WorkflowPolicy {
  modelId: string;
  mode: "learned" | "aggregate" | "persona" | "fixed";
  candidates: Configuration[];
  priorIds: string[];
  fixedCandidateId: string | null;
  minQuality: number;
}

export interface WorkflowPolicyRunRequest {
  executionLimits?: RunRequest["executionLimits"];
  requestKey: string;
  versionIds: string[];
  policy: WorkflowPolicy;
  repetitions: number;
  timeoutSeconds: number;
  maxExecutions: number;
}

export interface WorkflowTiming {
  rawElapsedMs: number;
  accountSlotWaitMs: number;
  executionElapsedMs: number;
}

export interface WorkflowTrace {
  timing?: WorkflowTiming;
  timingError?: string;
  root: Attempt;
  policy: WorkflowPolicy | null;
  steps: {
    index: number;
    id: string;
    parentId: string | null;
    entry: EntryState;
    prompt: string;
    attempt: Attempt;
    inputHash: string | null;
    executorDecision: import("./lib/executorSelection").ExecutorDecision | null;
  }[];
}

export interface RunRequest {
  /** Use each single-step rubric's declared panel. Omit for ordinary ratings. */
  judgePolicy?: "frozen_when_declared";
  executionLimits?: {
    retryPolicy?: "none" | "automatic";
    /** Latest runner admission time; accepted turns retain their time budget. */
    dispatchNotAfterMs?: number;
  };
  workflowPolicy?: WorkflowPolicy;
  requestKey: string;
  versionIds: string[];
  configurations: Configuration[];
  repetitions: number;
  timeoutSeconds: number;
  maxExecutions: number;
  preview: boolean;
  /**
   * Attempts of one configuration in flight at once, recorded by the service
   * at admission: 0 for as many as the account's pace and the sandbox admit
   * (the default), a number when the operator bounds it; absent on runs
   * admitted before it was recorded (one at a time).
   */
  parallelism?: number;
  /**
   * How the run treats a cell whose candidate wrote the case, recorded by
   * the service at admission. Absent on runs admitted before author cells
   * were measured: those never planned them.
   */
  authorPolicy?: string;
}
export interface RunPreview {
  valid: boolean;
  issues: string[];
  executionCount: number;
  estimatedCost: number | null;
  costReason: string;
  /** The cases in the order the run would dispatch them, each once. */
  executionOrder?: string[];
}
export interface BenchmarkRun {
  id: string;
  state: string;
  revision: number;
  createdAt: number;
  updatedAt: number;
  /** When the run's window closed and its cells became final; absent while it is open. */
  bakedAt?: number | null;
  /** Time the run spent paused before its current pause: its window leaves it out. */
  pausedMs?: number;
  /** When the run's current pause began. */
  pausedSince?: number | null;
  request: RunRequest;
  attempts: Attempt[];
}
export interface RunSummary {
  id: string;
  state: string;
  revision: number;
  createdAt: number;
  updatedAt: number;
  /** When the run's window closed and its cells became final; absent while it is open. */
  bakedAt?: number | null;
  /** Time the run spent paused before its current pause: its window leaves it out. */
  pausedMs?: number;
  /** When the run's current pause began. */
  pausedSince?: number | null;
  request: RunRequest;
  attemptCount: number;
  settledCount: number;
  /**
   * The run's cells, one configuration measuring one case, and those with
   * every repetition settled; absent on a summary an older host wrote.
   */
  cellCount?: number;
  settledCellCount?: number;
  /** What each requested configuration's attempts acknowledged while the run can still start attempts. */
  observedSelections: ObservedRunSelection[];
  /** The cells an unfinished run still has a non-terminal attempt in; absent on older summaries. */
  openCells?: OpenRunCell[];
  /** A judging failure during a run, or why the run waits for the operator. */
  attention?: { outcome: string | null; reason: string } | null;
  /** Latest transient provider issue, announced once without a persistent banner. */
  warning?: {
    attemptId: string;
    occurredAt: number;
    kind: "rate_limited" | "provider_overloaded" | "quota_wait";
  } | null;
  /** Recorded result of the sole retained terminal workflow root, independent of run lifecycle. */
  workflowResult?: { outcome: string; reason: string | null } | null;
  /** Entered workflows still executing or collecting; absent on older hosts. */
  workflowActivity?: WorkflowActivity[];
}
/** Summary metadata only: no prompts, outputs, decisions, or grading evidence. */
export interface WorkflowActivity {
  rootAttemptId: string;
  versionId: string;
  repetition?: number;
  phase: string;
  outcome: string | null;
  steps: WorkflowActivityStep[];
}
export interface WorkflowActivityStep {
  attemptId: string;
  index: number;
  phase: string;
  outcome: string | null;
  startedAt: number | null;
  finishedAt: number | null;
  sessionId: string | null;
  hostRunId: string | null;
  configuration: Configuration;
}
/** A requested configuration and case an unfinished run has yet to settle. */
export interface OpenRunCell {
  configurationId: string;
  versionId: string;
  /** An attempt of the cell is in flight or awaits its judges. */
  running?: boolean;
  /**
   * How long a turn of its case lasts beside the run's repository turns, in
   * thousandths of their mean; absent where no earlier run says so.
   */
  length?: number;
}
/** The effort and fast mode a requested configuration ran with in one run. */
export interface ObservedRunSelection {
  configurationId: string;
  effort: string | null;
  fastMode: boolean | null;
}
/** The human verdict behind a creative rendering. */
export interface DesignReview {
  score: number;
  reason: string;
  details: Record<string, number> | null;
  createdAt: number;
}
/** One panel member's verdict on a rendering. */
export interface DesignJudge {
  configuration: Configuration;
  score: number;
  reason: string;
  details: Record<string, number> | null;
}
/** The newest rendering of one published brief version by one configuration. */
export interface DesignEntry {
  /** Absent on an older backend still running an active measurement. */
  requiredRepetitions?: number;
  completedRepetitions?: number;
  attemptId: string;
  runId: string;
  runCreatedAt: number;
  definitionId: string;
  publishedAt: number;
  versionId: string;
  name: string;
  taskFamily: string;
  difficulty: string | null;
  outputFormat: string | null;
  configuration: Configuration;
  phase: string;
  outcome: string | null;
  output: string | null;
  finishedAt: number | null;
  durationMs: number | null;
  outputTokens: number | null;
  cost: number | null;
  review: DesignReview | null;
  judges: DesignJudge[];
  /** The score the leaderboard reads: the human review, else the judges' median. */
  score: number | null;
  /** The image the judges scored; absent on an older backend. */
  rendering?: string | null;
  /** Every scored rendering of this brief by this model, newest first. */
  points?: DesignPoint[];
}
/** One scored rendering behind a design card: its own image, score and cost. */
export interface DesignPoint {
  attemptId: string;
  runId: string;
  repetition: number;
  finishedAt: number | null;
  durationMs: number | null;
  cost: number | null;
  score: number | null;
  judges: number;
  rendering: string | null;
}
export interface AttemptSummary {
  id: string;
  runId: string;
  versionId: string;
  modelId: string;
  repetition: number;
  phase: string;
  outcome: string | null;
  finishedAt: number | null;
  durationMs: number | null;
  outputTokens: number | null;
  cost: number | null;
  /** The model the attempt's usage named as the one that answered. */
  resolvedModel?: string | null;
  /** The score the leaderboard counts, 0 to 1; null while unscored. */
  score?: number | null;
}
export interface TokenUsage {
  input: number | null;
  output: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
  reasoning: number | null;
  cost: number | null;
  schema: string;
}
export interface Artifact {
  kind: string;
  path: string;
  hash: string;
  label: string;
}
export interface Evaluation {
  id: string;
  evaluatorRevision: string;
  verdict: string;
  score: number | null;
  reason: string;
  createdAt: number;
  provenance: string;
  artifacts: Artifact[];
  /** Criterion scores and versioned evaluator metadata. */
  details?: Record<string, unknown> | null;
  /** The panel member behind a judge verdict. */
  judge?: Configuration | null;
  usage?: TokenUsage | null;
}
export interface Attempt {
  id: string;
  runId: string;
  versionId: string;
  configuration: Configuration;
  repetition: number;
  phase: string;
  outcome: string | null;
  reason: string | null;
  /**
   * When the runner tries a test it put back in the queue again, where it
   * knows: a usage limit's reset or retry, a sign-in's renewal.
   */
  waitUntil?: number | null;
  sessionId: string | null;
  hostRunId: string | null;
  observed: Configuration | null;
  startedAt: number | null;
  finishedAt: number | null;
  durationMs: number | null;
  output: string | null;
  evidenceHash: string | null;
  usage: TokenUsage;
  evaluations: Evaluation[];
  eventCursor: number;
  workflowSteps: WorkflowStepEvidence[];
  /** Durable active and queue intervals, absent on older attempts. */
  activity?: AttemptActivity | null;
  phaseTimes?: Record<string, number> | null;
  /**
   * The model the provider's usage named as the one that answered: what an
   * alias such as Claude's `sonnet` resolved to. Absent where it named none.
   */
  resolvedModel?: string | null;
}
export interface ActivitySpan {
  kind: "execution" | "waiting";
  startedAt: number;
  finishedAt: number | null;
}
export interface AttemptActivity {
  recordedFrom: number;
  complete?: boolean;
  spans: ActivitySpan[];
}
export interface WorkflowStepEvidence {
  rootTaskId: string;
  stepId: string;
  parentStepId: string | null;
  entryStateHash: string;
  attemptId: string;
  sessionId: string | null;
  hostRunId: string | null;
  evidenceHash: string | null;
  outcome: string | null;
}
export interface BenchmarkEvent {
  sequence: number;
  entityId: string;
  kind: string;
  createdAt: number;
}
/**
 * The service's notice of committed events: the newest sequence and the
 * entities they changed (runs, definitions, campaigns). Without `entityIds`
 * everything may have changed.
 */
export interface BenchmarkChange {
  sequence: number;
  entityIds?: string[];
}
/** What stands between this computer and a benchmark sandbox this build accepts. */
export type SandboxSetupStage =
  | "unsupported"
  | "wslMissing"
  | "restartRequired"
  | "virtualizationOff"
  | "notSetUp"
  | "needsRepair"
  | "lowDisk"
  | "busy"
  | "unavailable"
  | "ready";
/** What the app can do about a stage itself. */
export type SandboxSetupAction = "installWsl" | "setUp";
export type SandboxSetupStep =
  | "checking"
  | "installingWsl"
  | "creatingDistribution"
  | "restoringDistribution"
  | "provisioning"
  | "updatingHelpers"
  | "verifyingBrowser"
  | "checkingPolicy";
export interface SandboxSetupProgress {
  step: SandboxSetupStep;
  /** The last line the step printed. */
  line: string | null;
  /** The last lines of the whole setup, oldest first. */
  log: string[];
  startedAt: number;
}
export interface SandboxSetupState {
  stage: SandboxSetupStage;
  action: SandboxSetupAction | null;
  detail: string | null;
  running: SandboxSetupProgress | null;
}
/** What an account needs from the sandbox's own sign-in (Kimi keeps one there). */
export interface SandboxSignInState {
  /** The provider's sandbox sessions sign in with a grant the sandbox keeps. */
  required: boolean;
  /** Whether the sandbox holds the account's sign-in; null when unknown. */
  signedIn: boolean | null;
  /** A sign-in window for the account is open now. */
  open: boolean;
}
/** A sign-in window closed: the account's state after it. */
export interface SandboxSignInClosed {
  providerId: string;
  accountId: string;
  state: SandboxSignInState;
}
export interface Capability {
  providerId: string;
  executionProfile: string;
  supported: boolean;
  reason: string;
  /** The fixed account id of the provider CLI's own sign-in, if it has one. */
  cliAccountId?: string | null;
}
/** One effective-dated fact about a model: list prices, context size, display overrides. */
export interface CatalogEntry {
  id: string;
  kind: string;
  providerId: string | null;
  needle: string;
  displayName: string | null;
  vendor: string | null;
  inputPerMillion: number | null;
  outputPerMillion: number | null;
  cacheReadPerMillion: number | null;
  cacheWritePerMillion: number | null;
  /** The window the harness runs the model with: its bridge or CLI default, not the API maximum. */
  contextTokens: number | null;
  /** The model's full window on the vendor's API, when larger than the one the harness runs. */
  maxContextTokens: number | null;
  effectiveFrom: number;
  checkedAt: number;
  source: string;
  createdAt: number;
}
/** One recorded inventory probe: which models a provider listed, and how it named them. */
export interface CandidateObservation {
  id: string;
  capturedAt: number;
  providerId: string;
  accountId: string | null;
  models: InventoryModel[];
  authoritative: boolean;
}
export interface InventoryModel {
  configuration: Configuration;
  name: string;
  efforts: string[];
  supportsFastMode: boolean;
  available: boolean;
  reason: string | null;
}
export interface ResultQuery {
  runId?: string | null;
  versionIds?: string[] | null;
  attemptIds?: string[] | null;
  /** The ledger as it stood at this time. */
  asOf?: number | null;
  offset?: number | null;
  limit?: number | null;
}
/** A row as every list of models shows it. */
export interface BoardRow {
  configuration: Configuration;
  passed: number;
  scored: number;
  attempted: number;
  planned: number;
  /** Cases whose cell holds every required repetition; a rank needs all. */
  complete?: number;
  quality: number | null;
  medianDurationMs: number | null;
  medianOutputTokens: number | null;
  cost: number | null;
  /** Some repetition behind `cost` had a price: no cost is unknown spend. */
  priced?: boolean;
  measuredAt: number | null;
  /**
   * One scale for every board, computed by the service: the mean of the
   * measured class boards, points out of 1000. A class board is the mean
   * over its cases of reliability (every repetition passed) weighted with
   * how fast and how cheaply the case was solved against its record.
   */
  points: number | null;
  /** Mean share of the record speed and cost over the solved cases, 0 to 1. */
  speedShare?: number | null;
  costShare?: number | null;
  status: string;
  reason: string;
  /** Success per work class of the suite, in the cohort's class order. */
  axes: LeaderboardAxis[];
  /** Every model the counted attempts' usage named, sorted. */
  resolvedModels?: string[];
  /** Attempts of this configuration its standing run flew at once. */
  parallelism?: number | null;
  /**
   * The measurement suite this row must cover: its eligible pool cases
   * without the ones an evaluation holds back. Absent on older snapshots.
   */
  suitePlanned?: number;
  /** Suite cases whose cell holds every repetition. */
  suiteComplete?: number;
  /**
   * Those suite cases by their current version, a carried cell under the
   * version that carries it: what a run of this row no longer owes. Absent
   * on older snapshots.
   */
  completeVersionIds?: string[];
  /**
   * The last time the row covered its suite: now when it covers it, else
   * before the suite grew; null when it never did.
   */
  fullyTestedAt?: number | null;
}
/**
 * A row with the attempts and cases behind it. The board leaves these out,
 * as they are most of its size; an opened model loads its own.
 */
export interface LeaderboardRow extends BoardRow {
  comparisonKey?: string;
  /** Exact measured case set; equal counts alone do not make a trend. */
  scoredVersionIds: string[];
  attemptIds: string[];
  /** The attempts whose cases have a score; absent on older snapshots. */
  resultAttemptIds?: string[];
  /**
   * Pool cases this candidate helped write, named for the statistics alone:
   * their cells count for quality, points and rank like any other.
   */
  ownVersionIds?: string[];
  /** Pool cases without a scored result: the gap a catch-up run fills. */
  missingVersionIds: string[];
  /**
   * Pool cases without a scored result that the provider refused
   * (`unsupported`): no catch-up offers them, a run of the whole pool does.
   * Rows recorded before it was kept have none.
   */
  unsupportedVersionIds?: string[];
  /**
   * Pool cases the provider's data use keeps this configuration from: out
   * of its plan and never owed. Rows recorded before it was kept have none.
   */
  refusedVersionIds?: string[];
}
/** One metric of an author's home advantage (`author-home-advantage-v1`). */
export interface HomeAdvantageMetric {
  /** `measured`, or `insufficient` below two task groups on either side. */
  status: string;
  own: HomeAdvantageCaseSet;
  other: HomeAdvantageCaseSet;
  /** Relative value on own cases minus relative value on other authors' cases. */
  difference: number | null;
  interval: { lower: number; upper: number } | null;
}
export interface HomeAdvantageCaseSet {
  cases: number;
  groups: number;
  comparators: number;
  relative: number | null;
}
/**
 * An author identity's quality, speed and cost on the cases it wrote against
 * other authors' cases, each relative to non-author candidates. Speed and
 * cost are natural logs of ratios; negative means relatively faster or cheaper.
 */
export interface HomeAdvantageReport {
  recipe: string;
  cutoffAt: number | null;
  bootstrapSamples: number;
  seed: number;
  intervalMass: number;
  authors: {
    author: { providerId: string; modelId: string; effort: string | null };
    candidateKeys: string[];
    quality: HomeAdvantageMetric;
    speed: HomeAdvantageMetric;
    cost: HomeAdvantageMetric;
  }[];
  limitations: string[];
}
export interface LeaderboardAxis {
  id: string;
  /** Mean reward over the class's measured cases, 0 to 1. */
  quality: number | null;
  /** The class board: reliability weighted with speed and cost, out of 1000. */
  points: number | null;
  speedShare?: number | null;
  costShare?: number | null;
  passed: number;
  scored: number;
  planned: number;
}
/** The newest frozen suite the leaderboard compares; every row shares it. */
export interface LeaderboardCohort {
  runIds: string[];
  versionIds: string[];
  repetitions: number;
  timeoutSeconds: number;
  maxExecutions: number;
  newestRunAt: number;
  workClasses: string[];
}
export interface LeaderboardReport<Row extends BoardRow = LeaderboardRow> {
  cohort: LeaderboardCohort | null;
  /** Per-configuration evidence, not separate model identities. */
  rows: Row[];
  /** Native model identities; older backends and historical reports omit these. */
  models?: {
    key: string;
    providerId: string;
    modelId: string;
    configurationKeys: string[];
    row: Row;
  }[];
}
/** One policy's mean reward over a selector harness's held-out cases. */
export interface SelectorPolicyResult {
  /** `fixed`, `best_fixed`, `oracle`, `persona` or `selector`. */
  policy: string;
  /** The model of a `fixed`, `best_fixed` or `persona` policy. */
  modelKey: string | null;
  meanReward: number;
}
/**
 * The held-out harness of one class: the selector against each single model,
 * the best of them, the persona's ranking and the per-case oracle. Until the
 * gain is above zero the selector decides nothing.
 */
export interface SelectorHarnessReport {
  workClassId: string;
  cases: number;
  policies: SelectorPolicyResult[];
  selectorGain: number | null;
  reason: string;
}
export interface SelectorHarnessQuery {
  workClassId: string;
  candidates: {
    configuration: Configuration;
    available: boolean;
    reason: string | null;
  }[];
  prior: Configuration[];
}
/**
 * How one pool case separates the models measured on it, from each model's
 * standing cell.
 */
export interface CaseStats {
  versionId: string;
  definitionId: string;
  /** Models with a complete cell on the case. */
  models: number;
  /** Of them, the models that passed every repetition. */
  passed: number;
  /** The widest gap between two models' shares of passed repetitions, 0 to 1. */
  spread: number | null;
  /** Complete cells whose repetitions disagree. */
  flaky: number;
  /** Every model measured, at least two, passed it every time. */
  smoke: boolean;
}
/**
 * A dated, frozen set of case versions: from its date on, the pool the boards
 * measure. Before the first release the pool is every live test's newest
 * version.
 */
export interface PoolRelease {
  id: string;
  name: string;
  createdAt: number;
  versionIds: string[];
}
export interface UsageLedgerEntry {
  attemptId: string;
  sessionId: string;
  providerId: string;
  modelId: string;
  effort: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheTokens?: number | null;
  costUsd: number | null;
  durationMs: number | null;
  finishedAt: number;
}
export interface ExportResult {
  id: string;
  path: string;
  manifestPath: string;
  rowCount: number;
  contentHash: string;
}
export interface Schedule {
  id: string;
  name: string;
  enabled: boolean;
  intervalMinutes: number;
  nextDueAt: number;
  request: RunRequest;
  missed: boolean;
  discovery: DiscoveryRule | null;
  maxRuns: number;
  maxTotalExecutions: number;
  generatedRunIds: string[];
  pausedReason: string | null;
}
export interface DiscoveryRule {
  providerId: string;
  accountId: string | null;
  includeNewModels: boolean;
  modelIds: string[];
  maxCandidates: number;
}
export interface RoutingEvidenceQuery {
  schemaVersion: number;
  mode: string;
  purpose: string;
  targetVersionId: string | null;
  targetFamily: string;
  workClassId: string;
  facets: TaskFacets;
  roleContextHash: string;
  entryStateHash: string | null;
  candidates: {
    configuration: Configuration;
    available: boolean;
    reason: string | null;
  }[];
  cutoffAt: number;
  permittedSplits: string[];
  objective: { kind: string; minQuality: number };
  constraints: {
    providerIds: string[];
    hardCandidateKey: string | null;
    maxDurationMs: number | null;
    maxCost: number | null;
  };
  maxAgeMs: number;
  timeoutSeconds?: number | null;
}
export interface RoutingEvidence {
  schemaVersion: number;
  generatedAt: number;
  queryHash: string;
  mode: string;
  candidates: RoutingEvidenceRow[];
}
export interface RoutingEvidenceRow {
  candidateKey: string;
  configuration: Configuration;
  available: boolean;
  eligible: boolean;
  status: string;
  reason: string;
  quality: number | null;
  meanDurationMs: number | null;
  meanCost: number | null;
  sampleCount: number;
  missingCount: number;
  protocolTimeoutSeconds: number | null;
  familyCount: number;
  latestEvidenceAt: number | null;
  attemptIds: string[];
}
/** A kind of rubric a judge pool entry judges. */
export type JudgeInput = "text" | "visual";
/**
 * One judge the owner put in the judge pool (`benchmarks/settings.json`): a
 * model at an effort, on whichever enabled account offers it. Without
 * `inputs` it judges text and visual rubrics, visual ones only where its
 * provider can judge images.
 */
export interface JudgePoolEntry {
  providerId: string;
  modelId: string;
  effort?: string | null;
  inputs?: JudgeInput[] | null;
  /**
   * The account ids it may sit on, kept as stored; any enabled account of
   * its provider when absent.
   */
  accounts?: string[] | null;
}
/**
 * The owner's word on one provider in the benchmark settings document
 * (`providerDataUse`): whether it may train on what benchmark turns send it.
 */
export interface ProviderDataUseSetting {
  trainsOnSubmissions: boolean;
}
/**
 * What holds for one native provider, as the service reads the settings
 * document: a provider that may train on submitted data runs only train
 * tasks and never judges. Mirrors `benchmarks::data_use::ProviderDataUse`.
 */
export interface ProviderDataUse {
  providerId: string;
  /** The provider's vendor, as the service names it. */
  name: string;
  trainsOnSubmissions: boolean;
  /** The owner stated it; false when it holds by the backend's default. */
  stated: boolean;
}
/** One control answer of a judge calibration, with what the judge made of it. */
export interface JudgeCalibrationControl {
  recordId: string;
  controlId: string;
  /** The verdict the control is known to deserve. */
  expected: "pass" | "fail";
  score: number | null;
  /** Whether the score fell in the band the expected verdict allows. */
  inBand: boolean;
  reason: string;
}
export type JudgeCalibrationStatus =
  | "running"
  | "passed"
  | "failed"
  | "interrupted";
/** A pool entry judging known accepted and rejected answers alone. */
export interface JudgeCalibration {
  entry: JudgePoolEntry;
  /** The set of controls it ran over; a new set calls for a new calibration. */
  recipe: string;
  status: JudgeCalibrationStatus;
  startedAt: number;
  finishedAt: number | null;
  accountId: string | null;
  controls: JudgeCalibrationControl[];
  failure: string | null;
}
/** A pool entry as the service reads it, and whether it can take seats now. */
export interface JudgePoolRow {
  entry: JudgePoolEntry;
  vendor: string | null;
  /** Its latest calibration for the current recipe. */
  calibration: JudgeCalibration | null;
  seats: boolean;
  /** Whether it also takes seats on visual rubrics. */
  seatsVisual?: boolean;
  /** Why it takes no seats, when it takes none. */
  reason: string | null;
}
export interface JudgePoolStatus {
  /** The current calibration recipe. */
  recipe: string;
  pool: JudgePoolRow[];
  /** Every stored calibration, of entries outside the pool too. */
  calibrations: JudgeCalibration[];
}
