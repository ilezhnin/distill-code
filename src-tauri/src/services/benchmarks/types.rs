//! Benchmark wire contract. Times are UTC milliseconds; absent measurements stay null.
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BenchmarkError {
    pub code: String,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub details: Option<Value>,
}
impl BenchmarkError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
            details: None,
        }
    }
    pub fn with_details(mut self, details: Value) -> Self {
        self.details = Some(details);
        self
    }
}
impl From<sqlx::Error> for BenchmarkError {
    fn from(e: sqlx::Error) -> Self {
        Self::new("storage_unavailable", e.to_string())
    }
}
impl From<std::io::Error> for BenchmarkError {
    fn from(e: std::io::Error) -> Self {
        Self::new("storage_unavailable", e.to_string())
    }
}
impl From<serde_json::Error> for BenchmarkError {
    fn from(e: serde_json::Error) -> Self {
        Self::new("validation", e.to_string())
    }
}
pub type Result<T> = std::result::Result<T, BenchmarkError>;

/// Durable operational diagnostics, separate from mutable attempt evidence.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticConfiguration {
    pub provider_id: String,
    pub account_id: Option<String>,
    pub model_id: String,
    pub effort: Option<String>,
    pub fast_mode: Option<bool>,
    pub billing_mode: String,
    pub execution_profile: String,
    pub inventory_revision: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Diagnostic {
    pub sequence: i64,
    pub first_at: i64,
    pub last_at: i64,
    pub occurrences: u64,
    pub run_id: String,
    pub attempt_id: String,
    pub phase: String,
    pub stage: String,
    pub code: String,
    pub message: String,
    pub candidate: DiagnosticConfiguration,
    pub judge: Option<DiagnosticConfiguration>,
    pub context: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticPage {
    pub items: Vec<Diagnostic>,
    pub next_before: Option<i64>,
}

/// Only the provider, concrete model and reasoning effort identify an author.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BenchmarkAuthor {
    pub provider_id: String,
    pub model_id: String,
    pub effort: Option<String>,
}
impl From<&Configuration> for BenchmarkAuthor {
    fn from(configuration: &Configuration) -> Self {
        Self {
            provider_id: configuration.provider_id.clone(),
            model_id: configuration.model_id.clone(),
            effort: configuration.effort.clone(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Evaluator {
    pub kind: String,
    pub expected: String,
    pub rubric: String,
    pub revision: String,
    pub known_good: String,
    pub known_bad: String,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Limits {
    /// The least time a run must allow this case, in seconds. The run's own
    /// time limit stops a turn; this one never does.
    pub timeout_seconds: u32,
    pub max_turns: u32,
    pub max_artifact_bytes: u64,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Permissions {
    pub tools: Vec<String>,
    pub network: bool,
    pub context: String,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Fixture {
    pub path: String,
    pub content: String,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BenchmarkDraft {
    pub schema_version: u32,
    pub name: String,
    pub description: String,
    pub category: String,
    pub task_family: String,
    pub split: String,
    pub prompt: String,
    pub source: String,
    pub license: String,
    pub execution_profile: String,
    pub measurement_profile: String,
    pub evaluator: Evaluator,
    pub permissions: Permissions,
    pub limits: Limits,
    pub repetitions: u32,
    pub fixtures: Vec<Fixture>,
    pub environment: Value,
    #[serde(default = "default_work_class")]
    pub work_class_id: String,
    #[serde(default)]
    pub role_id: Option<String>,
    #[serde(default)]
    pub facets: TaskFacets,
    #[serde(default)]
    pub role_prompt: String,
    #[serde(default = "default_context_hash")]
    pub role_context_hash: String,
    #[serde(default)]
    pub entry_state: Option<EntryState>,
    #[serde(default)]
    pub workflow: Option<WorkflowSpec>,
}
pub fn default_work_class() -> String {
    "general".into()
}
pub fn default_context_hash() -> String {
    "clean-v1".into()
}
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TaskFacets {
    #[serde(default)]
    pub language: Option<String>,
    #[serde(default)]
    pub domain: Option<String>,
    #[serde(default)]
    pub difficulty: Option<String>,
    #[serde(default)]
    pub input_bytes: Option<u64>,
    #[serde(default)]
    pub output_format: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EntryState {
    pub schema_version: u32,
    pub root_task_id: String,
    pub step_id: String,
    pub parent_step_id: Option<String>,
    pub fixture_snapshot_hash: String,
    pub conversation_prefix: String,
    pub previous_reports: Vec<String>,
    pub remaining_budget_seconds: u32,
    pub content_hash: String,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkflowSpec {
    pub schema_version: u32,
    pub driver_revision: String,
    pub steps: Vec<WorkflowStep>,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkflowStep {
    pub id: String,
    pub prompt: String,
    pub include_previous_output: bool,
    /// Schema-2 trajectories bind each authored role, class and step allowance.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scope: Option<WorkflowScope>,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkflowScope {
    pub role_id: String,
    pub role_prompt: String,
    pub work_class_id: String,
    pub purpose: String,
    pub step_budget_seconds: u32,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BenchmarkVersion {
    pub id: String,
    pub definition_id: String,
    pub content_hash: String,
    pub published_at: i64,
    pub manifest: BenchmarkDraft,
    /// The version whose cells this one carries: the operator published it
    /// with only the evaluator changed and asked to keep the measured
    /// answers, which this version's evaluator evaluates again. An ordinary
    /// publication carries nothing.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub carries_from: Option<String>,
}
/// How far a version's evaluator has come through the saved answers of the
/// versions it carries.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CarryStatus {
    pub version_id: String,
    /// Saved answers with a verdict to replace.
    pub total: u32,
    /// Of them, the ones this version's evaluator has evaluated.
    pub evaluated: u32,
    pub running: bool,
    /// Why the last evaluation stopped or left an answer, if it did.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
}
/// A test whose current version has saved answers left to evaluate, as the
/// activity strip shows it beside the runs.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CarryActivity {
    pub definition_id: String,
    pub name: String,
    #[serde(flatten)]
    pub status: CarryStatus,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BenchmarkDefinition {
    pub id: String,
    pub draft_revision: i64,
    pub archived: bool,
    /// When the definition was archived; None for live ones and for
    /// definitions archived before the time was recorded.
    #[serde(default)]
    pub archived_at: Option<i64>,
    /// Earlier archive periods a restore closed, as (archived_at, restored_at).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub archive_history: Vec<(i64, i64)>,
    pub draft: BenchmarkDraft,
    pub versions: Vec<BenchmarkVersion>,
}
/// A definition as the catalog lists it: the manifest facts every list,
/// picker and board needs, never its task. Prompts, fixtures, checks,
/// alternatives and the rest of the environment stay in the store; read
/// them one definition or version at a time.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BenchmarkDefinitionSummary {
    pub id: String,
    pub draft_revision: i64,
    pub archived: bool,
    pub archived_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub archive_history: Vec<(i64, i64)>,
    pub draft: ManifestSummary,
    /// Newest first, like [`BenchmarkDefinition::versions`].
    pub versions: Vec<BenchmarkVersionSummary>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BenchmarkVersionSummary {
    pub id: String,
    pub definition_id: String,
    pub content_hash: String,
    pub published_at: i64,
    pub manifest: ManifestSummary,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub carries_from: Option<String>,
}
/// The listed part of a [`BenchmarkDraft`], under the same names, so code
/// reading these paths reads a summary and a full manifest alike. Of the
/// environment it keeps `authoredBy` and the seats of `judgePanel.judges`
/// as provider, model and effort, `splitGroup` and `generator.family`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ManifestSummary {
    pub name: String,
    pub category: String,
    pub task_family: String,
    pub split: String,
    pub execution_profile: String,
    pub measurement_profile: String,
    pub evaluator: EvaluatorSummary,
    pub limits: Limits,
    pub repetitions: u32,
    pub work_class_id: String,
    pub role_id: Option<String>,
    pub role_context_hash: String,
    pub facets: TaskFacets,
    pub entry_state: Option<EntryStateSummary>,
    pub workflow: Option<WorkflowSummary>,
    pub environment: Value,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EvaluatorSummary {
    pub kind: String,
    pub revision: String,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EntryStateSummary {
    pub content_hash: String,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowSummary {
    pub steps: Vec<WorkflowStepSummary>,
}
/// A step's identity and scope without its prompt or role prompt.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowStepSummary {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scope: Option<WorkflowScopeSummary>,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowScopeSummary {
    pub role_id: String,
    pub work_class_id: String,
    pub purpose: String,
    pub step_budget_seconds: u32,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ValidationReport {
    pub valid: bool,
    pub issues: Vec<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Configuration {
    pub id: String,
    pub provider_id: String,
    pub account_id: Option<String>,
    pub model_id: String,
    pub effort: Option<String>,
    pub fast_mode: Option<bool>,
    pub billing_mode: String,
    pub execution_profile: String,
    pub inventory_revision: Option<String>,
    /// Display name the bridge reported for the model id, for example "Opus 5.5".
    #[serde(default)]
    pub model_name: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RunRequest {
    /// Single-step measurements can opt into a rubric's published seats.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub judge_policy: Option<JudgePolicy>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub execution_limits: Option<RunExecutionLimits>,
    /// Experimental whole-workflow policy; never an individual model score.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workflow_policy: Option<super::workflow_policy::WorkflowPolicy>,
    pub request_key: String,
    pub version_ids: Vec<String>,
    pub configurations: Vec<Configuration>,
    pub repetitions: u32,
    pub timeout_seconds: u32,
    pub max_executions: u32,
    #[serde(default)]
    pub preview: bool,
    /// Attempts of one configuration in flight at once, recorded at
    /// admission so a run's points note the conditions it ran under: 0 for
    /// as many as the account's pace and the sandbox admit (the default), a
    /// number when the operator bounds it. A run admitted before it was
    /// recorded ran one at a time.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parallelism: Option<u32>,
    /// How the run treats a cell whose candidate authored the case, recorded
    /// at admission (see [`AUTHOR_CELLS_MEASURED`]). A run admitted before it
    /// was recorded never planned those cells.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub author_policy: Option<String>,
}
/// Author-own cells are planned, run and labeled like any other cell; each
/// analysis decides whether it counts them.
pub const AUTHOR_CELLS_MEASURED: &str = "author-cells-measured-v1";
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RunExecutionLimits {
    #[serde(default)]
    pub retry_policy: RunRetryPolicy,
    /// Latest runner admission time, in UTC milliseconds. Does not shorten an accepted turn.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dispatch_not_after_ms: Option<i64>,
}
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RunRetryPolicy {
    #[default]
    Automatic,
    None,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum JudgePolicy {
    FrozenWhenDeclared,
}

impl RunRequest {
    pub(super) fn check_judge_policy(&self) -> Result<()> {
        if self.judge_policy.is_some() && self.workflow_policy.is_some() {
            return Err(BenchmarkError::new(
                "validation",
                "A workflow policy already determines its judges",
            ));
        }
        Ok(())
    }

    pub(super) fn uses_selector_panel(&self, draft: &BenchmarkDraft) -> bool {
        self.judge_policy == Some(JudgePolicy::FrozenWhenDeclared)
            && draft.workflow.is_none()
            && draft.environment.get("judgePanel").is_some()
    }

    /// Whether the run plans the cells of candidates that authored a case.
    /// A research workflow policy never admits an author into its pool.
    pub fn measures_author_cells(&self) -> bool {
        self.author_policy.as_deref() == Some(AUTHOR_CELLS_MEASURED)
    }

    /// Records the current author rule on a request being admitted, before
    /// it is compared with a saved plan.
    pub fn with_current_author_policy(mut self) -> Self {
        if self.workflow_policy.is_none() {
            self.author_policy
                .get_or_insert_with(|| AUTHOR_CELLS_MEASURED.into());
        }
        self
    }

    pub fn automatic_retry(&self) -> bool {
        self.execution_limits
            .as_ref()
            .is_none_or(|limits| limits.retry_policy == RunRetryPolicy::Automatic)
    }

    pub fn require_dispatch_admission(&self, at_ms: i64) -> Result<()> {
        self.check_judge_policy()?;
        if self.execution_limits.as_ref().is_some_and(|limits| {
            limits
                .dispatch_not_after_ms
                .is_some_and(|deadline| at_ms >= deadline)
        }) {
            return Err(BenchmarkError::new(
                "dispatch_deadline",
                "Run dispatch admission deadline expired; no new turn was requested",
            ));
        }
        Ok(())
    }
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunPreview {
    pub valid: bool,
    pub issues: Vec<String>,
    pub execution_count: u32,
    pub estimated_cost: Option<f64>,
    pub cost_reason: String,
    /// The cases in the order the run would dispatch them, each once: the
    /// frozen matrix order its request key seeds.
    pub execution_order: Vec<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BenchmarkRun {
    pub id: String,
    pub state: String,
    pub revision: i64,
    pub created_at: i64,
    pub updated_at: i64,
    /// When the run's window closed and its cells became final: complete
    /// ones kept, the rest dropped. A run inside its window is open to
    /// finishing; none is changed after this.
    #[serde(default)]
    pub baked_at: Option<i64>,
    /// Time the run spent paused before its current pause, if any: its
    /// window leaves it out.
    #[serde(default)]
    pub paused_ms: i64,
    /// When the run's current pause began.
    #[serde(default)]
    pub paused_since: Option<i64>,
    pub request: RunRequest,
    pub attempts: Vec<Attempt>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunSummary {
    pub id: String,
    pub state: String,
    pub revision: i64,
    pub created_at: i64,
    pub updated_at: i64,
    /// See [`BenchmarkRun::baked_at`].
    #[serde(default)]
    pub baked_at: Option<i64>,
    /// See [`BenchmarkRun::paused_ms`].
    #[serde(default)]
    pub paused_ms: i64,
    /// See [`BenchmarkRun::paused_since`].
    #[serde(default)]
    pub paused_since: Option<i64>,
    pub request: RunRequest,
    pub attempt_count: u64,
    pub settled_count: u64,
    /// The run's cells, one requested configuration measuring one case, and
    /// those with every repetition settled, a rendering still owed its panel
    /// not among them: the run's progress in tests.
    #[serde(default)]
    pub cell_count: u64,
    #[serde(default)]
    pub settled_cell_count: u64,
    /// What each requested configuration's attempts acknowledged in a run that
    /// may still start attempts, so a request that left effort or fast mode to
    /// the provider names the row it fills. Empty once the run has finished.
    #[serde(default)]
    pub observed_selections: Vec<ObservedRunSelection>,
    /// The cells a run that may still start attempts has yet to settle, so a
    /// cell it settled without a score is not taken as still planned. Empty
    /// once the run has finished.
    #[serde(default)]
    pub open_cells: Vec<OpenRunCell>,
    /// Why a run waits for the operator: the newest attempt that stopped it,
    /// with its outcome and the reason the runner recorded. A quota wait
    /// still pending comes before anything that settled.
    #[serde(default)]
    pub attention: Option<RunAttention>,
    /// Latest temporary provider refusal, shown once as an expiring warning.
    /// Its full diagnostic remains on the attempt, outside actionable attention.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub warning: Option<RunWarning>,
    /// The recorded result of a workflow run's sole retained terminal root.
    /// Run lifecycle (including cancellation) does not replace this evidence.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workflow_result: Option<WorkflowRunResult>,
    /// Current steps of admitted workflow roots, for activity display only.
    /// Root execution references and sealed evidence are not replaced by this view.
    #[serde(default)]
    pub workflow_activity: Vec<WorkflowActivity>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowActivity {
    pub root_attempt_id: String,
    pub version_id: String,
    pub repetition: u32,
    pub phase: String,
    pub outcome: Option<String>,
    pub steps: Vec<WorkflowStepActivity>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowStepActivity {
    pub attempt_id: String,
    pub index: u32,
    pub phase: String,
    pub outcome: Option<String>,
    pub started_at: Option<i64>,
    pub finished_at: Option<i64>,
    pub session_id: Option<String>,
    pub host_run_id: Option<String>,
    /// The acknowledged selection where present, otherwise the requested one.
    pub configuration: Configuration,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowRunResult {
    pub outcome: String,
    pub reason: Option<String>,
}
/// What parked a run: the outcome and recorded reason of the attempt behind it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunAttention {
    pub outcome: Option<String>,
    pub reason: String,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunWarning {
    pub attempt_id: String,
    pub occurred_at: i64,
    pub kind: String,
}
/// A requested configuration and case with an attempt not yet terminal.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenRunCell {
    pub configuration_id: String,
    pub version_id: String,
    /// An attempt of the cell is in flight or awaits its judges.
    #[serde(default)]
    pub running: bool,
    /// How long a turn of its case lasts beside the run's repository turns,
    /// in thousandths of their mean, where earlier runs say so.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub length: Option<u64>,
}
/// The effort and fast mode a requested configuration ran with in one run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ObservedRunSelection {
    pub configuration_id: String,
    pub effort: Option<String>,
    pub fast_mode: Option<bool>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttemptSummary {
    pub id: String,
    pub run_id: String,
    pub version_id: String,
    pub model_id: String,
    pub repetition: u32,
    pub phase: String,
    pub outcome: Option<String>,
    pub finished_at: Option<i64>,
    pub duration_ms: Option<u64>,
    pub output_tokens: Option<u64>,
    pub cost: Option<f64>,
    /// See [`Attempt::resolved_model`].
    pub resolved_model: Option<String>,
    /// The score the leaderboard counts for this attempt, 0 to 1; none while
    /// it is unscored.
    pub score: Option<f64>,
}
/// The human verdict behind a creative rendering.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesignReview {
    pub score: f64,
    pub reason: String,
    pub details: Option<serde_json::Value>,
    pub created_at: i64,
}
/// One panel member's verdict on a rendering.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesignJudge {
    pub configuration: Configuration,
    pub score: f64,
    pub reason: String,
    pub details: Option<serde_json::Value>,
}
/// The newest rendering of one creative brief by one configuration, with
/// the markup to show and the review if one was recorded.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesignEntry {
    pub definition_id: String,
    pub published_at: i64,
    pub required_repetitions: u32,
    pub completed_repetitions: u32,
    pub attempt_id: String,
    pub run_id: String,
    pub run_created_at: i64,
    pub version_id: String,
    pub name: String,
    pub task_family: String,
    pub difficulty: Option<String>,
    pub output_format: Option<String>,
    pub configuration: Configuration,
    pub phase: String,
    pub outcome: Option<String>,
    pub output: Option<String>,
    pub finished_at: Option<i64>,
    pub duration_ms: Option<u64>,
    pub output_tokens: Option<u64>,
    pub cost: Option<f64>,
    pub review: Option<DesignReview>,
    pub judges: Vec<DesignJudge>,
    /// The score the leaderboard reads: the human review, else the judges' median.
    pub score: Option<f64>,
    /// The image the judges scored, when the panel rendered one.
    pub rendering: Option<String>,
    /// Every scored rendering of this brief by this model in a complete
    /// measurement, newest first; the card's own attempt is one of them.
    pub points: Vec<DesignPoint>,
}
/// One scored rendering behind a design card: its own image, score and cost.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesignPoint {
    pub attempt_id: String,
    pub run_id: String,
    pub repetition: u32,
    pub finished_at: Option<i64>,
    pub duration_ms: Option<u64>,
    pub cost: Option<f64>,
    pub score: Option<f64>,
    pub judges: u32,
    pub rendering: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TokenUsage {
    pub input: Option<u64>,
    pub output: Option<u64>,
    pub cache_read: Option<u64>,
    pub cache_write: Option<u64>,
    pub reasoning: Option<u64>,
    pub cost: Option<f64>,
    pub schema: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageLedgerEntry {
    pub attempt_id: String,
    pub session_id: String,
    pub provider_id: String,
    pub model_id: String,
    pub effort: Option<String>,
    pub input_tokens: Option<u64>,
    pub output_tokens: Option<u64>,
    #[serde(default)]
    pub cache_tokens: Option<u64>,
    pub cost_usd: Option<f64>,
    pub duration_ms: Option<u64>,
    pub finished_at: i64,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Evaluation {
    pub id: String,
    pub evaluator_revision: String,
    pub verdict: String,
    pub score: Option<f64>,
    pub reason: String,
    pub created_at: i64,
    pub provenance: String,
    #[serde(default)]
    pub artifacts: Vec<Artifact>,
    /// Per-criterion scores (0 to 1) behind a rubric review, keyed by criterion id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub details: Option<serde_json::Value>,
    /// The panel member behind a judge verdict.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub judge: Option<Configuration>,
    /// Provider-reported usage for this evaluator call; absent stays unknown.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub usage: Option<TokenUsage>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Artifact {
    pub kind: String,
    pub path: String,
    pub hash: String,
    pub label: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Attempt {
    pub id: String,
    pub run_id: String,
    pub version_id: String,
    /// Original version when analysis reads this attempt under a later evaluator.
    #[serde(skip)]
    pub carried_from: Option<String>,
    /// The physical version's scoring contract, independent of render markers.
    /// Ledger reads check it against the published manifest before any carry.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub motion_scoring: Option<String>,
    pub configuration: Configuration,
    pub repetition: u32,
    pub phase: String,
    pub outcome: Option<String>,
    pub reason: Option<String>,
    /// When the runner tries a test it put back in the queue again, where it
    /// knows: a usage limit's reset or retry, a sign-in's renewal.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wait_until: Option<i64>,
    /// Tries of this attempt the provider refused before any answer. Kept
    /// with the attempt, so an operator's resume never resets the bound on
    /// in-place retries.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub pre_answer_refusals: u32,
    /// Tries of this repetition an infrastructure failure ended that its run
    /// set aside and measured again by itself. Carried by the replacement, so
    /// the run stops trying after a few.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub infrastructure_retries: u32,
    pub session_id: Option<String>,
    pub host_run_id: Option<String>,
    pub observed: Option<Configuration>,
    pub started_at: Option<i64>,
    pub finished_at: Option<i64>,
    pub duration_ms: Option<u64>,
    /// Native dispatch-to-terminal time for the committed-entry-v2 budget.
    /// duration_ms measures prompt dispatch through terminal observation,
    /// including dispatch/event overhead, but not session setup or grading.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub native_execution_ms: Option<u64>,
    pub output: Option<String>,
    pub evidence_hash: Option<String>,
    pub usage: TokenUsage,
    pub evaluations: Vec<Evaluation>,
    pub event_cursor: i64,
    #[serde(default)]
    pub workflow_steps: Vec<WorkflowStepEvidence>,
    /// The model the provider's usage names as the one that answered: what
    /// an alias such as Claude's `sonnet` resolved to. Absent where the usage
    /// names none, and on attempts recorded before it was kept.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resolved_model: Option<String>,
    /// Cumulative repository transition and assistant report, sealed with the
    /// terminal attempt. output remains the patch consumed by the grader.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repository_result: Option<super::artifact_context::PublicResult>,
    /// Native initial repository input frozen before a standalone turn.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub collection_context: Option<CollectionContext>,
    /// The sandbox heavy-lane setting and competing load when the candidate
    /// session was admitted, also sealed in the evidence; on a workflow root,
    /// its most loaded step's. Absent on attempts recorded before it was kept
    /// or recovered after an app restart.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sandbox_admission: Option<crate::services::benchmark_sandbox::Admission>,
    /// Purchased credits the turn drew on, also sealed in the evidence.
    /// Absent where plan usage paid for the whole turn, and on attempts
    /// recorded before it was kept.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub credit_use: Option<CreditUse>,
    /// Turns its account had in flight when this attempt was admitted, this
    /// one included, and the most the account's pace allowed then. Absent on
    /// attempts recorded before it was kept.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account_load: Option<AccountLoad>,
    /// When the attempt passed each step after its claim (`startedAt`), in
    /// UTC milliseconds: `sessionOpened` (its workspace ready and the
    /// provider session acknowledged), `checkingPanel` through the write
    /// before `dispatchStarted` (a frozen candidate still unsent),
    /// `preparationFailed` (failed before session open), `dispatched` (the prompt sent),
    /// `retryStopped` (provider failure streak stopped this chain),
    /// `collected` (the answer collected and sealed) and `checkStarted` (its
    /// evaluation begun); the verdict's time is its evaluation's
    /// `createdAt`. Absent on attempts recorded before it was kept.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub phase_times: Option<std::collections::BTreeMap<String, i64>>,
    /// Recorded working and queue intervals. Older evidence has no history.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub activity: Option<AttemptActivity>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttemptActivity {
    pub recorded_from: i64,
    /// False when recording began after this attempt was already planned.
    #[serde(default)]
    pub complete: bool,
    pub spans: Vec<ActivitySpan>,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ActivityKind {
    Execution,
    Waiting,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivitySpan {
    pub kind: ActivityKind,
    pub started_at: i64,
    pub finished_at: Option<i64>,
}
/// How busy an attempt's account was when the attempt was admitted (see
/// `Attempt::account_load`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountLoad {
    pub turns: u32,
    pub limit: u32,
}
/// A turn its account's purchased credits paid for, from the start or once
/// plan usage ran out during it. The balances are the provider's own samples
/// before and after the turn; other turns on the account at the same time show
/// in them too.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreditUse {
    pub account_id: String,
    /// Plan usage was already spent when the turn was sent.
    pub from_start: bool,
    pub balance_before: Option<f64>,
    pub balance_after: Option<f64>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowStepEvidence {
    pub root_task_id: String,
    pub step_id: String,
    pub parent_step_id: Option<String>,
    pub entry_state_hash: String,
    pub attempt_id: String,
    pub session_id: Option<String>,
    pub host_run_id: Option<String>,
    pub evidence_hash: Option<String>,
    pub outcome: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BenchmarkEvent {
    pub sequence: i64,
    pub entity_id: String,
    pub kind: String,
    pub created_at: i64,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Capability {
    pub provider_id: String,
    pub execution_profile: String,
    pub supported: bool,
    pub reason: String,
    /// The fixed account id of the provider CLI's own sign-in, for a
    /// provider that has no managed accounts.
    pub cli_account_id: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InventoryModel {
    pub configuration: Configuration,
    pub name: String,
    pub efforts: Vec<String>,
    pub supports_fast_mode: bool,
    pub available: bool,
    pub reason: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ResultQuery {
    pub run_id: Option<String>,
    pub version_ids: Option<Vec<String>>,
    /// Exact attempts to list; reports hand these to the evidence dialog.
    #[serde(default)]
    pub attempt_ids: Option<Vec<String>>,
    /// The ledger as it stood at this time: runs and attempts after it are left out.
    #[serde(default)]
    pub as_of: Option<i64>,
    pub offset: Option<u32>,
    pub limit: Option<u32>,
    /// Judge panel marks (`sameVendor`, `ownModel`, `authorModel`,
    /// `reducedPanel`) whose scores a board leaves out when its reader asks:
    /// an attempt judged by a panel carrying one of them counts as
    /// unmeasured there. No mark is left out unasked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exclude_judge_flags: Option<Vec<String>>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LeaderboardRow {
    /// Per-case runtime, effective timeout and scoring protocol, for trend boundaries.
    #[serde(default)]
    pub comparison_key: String,
    /// Exact scored versions, so partial snapshots with equal counts are not
    /// mistaken for measurements of the same tasks.
    pub scored_version_ids: Vec<String>,
    pub configuration: Configuration,
    pub passed: u32,
    pub scored: u32,
    pub attempted: u32,
    pub planned: u32,
    /// Cases whose cell holds every repetition it requires; a rank needs all.
    #[serde(default)]
    pub complete: u32,
    pub quality: Option<f64>,
    pub median_duration_ms: Option<f64>,
    pub median_output_tokens: Option<f64>,
    pub cost: Option<f64>,
    /// Whether any repetition the cost is made of has a price: without a
    /// cost, the spend is then unknown rather than the model unpriced.
    #[serde(default)]
    pub priced: bool,
    pub measured_at: Option<i64>,
    /// One scale for every board, so the selector reads the same numbers the
    /// operator sees: the mean of the measured class boards, points out of
    /// 1000. A class board is the mean over its cases of reliability (every
    /// repetition passed) weighted with how fast and how cheaply the case was
    /// solved against its best measurement.
    pub points: Option<u32>,
    /// Mean share of the record speed and cost over the solved cases, 0 to 1.
    #[serde(default)]
    pub speed_share: Option<f64>,
    #[serde(default)]
    pub cost_share: Option<f64>,
    pub status: String,
    pub reason: String,
    pub attempt_ids: Vec<String>,
    /// The attempts of `attempt_ids` whose cases have a score: what the row
    /// measured, without the cells kept only for their spend.
    #[serde(default)]
    pub result_attempt_ids: Vec<String>,
    /// Pool cases this candidate helped author, named for the statistics
    /// alone: their cells count like any other.
    #[serde(default)]
    pub own_version_ids: Vec<String>,
    /// Success per work class of the suite, in the cohort's class order.
    pub axes: Vec<LeaderboardAxis>,
    /// Pool cases this configuration has no scored result for: the gap a
    /// catch-up run fills. Cases the provider refused are listed apart.
    #[serde(default)]
    pub missing_version_ids: Vec<String>,
    /// Pool cases without a scored result whose standing cell the provider
    /// refused (`unsupported`): no catch-up offers them again, while a run
    /// of the whole pool still includes them.
    #[serde(default)]
    pub unsupported_version_ids: Vec<String>,
    /// Every model the scored attempts' usage names as the one that
    /// answered, sorted; more than one means the id moved between models.
    #[serde(default)]
    pub resolved_models: Vec<String>,
    /// Attempts of one configuration its standing run flew at once (0: as
    /// the account's pace and the sandbox admitted; one for a run admitted
    /// before that was recorded).
    #[serde(default)]
    pub parallelism: Option<u32>,
    /// Cases of the measurement suite this row is measured on: the pool's
    /// cases without the ones an evaluation holds back.
    #[serde(default)]
    pub suite_planned: u32,
    /// Suite cases whose cell holds every repetition it requires. A row is
    /// fully tested, and can rank, when this reaches `suite_planned`.
    #[serde(default)]
    pub suite_complete: u32,
    /// Those suite cases by their current version: what a run of this row
    /// no longer owes. A cell carried from an earlier version counts for the
    /// version it was carried to.
    #[serde(default)]
    pub complete_version_ids: Vec<String>,
    /// The last time every suite case of that time had a complete cell: now,
    /// the moment the last missing case completed; for a row short of the
    /// suite today, when it last covered the suite before it grew. If every
    /// cell was measured before its pool release, the release completes the
    /// coverage. None when it never did.
    #[serde(default)]
    pub fully_tested_at: Option<i64>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LeaderboardAxis {
    pub id: String,
    /// Mean reward over the class's measured cases, 0 to 1.
    pub quality: Option<f64>,
    /// The class board: reliability weighted with speed and cost, out of 1000.
    pub points: Option<u32>,
    #[serde(default)]
    pub speed_share: Option<f64>,
    #[serde(default)]
    pub cost_share: Option<f64>,
    pub passed: u32,
    pub scored: u32,
    pub planned: u32,
}
/// One effective-dated fact about a model: list prices, context size, display
/// overrides. Reports resolve the entry that applied at measurement time.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogEntry {
    pub id: String,
    pub kind: String,
    /// Restricts the entry to one provider; None matches every provider.
    pub provider_id: Option<String>,
    /// Lowercase substring matched against the model's display name and id.
    pub needle: String,
    pub display_name: Option<String>,
    pub vendor: Option<String>,
    pub input_per_million: Option<f64>,
    pub output_per_million: Option<f64>,
    pub cache_read_per_million: Option<f64>,
    pub cache_write_per_million: Option<f64>,
    /// The window the model runs with in the harness that measured it: what
    /// its bridge or CLI serves by default, not the vendor's API maximum.
    pub context_tokens: Option<u64>,
    /// The model's full window on the vendor's API, when it is larger than
    /// the one the harness runs; None when they agree or it is unknown.
    #[serde(default)]
    pub max_context_tokens: Option<u64>,
    pub effective_from: i64,
    pub checked_at: i64,
    pub source: String,
    pub created_at: i64,
}
/// The newest frozen suite the leaderboard compares: every row shares these conditions.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LeaderboardCohort {
    pub run_ids: Vec<String>,
    pub version_ids: Vec<String>,
    pub repetitions: u32,
    pub timeout_seconds: u32,
    pub max_executions: u32,
    pub newest_run_at: i64,
    pub work_classes: Vec<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LeaderboardReport {
    pub cohort: Option<LeaderboardCohort>,
    /// Per-configuration measurements, also used by routing and history.
    pub rows: Vec<LeaderboardRow>,
    /// One model identity scored across its tests, independently of run settings.
    #[serde(default)]
    pub models: Vec<LeaderboardModel>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LeaderboardModel {
    pub key: String,
    pub provider_id: String,
    pub model_id: String,
    pub configuration_keys: Vec<String>,
    pub row: LeaderboardRow,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistorySnapshot {
    pub id: String,
    pub run_id: String,
    pub created_at: i64,
    pub report: LeaderboardReport,
    pub recalculated_report: LeaderboardReport,
    pub backfilled_version_ids: Vec<String>,
    pub revised_version_ids: Vec<String>,
}
/// The model page's current-pool view of the same dated observations. The
/// complete dated archive remains available through `HistorySnapshot`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelHistoryViewPoint {
    pub id: String,
    pub run_id: String,
    pub created_at: i64,
    pub recalculated_report: LeaderboardReport,
    pub backfilled_version_ids: Vec<String>,
    pub revised_version_ids: Vec<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageSample {
    pub id: String,
    pub run_id: String,
    pub account_scope: String,
    pub window_id: String,
    pub captured_at: i64,
    pub before_used_percent: Option<f64>,
    pub after_used_percent: Option<f64>,
    pub resolution_percent: Option<f64>,
    pub reset_at: Option<i64>,
    pub attribution: String,
    pub status: String,
    pub completed_tasks: u32,
    pub used_percentage_points: Option<f64>,
    pub reason: String,
    pub attempt_ids: Vec<String>,
    #[serde(default)]
    pub evidence: Value,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub id: String,
    pub path: String,
    pub manifest_path: String,
    pub row_count: u32,
    pub content_hash: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Schedule {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub interval_minutes: u32,
    pub next_due_at: i64,
    pub request: RunRequest,
    pub missed: bool,
    #[serde(default)]
    pub discovery: Option<DiscoveryRule>,
    #[serde(default = "default_max_runs")]
    pub max_runs: u32,
    #[serde(default = "default_total_executions")]
    pub max_total_executions: u32,
    #[serde(default)]
    pub generated_run_ids: Vec<String>,
    #[serde(default)]
    pub paused_reason: Option<String>,
}
pub fn default_max_runs() -> u32 {
    20
}
pub fn default_total_executions() -> u32 {
    100
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DiscoveryRule {
    pub provider_id: String,
    pub account_id: Option<String>,
    pub include_new_models: bool,
    pub model_ids: Vec<String>,
    pub max_candidates: u32,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RoutingObjective {
    pub kind: String,
    pub min_quality: f64,
}
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RoutingConstraints {
    #[serde(default)]
    pub provider_ids: Vec<String>,
    pub hard_candidate_key: Option<String>,
    pub max_duration_ms: Option<f64>,
    pub max_cost: Option<f64>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RoutingCandidate {
    pub configuration: Configuration,
    pub available: bool,
    pub reason: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RoutingEvidenceQuery {
    pub schema_version: u32,
    pub mode: String,
    pub purpose: String,
    pub target_version_id: Option<String>,
    pub target_family: String,
    pub work_class_id: String,
    pub facets: TaskFacets,
    pub role_context_hash: String,
    pub entry_state_hash: Option<String>,
    pub candidates: Vec<RoutingCandidate>,
    pub cutoff_at: i64,
    pub permitted_splits: Vec<String>,
    pub objective: RoutingObjective,
    pub constraints: RoutingConstraints,
    pub max_age_ms: u64,
    /// Some keeps only runs with exactly this timeout. None keeps every run
    /// that gave each case at least its published time budget.
    #[serde(default)]
    pub timeout_seconds: Option<u32>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutingEvidenceRow {
    pub candidate_key: String,
    pub configuration: Configuration,
    pub available: bool,
    pub eligible: bool,
    pub status: String,
    pub reason: String,
    pub quality: Option<f64>,
    pub mean_duration_ms: Option<f64>,
    pub mean_cost: Option<f64>,
    pub sample_count: u32,
    pub missing_count: u32,
    pub protocol_timeout_seconds: Option<u32>,
    pub family_count: u32,
    pub latest_evidence_at: Option<i64>,
    pub attempt_ids: Vec<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutingEvidence {
    pub schema_version: u32,
    pub generated_at: i64,
    pub query_hash: String,
    pub mode: String,
    pub candidates: Vec<RoutingEvidenceRow>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DecisionSnapshot {
    pub schema_version: u32,
    pub id: String,
    pub run_id: String,
    pub version_id: String,
    pub task_family: String,
    pub split: String,
    pub created_at: i64,
    pub work_class_id: String,
    pub role_id: Option<String>,
    pub facets: TaskFacets,
    pub role_context_hash: String,
    pub entry_state: Option<EntryState>,
    pub public_prompt: String,
    pub public_fixtures: Vec<Fixture>,
    pub role_prompt: String,
    pub candidates: Vec<RoutingCandidate>,
    pub selection_provenance: String,
    pub request: RunRequest,
    pub feature_extraction_version: String,
    pub objective: RoutingObjective,
    pub constraints: RoutingConstraints,
    pub permissions: Permissions,
    pub execution_profile: String,
    pub measurement_profile: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CandidateObservation {
    pub id: String,
    pub captured_at: i64,
    pub provider_id: String,
    pub account_id: Option<String>,
    pub models: Vec<InventoryModel>,
    pub authoritative: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub forced_refresh: Option<InventoryRefresh>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InventoryRefresh {
    pub window_id: uuid::Uuid,
    pub started_at: i64,
    pub model_id: String,
    pub result_sha256: String,
}
/// How one pool case separates the models measured on it, from each model's
/// standing cell: who passed it every time, how far apart the models are,
/// and how often its repetitions disagree.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CaseStats {
    pub version_id: String,
    pub definition_id: String,
    /// Models with a complete cell on the case.
    pub models: u32,
    /// Of them, the models that passed every repetition (a judged case: a
    /// mean of half the points or more).
    pub passed: u32,
    /// The widest gap between two models' shares of passed repetitions, 0 to
    /// 1: 0 when every model did alike, 1 when one always passed and another
    /// never did.
    pub spread: Option<f64>,
    /// Complete cells whose repetitions disagree: some passed, some did not.
    pub flaky: u32,
    /// Every model measured, at least two, passed it every time: a case for
    /// the smoke set, not the rating.
    pub smoke: bool,
}
/// A dated, frozen set of case versions: from its date on, the pool the
/// boards measure, so a step in a model's points at a release reads as the
/// pool changing, not the model.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PoolRelease {
    pub id: String,
    pub name: String,
    pub created_at: i64,
    pub version_ids: Vec<String>,
}
/// What the analyses read of a definition: whether and when it was archived.
/// Its draft stays in the store, and [`QueryData::versions`] carries every
/// published manifest.
#[derive(Debug, Clone, Default)]
pub struct DefinitionState {
    pub id: String,
    pub archived: bool,
    pub archived_at: Option<i64>,
    /// Earlier archive periods a restore closed, as (archived_at, restored_at).
    pub archive_history: Vec<(i64, i64)>,
}
#[derive(Debug, Clone)]
pub struct QueryData {
    /// Active corrections apply at every cutoff. Keep the full publication
    /// and release timelines so a rejected head cannot reveal an older one.
    pub excluded_version_ids: std::collections::BTreeSet<String>,
    pub definitions: Vec<DefinitionState>,
    pub versions: Vec<BenchmarkVersion>,
    pub runs: Vec<BenchmarkRun>,
    pub attempts: Vec<Attempt>,
    /// Every pool release, oldest first.
    pub releases: Vec<PoolRelease>,
    /// The protocol the ledger is read under: how many scored repetitions a
    /// cell needs before its case counts. A case may declare more.
    pub required_repetitions: u32,
}

fn is_zero(value: &u32) -> bool {
    *value == 0
}

/// Fewest judges whose votes may settle a rendering.
pub(crate) const MIN_JUDGES: usize = 2;

/// Most judges on one panel; plan admission reserves this many calls.
pub(crate) const MAX_JUDGES: usize = 3;
/// How many seats of a panel must be judges that are no model of the case's
/// authors, so the author's own reading never carries a verdict: an author's
/// model may take a seat, the third, beside two others (owner, 11-23).
pub(crate) const MIN_OTHER_JUDGES: usize = 2;

/// A rendering whose panel a pause or busy judges held back: its generation
/// is sealed and the run asks the panel before any new generation.
pub(crate) const AWAITING_JUDGES: &str = "awaiting_judges";

/// An evaluator error meaning the candidate's own code drove its check or
/// browser job into the job's own ceiling (a root-owned receipt says so,
/// see `benchmark_sandbox::Output::candidate_limit`): the answer past its
/// budget, which settles as `budget_reached`, scored 0.
pub(crate) const CANDIDATE_LIMIT: &str = "candidate_limit";

/// The time a turn of `draft` gets from a run that allows `requested` seconds:
/// the run's limit, or a continuation's frozen remaining budget when that is
/// shorter. The case's own `limits.timeout_seconds` is the least a run must
/// allow it, never a stop: a model takes the time it needs.
pub(crate) fn effective_timeout_seconds(requested: u32, draft: &BenchmarkDraft) -> u32 {
    requested.min(
        draft
            .entry_state
            .as_ref()
            .map_or(u32::MAX, |entry| entry.remaining_budget_seconds),
    )
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CollectionContext {
    pub schema_version: u32,
    pub attempt_id: String,
    pub run_id: String,
    pub version_id: String,
    pub version_content_hash: String,
    pub manifest_hash: String,
    pub timeout_seconds: u32,
    pub budget: super::artifact_context::BudgetLease,
    pub repository: super::artifact_context::Input,
    pub content_hash: String,
}
