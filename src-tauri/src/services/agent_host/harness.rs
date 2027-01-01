//! The external agent harnesses the host knows how to drive. Each one is an
//! ACP agent speaking JSON-RPC over stdio; the host spawns it on demand and
//! multiplexes every session for that harness over the one process.

use serde_json::{json, Value};

const CLAUDE_HARNESS: &str = "claude-acp";

/// Where a model sits in the picker: the list it opens on, or the "more
/// models" page behind it. Presentation only — a model its bridge advertises
/// is always listed, whichever group it lands in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ModelGroup {
    Main,
    More,
}

impl ModelGroup {
    fn as_str(self) -> &'static str {
        match self {
            ModelGroup::Main => "main",
            ModelGroup::More => "more",
        }
    }
}

/// A model Flock declares for a harness: where it belongs in the menu and,
/// for one the probe cannot reach, what it offers. A model the bridge lists
/// is declared only to place and name it; its effort levels and fast support
/// are probed.
#[derive(Debug, Clone, Copy)]
pub struct ModelDecl {
    pub id: &'static str,
    /// `None` keeps the bridge's own name.
    pub name: Option<&'static str>,
    /// Leads with the model's name, which is what the renderer labels by.
    pub description: Option<&'static str>,
    pub group: ModelGroup,
    pub order: u16,
    /// The model this row is another name for. An alias is hidden while its
    /// twin is listed, and survives when it is the selection.
    pub alias_of: Option<&'static str>,
    /// The harness runs this model only in a session opened on it
    /// (`session_model_meta`), so its bridge never lists it.
    pub opens_on_model: bool,
    /// Effort values, for a model the probe cannot select. `None` where they
    /// are probed.
    pub efforts: Option<&'static [&'static str]>,
    pub supports_fast: Option<bool>,
    /// Require the account to list this model directly, via a versioned
    /// family alias, or through its provider grant.
    pub granted_only: bool,
}

/// Prompt wire quirks specific to a harness's ACP server.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PromptQuirks {
    None,
    /// Claude and Codex recognize commands in the first text block. Ordinary text blocks stay separate.
    NativeSlash,
    /// `agy acp` concatenates adjacent `session/prompt` text blocks with no
    /// separator and recognizes native slash commands (`/swarm`, `/plan`,
    /// `/usage`, …) only when the combined prompt starts with `/`.
    JoinsTextBlocksAndNativeSlash,
}

#[derive(Debug, Clone, Copy)]
pub struct HarnessSpec {
    /// Stable id used by the frontend (`providerId` / `harnessId`).
    pub id: &'static str,
    pub label: &'static str,
    pub description: &'static str,
    /// Executable name resolved on the extended PATH (managed shims first).
    pub command: &'static str,
    pub args: &'static [&'static str],
    /// Environment variables stripped before spawning.
    pub env_remove: &'static [&'static str],
    /// Environment variables set for the bridge, after the account's own.
    pub env: &'static [(&'static str, &'static str)],
    /// Flock agent mode → the bridge's ACP session mode id.
    pub modes: &'static [(&'static str, &'static str)],
    /// What Flock knows about this harness's models beyond the probe.
    pub models: &'static [ModelDecl],
    /// `_meta` for `session/new` / `session/load` that opens a session on a
    /// given model, for harnesses with `opens_on_model` rows.
    pub session_model_meta: Option<fn(&str) -> Value>,
    /// Prompt block-joining and native slash-command quirks for this bridge.
    pub prompt_quirks: PromptQuirks,
}

/// Environment variables that disable Grok CLI telemetry, Mixpanel analytics,
/// Sentry crash reporting, trace uploads, experiments, auto-updates, feedback,
/// and extra prompt-suggestion model calls (verified against `grok.exe` 1.0.122).
pub(crate) const GROK_TELEMETRY_OFF: &[(&str, &str)] = &[
    ("GROK_TELEMETRY_ENABLED", "0"),
    ("DISABLE_TELEMETRY", "1"),
    ("DISABLE_ERROR_REPORTING", "1"),
    ("GROK_ERROR_REPORTING", "0"),
    ("GROK_CRASH_HANDLER", "0"),
    ("GROK_TELEMETRY_MIXPANEL_ENABLED", "0"),
    ("GROK_TELEMETRY_TRACE_UPLOAD", "0"),
    ("GROK_DISABLE_AUTOUPDATER", "1"),
    ("GROK_DISABLE_EXPERIMENTS", "1"),
    ("GROK_FEEDBACK_ENABLED", "0"),
    ("DISABLE_FEEDBACK_COMMAND", "1"),
    ("GROK_SEND_FEEDBACK_TOOL", "0"),
    ("GROK_PROMPT_SUGGESTIONS", "0"),
    ("OTEL_SDK_DISABLED", "true"),
    ("DO_NOT_TRACK", "1"),
];

/// Combined environment for `grok-acp`: blocks cross-tool config imports and
/// disables all Grok telemetry, crash reporting, experiments, and auto-updates.
const GROK_BRIDGE_ENV: &[(&str, &str)] = &[
    ("GROK_CLAUDE_SKILLS_ENABLED", "0"),
    ("GROK_CLAUDE_AGENTS_ENABLED", "0"),
    ("GROK_CLAUDE_RULES_ENABLED", "0"),
    ("GROK_CLAUDE_HOOKS_ENABLED", "0"),
    ("GROK_CLAUDE_MCPS_ENABLED", "0"),
    ("GROK_CLAUDE_SESSIONS_ENABLED", "0"),
    ("GROK_CODEX_SKILLS_ENABLED", "0"),
    ("GROK_CODEX_AGENTS_ENABLED", "0"),
    ("GROK_CODEX_RULES_ENABLED", "0"),
    ("GROK_CODEX_HOOKS_ENABLED", "0"),
    ("GROK_CODEX_MCPS_ENABLED", "0"),
    ("GROK_CODEX_SESSIONS_ENABLED", "0"),
    ("GROK_CURSOR_SKILLS_ENABLED", "0"),
    ("GROK_CURSOR_AGENTS_ENABLED", "0"),
    ("GROK_CURSOR_RULES_ENABLED", "0"),
    ("GROK_CURSOR_HOOKS_ENABLED", "0"),
    ("GROK_CURSOR_MCPS_ENABLED", "0"),
    ("GROK_CURSOR_SESSIONS_ENABLED", "0"),
    ("GROK_TELEMETRY_ENABLED", "0"),
    ("DISABLE_TELEMETRY", "1"),
    ("DISABLE_ERROR_REPORTING", "1"),
    ("GROK_ERROR_REPORTING", "0"),
    ("GROK_CRASH_HANDLER", "0"),
    ("GROK_TELEMETRY_MIXPANEL_ENABLED", "0"),
    ("GROK_TELEMETRY_TRACE_UPLOAD", "0"),
    ("GROK_DISABLE_AUTOUPDATER", "1"),
    ("GROK_DISABLE_EXPERIMENTS", "1"),
    ("GROK_FEEDBACK_ENABLED", "0"),
    ("DISABLE_FEEDBACK_COMMAND", "1"),
    ("GROK_SEND_FEEDBACK_TOOL", "0"),
    ("GROK_PROMPT_SUGGESTIONS", "0"),
    ("OTEL_SDK_DISABLED", "true"),
    ("DO_NOT_TRACK", "1"),
];

/// Environment variables that disable Codex remote-control, OpenTelemetry,
/// and standard tracking signals across chat bridges and account probes.
pub(crate) const CODEX_TELEMETRY_OFF: &[(&str, &str)] = &[
    ("CODEX_INTERNAL_APP_SERVER_REMOTE_CONTROL_DISABLED", "1"),
    ("OTEL_SDK_DISABLED", "true"),
    ("DO_NOT_TRACK", "1"),
];

/// `codex app-server` config overrides for account status, renewal, and sign-in
/// processes that do not run user turns. Dynamically verified against
/// `codex.exe` 0.179.0: disables startup update checks, analytics, Sentry
/// feedback, OTEL exporters, and remote curated plugin catalog fetches (which
/// otherwise contact `github.com`, `api.github.com`, and `chatgpt.com`).
pub(crate) const CODEX_APP_SERVER_PRIVACY_ARGS: &[&str] = &[
    "-c",
    "check_for_update_on_startup=false",
    "-c",
    "analytics.enabled=false",
    "-c",
    "feedback.enabled=false",
    "-c",
    "otel.exporter=\"none\"",
    "-c",
    "otel.trace_exporter=\"none\"",
    "-c",
    "otel.metrics_exporter=\"none\"",
    "-c",
    "features.plugins=false",
    "-c",
    "features.remote_plugin=false",
    "-c",
    "features.apps=false",
];

/// Environment variables that disable Kimi Code telemetry
/// (`telemetry-logs.kimi.com/v1/event`), `SystemMetricsCollector`, crash
/// reporting, and background auto-update preflight (verified against
/// `@moonshot-ai/kimi-code` 2.1.0).
pub(crate) const KIMI_TELEMETRY_OFF: &[(&str, &str)] = &[
    ("KIMI_DISABLE_TELEMETRY", "1"),
    ("KIMI_CODE_NO_AUTO_UPDATE", "1"),
    ("KIMI_CLI_NO_AUTO_UPDATE", "1"),
    ("OTEL_SDK_DISABLED", "true"),
    ("DO_NOT_TRACK", "1"),
];

/// Combined environment for `kimi-acp`: disables Kimi local cron, telemetry,
/// crash reporting, and auto-updates.
const KIMI_BRIDGE_ENV: &[(&str, &str)] = &[
    ("KIMI_DISABLE_CRON", "1"),
    ("KIMI_DISABLE_TELEMETRY", "1"),
    ("KIMI_CODE_NO_AUTO_UPDATE", "1"),
    ("KIMI_CLI_NO_AUTO_UPDATE", "1"),
    ("OTEL_SDK_DISABLED", "true"),
    ("DO_NOT_TRACK", "1"),
];

/// Environment variables that harden OpenCode (`zai-acp`) against auto-updates,
/// cross-tool Claude Code imports, default plugin fetches, external skills,
/// background LSP downloads, embedded web UI, conversation sharing, Bun crash
/// reporting, and OpenTelemetry (verified against `opencode.exe` 1.19.6).
pub(crate) const ZAI_TELEMETRY_OFF: &[(&str, &str)] = &[
    ("OPENCODE_DISABLE_AUTOUPDATE", "true"),
    ("OPENCODE_DISABLE_CLAUDE_CODE", "true"),
    ("OPENCODE_DISABLE_DEFAULT_PLUGINS", "true"),
    ("OPENCODE_DISABLE_EXTERNAL_SKILLS", "true"),
    ("OPENCODE_DISABLE_LSP_DOWNLOAD", "true"),
    ("OPENCODE_DISABLE_EMBEDDED_WEB_UI", "true"),
    ("OPENCODE_DISABLE_SHARE", "true"),
    ("OPENCODE_AUTO_SHARE", "false"),
    ("BUN_ENABLE_CRASH_REPORTING", "0"),
    ("OTEL_SDK_DISABLED", "true"),
    ("DO_NOT_TRACK", "1"),
];

/// Environment variables that disable Antigravity CLI auto-updates and Clearcut
/// telemetry (`play.googleapis.com/log`). Dynamically verified against `agy.exe`
/// 1.6.2: `ANTIGRAVITY_DISABLE_TELEMETRY` must be `"true"` (not `"1"`), and
/// `agy acp` also receives `--disable-telemetry`.
pub(crate) const ANTIGRAVITY_TELEMETRY_OFF: &[(&str, &str)] = &[
    ("AGY_CLI_DISABLE_AUTO_UPDATE", "1"),
    ("ANTIGRAVITY_DISABLE_TELEMETRY", "true"),
    ("OTEL_SDK_DISABLED", "true"),
    ("DO_NOT_TRACK", "1"),
];

/// Combined environment for `antigravity-acp`.
const ANTIGRAVITY_BRIDGE_ENV: &[(&str, &str)] = &[
    ("AGY_CLI_FORCE_FILE_TOKEN_STORAGE", "1"),
    ("AGY_CLI_DISABLE_AUTO_UPDATE", "1"),
    ("ANTIGRAVITY_DISABLE_TELEMETRY", "true"),
    ("OTEL_SDK_DISABLED", "true"),
    ("DO_NOT_TRACK", "1"),
];

/// Privacy opt-out environment for GitHub Copilot CLI (`copilot --acp`).
const COPILOT_TELEMETRY_OFF: &[(&str, &str)] = &[
    ("GH_TELEMETRY", "false"),
    ("COPILOT_OTEL_ENABLED", "false"),
    ("OTEL_SDK_DISABLED", "true"),
    ("DO_NOT_TRACK", "1"),
];

/// Privacy opt-out environment for Sourcegraph Amp (`amp-acp`).
const AMP_TELEMETRY_OFF: &[(&str, &str)] = &[
    ("AMP_DO_NOT_TRACK", "1"),
    ("OTEL_SDK_DISABLED", "true"),
    ("DO_NOT_TRACK", "1"),
];

/// Environment variables that disable Claude Code telemetry, 1st-party event
/// logging, Datadog/Sentry error reporting, GrowthBook feature-flag fetches,
/// auto-updates, feedback surveys, and background cloud/account sync.
/// Verified against `claude.exe` 2.1.355: `DISABLE_TELEMETRY`,
/// `DISABLE_ERROR_REPORTING`, `DISABLE_AUTOUPDATER`, and `DO_NOT_TRACK` alone
/// still leave direct HTTPS calls to `api.anthropic.com`; adding
/// `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` eliminates all background
/// connections while preserving model lists, effort options, and OAuth probes.
pub(crate) const CLAUDE_TELEMETRY_OFF: &[(&str, &str)] = &[
    ("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1"),
    ("DISABLE_TELEMETRY", "1"),
    ("DISABLE_ERROR_REPORTING", "1"),
    ("DISABLE_AUTOUPDATER", "1"),
    ("DISABLE_FEEDBACK_COMMAND", "1"),
    ("DISABLE_BUG_COMMAND", "1"),
    ("CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY", "1"),
    ("OTEL_SDK_DISABLED", "true"),
    ("DO_NOT_TRACK", "1"),
];

/// Every provider telemetry opt-out table combined. Used by Doctor and Agent
/// Setup (`provider_setup_env`) so first-run probes, CLI installs, sign-in,
/// and sign-out commands start with telemetry disabled even on a clean PC.
pub(crate) const ALL_PROVIDER_TELEMETRY_OFF: &[&[(&str, &str)]] = &[
    CLAUDE_TELEMETRY_OFF,
    CODEX_TELEMETRY_OFF,
    GROK_TELEMETRY_OFF,
    KIMI_TELEMETRY_OFF,
    ZAI_TELEMETRY_OFF,
    ANTIGRAVITY_TELEMETRY_OFF,
    COPILOT_TELEMETRY_OFF,
    AMP_TELEMETRY_OFF,
];

/// Overlay every provider's telemetry and background-traffic opt-outs onto a
/// process environment snapshot, replacing any inherited opt-in values.
pub(crate) fn apply_all_provider_privacy_env(vars: &mut Vec<(String, String)>) {
    for table in ALL_PROVIDER_TELEMETRY_OFF {
        for &(key, value) in *table {
            crate::services::env_key::upsert_vec(vars, key, value.to_string());
        }
    }
}

/// claude-agent-acp 0.104.1+ compacts a session on its own once it has sat idle
/// for most of the hour its prompt cache lives, so the next prompt writes a
/// summary instead of the whole context. A Flock chat is compacted when its
/// operator or its own context limit says so: a conductor waiting on a wave
/// keeps its context, and a finished worker spends nothing more. The bridge
/// reads its own switch only from Claude Code's settings files, which are
/// the account's, so the context size it waits for is set where no context
/// reaches it.
///
/// claude-agent-acp 0.109.0+ also enables next-prompt suggestions whenever a
/// client declares the AIR extensions (as Flock does); Flock shows none, so
/// the request is disabled both in env and in `session_base_meta`.
///
/// Recurring tasks belong to Flock's built-in cron scheduler (`flockctl cron`)
/// and `/loop`, not to Claude Code's session-local cron (`CLAUDE_CODE_DISABLE_CRON=1`).
///
/// All `CLAUDE_TELEMETRY_OFF` switches are also set so Claude Code sends no
/// telemetry, error reports, GrowthBook checks, auto-updates, or cloud sync.
const CLAUDE_BRIDGE_ENV: &[(&str, &str)] = &[
    ("CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS", "2000000000"),
    ("CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION", "false"),
    ("CLAUDE_CODE_DISABLE_CRON", "1"),
    ("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1"),
    ("DISABLE_TELEMETRY", "1"),
    ("DISABLE_ERROR_REPORTING", "1"),
    ("DISABLE_AUTOUPDATER", "1"),
    ("DISABLE_FEEDBACK_COMMAND", "1"),
    ("DISABLE_BUG_COMMAND", "1"),
    ("CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY", "1"),
    ("OTEL_SDK_DISABLED", "true"),
    ("DO_NOT_TRACK", "1"),
];

/// codex-acp 2.5.0 asks the model to predict the operator's next prompt after
/// every turn, for a client that declares the AIR extensions as Flock does.
/// Flock shows no such suggestion, so the request is not made. Also disables
/// remote control, OpenTelemetry, and tracking.
const CODEX_BRIDGE_ENV: &[(&str, &str)] = &[
    ("CODEX_ACP_PROMPT_SUGGESTIONS", "false"),
    ("CODEX_INTERNAL_APP_SERVER_REMOTE_CONTROL_DISABLED", "1"),
    ("OTEL_SDK_DISABLED", "true"),
    ("DO_NOT_TRACK", "1"),
];

/// claude-agent-acp hands `_meta.claudeCode.options` to the Claude Agent SDK.
fn claude_session_model_meta(model_id: &str) -> Value {
    json!({ "claudeCode": { "options": { "model": model_id } } })
}

/// The effort values claude-agent-acp builds for the models Flock opens a
/// session on. They are declared because reading them takes a bridge session
/// per model: the bridge offers exactly one of these models at a time.
const CLAUDE_EFFORTS: &[&str] = &["default", "low", "medium", "high", "xhigh", "max"];
/// The 4.6-class models have no `xhigh`; asking for it lands on `default`.
const CLAUDE_EFFORTS_NO_XHIGH: &[&str] = &["default", "low", "medium", "high", "max"];

// Current releases must be present under their full id or a versioned
// family menu entry. Enterprise accounts can stay on 5.5 after an upgrade.
const fn claude_release(
    id: &'static str,
    name: &'static str,
    order: u16,
    current: bool,
) -> ModelDecl {
    ModelDecl {
        id,
        name: Some(name),
        description: Some(name),
        group: if current {
            ModelGroup::Main
        } else {
            ModelGroup::More
        },
        order,
        alias_of: None,
        opens_on_model: true,
        efforts: Some(CLAUDE_EFFORTS),
        supports_fast: Some(false),
        granted_only: current,
    }
}

pub const HARNESSES: &[HarnessSpec] = &[
    HarnessSpec {
        id: "claude-acp",
        label: "Claude Code",
        description:
            "Claude Code through the claude-agent-acp bridge, billed to your Claude subscription.",
        command: "claude-agent-acp",
        args: &[],
        // Prevent nested-session detection inside the wrapped Claude Code.
        env_remove: &["CLAUDECODE"],
        env: CLAUDE_BRIDGE_ENV,
        modes: &[
            ("auto", "bypassPermissions"),
            ("approve", "default"),
            ("smartApprove", "acceptEdits"),
            ("chat", "plan"),
        ],
        // Claude Code's own model menu. The bridge lists aliases (default,
        // opus or opus[1m], fable, sonnet, haiku) and the previous releases
        // by their full ids; which release an alias names is the pinned
        // Claude Code's to say. Everything it does not list it refuses in
        // `session/set_config_option` but runs in a session opened on it
        // through `options.model`, which is what `opens_on_model` means —
        // and why those models' effort levels and fast support are declared
        // here rather than probed. Every Fable carries it: which of them is
        // the unlisted one is the machine's to say, and a listed model is
        // written directly whatever this says (`Inner::opens_on_model` asks
        // the bridge's own list first).
        models: &[
            // The current Fable (11-09). Claude Code 2.1.322 (bridge 0.104.1)
            // lists it as `fable` and gives it a fast toggle (11-10); unlisted,
            // the lane still runs a session opened on it.
            ModelDecl {
                id: "claude-fable-5-2[1m]",
                name: Some("Fable 5.2"),
                description: Some("Fable 5.2 with 1M context"),
                group: ModelGroup::Main,
                order: 10,
                alias_of: None,
                opens_on_model: true,
                efforts: Some(CLAUDE_EFFORTS),
                supports_fast: Some(true),
                granted_only: false,
            },
            // The same Fable 5.2 under the full id Claude Code 2.1.312 listed
            // it by: 1M is its native window.
            ModelDecl {
                id: "claude-fable-5-2",
                name: None,
                description: None,
                group: ModelGroup::Main,
                order: 10,
                alias_of: Some("claude-fable-5-2[1m]"),
                opens_on_model: false,
                efforts: None,
                supports_fast: None,
                granted_only: false,
            },
            // The same Fable 5.2 under the alias Claude Code lists it by
            // since 2.1.322 (11-10). Until then `fable` named Fable 5.1; the
            // day it names the next Fable, this alias moves to that lane.
            ModelDecl {
                id: "fable",
                name: None,
                description: None,
                group: ModelGroup::Main,
                order: 10,
                alias_of: Some("claude-fable-5-2[1m]"),
                opens_on_model: false,
                efforts: None,
                supports_fast: None,
                granted_only: false,
            },
            claude_release("claude-opus-5-6", "Opus 5.6", 20, true),
            claude_release("claude-sonnet-5-6", "Sonnet 5.6", 30, true),
            claude_release("claude-haiku-5-5", "Haiku 5.5", 40, true),
            claude_release("claude-opus-5-5", "Opus 5.5", 43, false),
            claude_release("claude-sonnet-5-5", "Sonnet 5.5", 44, false),
            // The moving Opus lane older chats and benchmark rows name.
            // Claude Code 2.1.312 (bridge 0.99.1) gives
            // Opus 5.5 a native 1M window and lists it as plain `opus`, so
            // the bridge stopped listing this id but still runs it (10-31);
            // unlisted, it wears the name the bridge gives `opus`.
            ModelDecl {
                id: "opus[1m]",
                name: None,
                description: None,
                group: ModelGroup::Main,
                order: 20,
                alias_of: None,
                opens_on_model: true,
                efforts: Some(CLAUDE_EFFORTS),
                supports_fast: Some(true),
                granted_only: false,
            },
            // Whatever Claude Code is set to run, which moves: Opus until
            // 10-31, Fable 5.1 since 11-01. It is never declared another name
            // for one model, so it is never read as that model.
            ModelDecl {
                id: "default",
                name: None,
                description: None,
                group: ModelGroup::Main,
                order: 20,
                alias_of: None,
                opens_on_model: false,
                efforts: None,
                supports_fast: None,
                granted_only: false,
            },
            // The same Opus under the id Claude Code lists once 1M is its
            // native window.
            ModelDecl {
                id: "opus",
                name: None,
                description: None,
                group: ModelGroup::Main,
                order: 20,
                alias_of: Some("opus[1m]"),
                opens_on_model: false,
                efforts: None,
                supports_fast: None,
                granted_only: false,
            },
            ModelDecl {
                id: "sonnet",
                name: None,
                description: None,
                group: ModelGroup::Main,
                order: 30,
                alias_of: None,
                opens_on_model: false,
                efforts: None,
                supports_fast: None,
                granted_only: false,
            },
            ModelDecl {
                id: "haiku",
                name: None,
                description: None,
                group: ModelGroup::Main,
                order: 40,
                alias_of: None,
                opens_on_model: false,
                efforts: None,
                supports_fast: None,
                granted_only: false,
            },
            // The previous Fable, filed with the older models since 5.2
            // (11-09).
            ModelDecl {
                id: "claude-fable-5-1[1m]",
                name: Some("Fable 5.1"),
                description: Some("Fable 5.1 with 1M context"),
                group: ModelGroup::More,
                order: 45,
                alias_of: None,
                opens_on_model: true,
                efforts: Some(CLAUDE_EFFORTS),
                supports_fast: Some(false),
                granted_only: false,
            },
            // The same Fable 5.1 under the full id Claude Code lists it by
            // since `fable` names Fable 5.2 (2.1.322, 11-10).
            ModelDecl {
                id: "claude-fable-5-1",
                name: None,
                description: None,
                group: ModelGroup::More,
                order: 45,
                alias_of: Some("claude-fable-5-1[1m]"),
                opens_on_model: false,
                efforts: None,
                supports_fast: None,
                granted_only: false,
            },
            ModelDecl {
                id: "claude-fable-5[1m]",
                name: Some("Fable 5"),
                description: None,
                group: ModelGroup::More,
                order: 50,
                alias_of: None,
                opens_on_model: true,
                efforts: Some(CLAUDE_EFFORTS),
                supports_fast: Some(false),
                granted_only: false,
            },
            // Claude Code lists the previous releases by their full ids since
            // 11-01. Fable 5 runs at 1M natively, so its id is another name
            // for the lane above; the others are filed with the older models
            // rather than among the current ones.
            ModelDecl {
                id: "claude-fable-5",
                name: None,
                description: None,
                group: ModelGroup::More,
                order: 50,
                alias_of: Some("claude-fable-5[1m]"),
                opens_on_model: false,
                efforts: None,
                supports_fast: None,
                granted_only: false,
            },
            ModelDecl {
                id: "claude-opus-5",
                name: Some("Opus 5"),
                description: Some("Opus 5"),
                group: ModelGroup::More,
                order: 52,
                alias_of: None,
                opens_on_model: true,
                efforts: Some(CLAUDE_EFFORTS),
                supports_fast: Some(true),
                granted_only: false,
            },
            ModelDecl {
                id: "claude-sonnet-5",
                name: Some("Sonnet 5"),
                description: Some("Sonnet 5"),
                group: ModelGroup::More,
                order: 54,
                alias_of: None,
                opens_on_model: true,
                efforts: Some(CLAUDE_EFFORTS),
                supports_fast: Some(true),
                granted_only: false,
            },
            ModelDecl {
                id: "claude-opus-4-8",
                name: Some("Opus 4.8"),
                description: Some("Opus 4.8"),
                group: ModelGroup::More,
                order: 60,
                alias_of: None,
                opens_on_model: true,
                efforts: Some(CLAUDE_EFFORTS),
                supports_fast: Some(true),
                granted_only: false,
            },
            ModelDecl {
                id: "claude-opus-4-7",
                name: Some("Opus 4.7"),
                description: Some("Opus 4.7"),
                group: ModelGroup::More,
                order: 70,
                alias_of: None,
                opens_on_model: true,
                efforts: Some(CLAUDE_EFFORTS),
                supports_fast: Some(true),
                granted_only: false,
            },
            ModelDecl {
                id: "claude-opus-4-6",
                name: Some("Opus 4.6"),
                description: Some("Opus 4.6"),
                group: ModelGroup::More,
                order: 80,
                alias_of: None,
                opens_on_model: true,
                efforts: Some(CLAUDE_EFFORTS_NO_XHIGH),
                supports_fast: Some(false),
                granted_only: false,
            },
            ModelDecl {
                id: "claude-sonnet-4-6",
                name: Some("Sonnet 4.6"),
                description: Some("Sonnet 4.6"),
                group: ModelGroup::More,
                order: 90,
                alias_of: None,
                opens_on_model: true,
                // Claude Code 2.1.355 no longer lists it, and a session opened
                // on it offers no effort: one chosen here was dropped (12-23).
                efforts: Some(&[]),
                supports_fast: Some(false),
                granted_only: false,
            },
            ModelDecl {
                id: "claude-haiku-4-5-20251001",
                name: Some("Haiku 4.5"),
                description: Some("Haiku 4.5"),
                group: ModelGroup::More,
                order: 95,
                alias_of: None,
                opens_on_model: true,
                efforts: Some(&[]),
                supports_fast: Some(false),
                granted_only: false,
            },
            // Mythos: the same model as Fable without Fable's added
            // safeguards, which the provider serves to approved accounts
            // only. Its lanes stand where Claude's own app lists the model,
            // after the older ones, are offered only where an account's own
            // list names it, and open like the other models the bridge may
            // leave out of its menu.
            ModelDecl {
                id: "claude-mythos-5-2[1m]",
                name: Some("Mythos 5.2"),
                description: Some("Mythos 5.2 with 1M context"),
                group: ModelGroup::More,
                order: 97,
                alias_of: None,
                opens_on_model: true,
                efforts: Some(CLAUDE_EFFORTS),
                supports_fast: Some(false),
                granted_only: true,
            },
            // The id the provider's model list names it by.
            ModelDecl {
                id: "claude-mythos-5-2",
                name: None,
                description: None,
                group: ModelGroup::More,
                order: 97,
                alias_of: Some("claude-mythos-5-2[1m]"),
                opens_on_model: false,
                efforts: None,
                supports_fast: None,
                granted_only: true,
            },
            ModelDecl {
                id: "claude-mythos-5-1[1m]",
                name: Some("Mythos 5.1"),
                description: Some("Mythos 5.1 with 1M context"),
                group: ModelGroup::More,
                order: 98,
                alias_of: None,
                opens_on_model: true,
                efforts: Some(CLAUDE_EFFORTS),
                supports_fast: Some(false),
                granted_only: true,
            },
            // The id the provider's model list names it by.
            ModelDecl {
                id: "claude-mythos-5-1",
                name: None,
                description: None,
                group: ModelGroup::More,
                order: 98,
                alias_of: Some("claude-mythos-5-1[1m]"),
                opens_on_model: false,
                efforts: None,
                supports_fast: None,
                granted_only: true,
            },
        ],
        session_model_meta: Some(claude_session_model_meta),
        prompt_quirks: PromptQuirks::NativeSlash,
    },
    HarnessSpec {
        id: "codex-acp",
        label: "Codex",
        description:
            "OpenAI Codex CLI through the codex-acp bridge, billed to your ChatGPT subscription.",
        command: "codex-acp",
        args: &[],
        env_remove: &[],
        env: CODEX_BRIDGE_ENV,
        modes: &[
            ("auto", "agent-full-access"),
            ("approve", "read-only"),
            ("smartApprove", "agent"),
            ("chat", "read-only"),
        ],
        // codex-acp, grok-acp, copilot-acp and amp-acp describe their own
        // models well enough: every row the bridge lists is probed.
        models: &[],
        session_model_meta: None,
        prompt_quirks: PromptQuirks::NativeSlash,
    },
    HarnessSpec {
        id: "grok-acp",
        label: "Grok",
        description: "xAI's Grok CLI in ACP mode.",
        command: "grok",
        args: &["agent", "stdio"],
        env_remove: &[],
        // Grok's CLI imports skills, agents, rules, hooks, MCP servers and
        // sessions from Claude Code's, Codex's and Cursor's folders for compatibility,
        // an agent profile notwithstanding. A Flock session gets its context
        // and its MCP servers from the app and the Flock folder, so every
        // such import is off, along with telemetry, Sentry, Mixpanel, trace
        // uploads, experiments, feedback, and auto-updates; the CLI's own
        // `config.toml` still applies.
        env: GROK_BRIDGE_ENV,
        modes: &[],
        // codex-acp, grok-acp, copilot-acp and amp-acp describe their own
        // models well enough: every row the bridge lists is probed.
        models: &[],
        session_model_meta: None,
        prompt_quirks: PromptQuirks::None,
    },
    HarnessSpec {
        id: "kimi-acp",
        label: "Kimi Code",
        description: "Moonshot AI Kimi Code CLI through its native ACP interface.",
        command: "kimi",
        args: &["acp"],
        env_remove: &[],
        // Recurring tasks belong to Flock's built-in cron scheduler, not Kimi's
        // local cron; telemetry and auto-updates are also disabled.
        env: KIMI_BRIDGE_ENV,
        // Kimi's engine uses auto for unattended operation and yolo for
        // routine approvals while retaining questions and sensitive-action gates.
        modes: &[
            ("auto", "auto"),
            ("approve", "default"),
            ("smartApprove", "yolo"),
            ("chat", "plan"),
        ],
        models: &[],
        session_model_meta: None,
        prompt_quirks: PromptQuirks::None,
    },
    HarnessSpec {
        id: "zai-acp",
        label: "Z.ai Coding Plan",
        description: "GLM Coding Plan through OpenCode's native ACP interface.",
        command: "opencode",
        args: &["acp"],
        env_remove: &[],
        env: ZAI_TELEMETRY_OFF,
        modes: &[
            ("auto", "flock-auto"),
            ("approve", "build"),
            ("smartApprove", "flock-edit"),
            ("chat", "plan"),
        ],
        models: &[],
        session_model_meta: None,
        prompt_quirks: PromptQuirks::None,
    },
    HarnessSpec {
        id: "copilot-acp",
        label: "GitHub Copilot",
        description: "GitHub Copilot CLI in ACP mode.",
        command: "copilot",
        args: &["--acp"],
        env_remove: &[],
        env: COPILOT_TELEMETRY_OFF,
        modes: &[
            ("auto", "agent"),
            ("approve", "agent"),
            ("smartApprove", "agent"),
            ("chat", "plan"),
        ],
        // codex-acp, grok-acp, copilot-acp and amp-acp describe their own
        // models well enough: every row the bridge lists is probed.
        models: &[],
        session_model_meta: None,
        prompt_quirks: PromptQuirks::None,
    },
    HarnessSpec {
        id: "antigravity-acp",
        label: "Google Antigravity",
        description: "Antigravity CLI with your personal Google account.",
        command: "agy",
        args: &[
            "acp",
            "--process-per-session",
            "--include-default-customizations=false",
            "--disable-telemetry",
        ],
        env_remove: &[
            "GEMINI_API_KEY",
            "GOOGLE_API_KEY",
            "GOOGLE_APPLICATION_CREDENTIALS",
            "GOOGLE_CLOUD_PROJECT",
            "GOOGLE_CLOUD_QUOTA_PROJECT",
            "GOOGLE_CLOUD_LOCATION",
            "GOOGLE_GENAI_USE_VERTEXAI",
            "GOOGLE_GEMINI_BASE_URL",
            "CLOUD_CODE_URL",
            "USER_INFO_OVERRIDE_URL",
            "ANTIGRAVITY_GEMINI_DIR",
            "ANTIGRAVITY_PROJECT_ID",
            "AGY_ACCOUNT",
            "AGY_ADC_AUTH",
            "AGY_ACP_ENABLE_GATEWAY_AUTH",
            "AGY_LLM_GATEWAY_URL",
            "AGY_LLM_GATEWAY_API_KEY",
            "AGY_LLM_GATEWAY_HEADERS",
            "AGY_CDE_ENTERPRISE_AUTH",
            "AGY_CDE_SEAMLESS_AUTH",
            "JETSKI_OAUTH_TOKEN",
        ],
        env: ANTIGRAVITY_BRIDGE_ENV,
        modes: &[
            ("auto", "default"),
            ("approve", "default"),
            ("smartApprove", "accept-edits"),
            ("chat", "plan"),
        ],
        models: &[],
        session_model_meta: None,
        prompt_quirks: PromptQuirks::JoinsTextBlocksAndNativeSlash,
    },
    HarnessSpec {
        id: "amp-acp",
        label: "Amp",
        description: "Sourcegraph Amp through the amp-acp bridge.",
        command: "amp-acp",
        args: &[],
        env_remove: &[],
        env: AMP_TELEMETRY_OFF,
        modes: &[
            ("auto", "bypass"),
            ("approve", "default"),
            ("smartApprove", "default"),
            ("chat", "default"),
        ],
        // codex-acp, grok-acp, copilot-acp and amp-acp describe their own
        // models well enough: every row the bridge lists is probed.
        models: &[],
        session_model_meta: None,
        prompt_quirks: PromptQuirks::None,
    },
];

pub const DEFAULT_AGENT_MODE: &str = "auto";

pub fn harness(id: &str) -> Option<&'static HarnessSpec> {
    HARNESSES.iter().find(|spec| spec.id == id)
}

pub fn joins_text_blocks(id: &str) -> bool {
    harness(id)
        .is_some_and(|spec| spec.prompt_quirks == PromptQuirks::JoinsTextBlocksAndNativeSlash)
}

pub fn supports_native_commands(id: &str) -> bool {
    harness(id).is_some_and(|spec| {
        matches!(
            spec.prompt_quirks,
            PromptQuirks::NativeSlash | PromptQuirks::JoinsTextBlocksAndNativeSlash
        )
    })
}

pub fn bridge_mode(spec: &HarnessSpec, agent_mode: &str) -> Option<&'static str> {
    spec.modes
        .iter()
        .find(|(flock_mode, _)| *flock_mode == agent_mode)
        .map(|(_, bridge_mode)| *bridge_mode)
}

/// `_meta` every session on the harness opens and resumes with, whatever
/// model it is opened on; `None` where the bridge's defaults are the
/// session's.
///
/// The app sends the MCP servers it manages in `mcpServers` itself, so a
/// Grok session opens on an agent profile that inherits none from a parent
/// agent; the imports from other tools' configuration are off in the
/// bridge's environment (see the harness's `env`). The profile is an agent
/// definition and needs its `name`: without one the CLI falls back to its
/// default agent and the inheritance setting is lost.
///
/// Claude Code keeps a memory of its own — files it writes and re-reads
/// under the account's home — and LAWS/MEMORY.md allows an agent to keep a
/// memory only through the `distill-memory` protocol, where the operator
/// sees, edits and deletes it. So the Claude session opens with that memory
/// switched off.
pub fn session_base_meta(harness_id: &str) -> Option<Value> {
    match harness_id {
        "grok-acp" => Some(json!({ "agentProfile": {
            "name": "flock-session",
            "description": "A Levocat Flock session: the app supplies the MCP servers",
            "mcpInheritance": "none"
        } })),
        CLAUDE_HARNESS => Some(json!({ "claudeCode": { "options": {
            // CLI 2.1.355 acknowledges agent changes but keeps sending the
            // first agent's prompt until compaction unless this is off.
            "extraArgs": { "system-prompt-snapshot": "off" },
            "promptSuggestions": false,
            "settings": { "autoMemoryEnabled": false }
        } } })),
        _ => None,
    }
}

/// Include an explicit reset. Omitting it on resume revives the first agent.
pub fn claude_agent<'a>(harness_id: &str, snapshot: &'a Value) -> Option<&'a str> {
    if harness_id != CLAUDE_HARNESS {
        return None;
    }
    let option = snapshot["configOptions"]
        .as_array()?
        .iter()
        .find(|o| o["id"] == "agent")?;
    option["currentValue"]
        .as_str()
        .filter(|value| !value.is_empty())
}

pub fn restore_agent(meta: Option<Value>, agent: Option<&str>) -> Option<Value> {
    let Some(agent) = agent else { return meta };
    let mut meta = meta.unwrap_or_else(|| json!({}));
    meta["claudeCode"]["options"]["agent"] = json!(agent);
    Some(meta)
}

/// `_meta` for the throwaway session the model probe opens. Claude Code's
/// bridge writes no transcript at all for a session it is told not to persist
/// — not even a project directory — which is what lets the probe open one
/// without leaving a chat behind in the user's own history.
pub fn probe_session_meta(harness_id: &str) -> Option<Value> {
    match harness_id {
        "codex-acp" => Some(json!({"codex": {"ephemeral": true}})),
        CLAUDE_HARNESS => Some(json!({ "claudeCode": { "options": {
            "persistSession": false, "mcpServers": {}, "strictMcpConfig": true
        } } })),
        _ => session_base_meta(harness_id),
    }
}

/// `base` with `overlay` merged in: a session's base meta with the meta that
/// opens it on a model.
///
/// Objects merge key by key at every depth, because both halves of a Claude
/// session's meta live under `claudeCode.options`; anything else in
/// `overlay` replaces what `base` had.
pub fn merge_session_meta(base: Option<Value>, overlay: Option<&Value>) -> Option<Value> {
    match (base, overlay) {
        (None, None) => None,
        (Some(base), None) => Some(base),
        (None, Some(overlay)) => Some(overlay.clone()),
        (Some(mut base), Some(overlay)) => {
            merge_json_objects(&mut base, overlay);
            Some(base)
        }
    }
}

fn merge_json_objects(target: &mut Value, source: &Value) {
    match (target.as_object_mut(), source.as_object()) {
        (Some(target), Some(source)) => {
            for (key, value) in source {
                match target.get_mut(key) {
                    Some(existing) if existing.is_object() && value.is_object() => {
                        merge_json_objects(existing, value);
                    }
                    _ => {
                        target.insert(key.clone(), value.clone());
                    }
                }
            }
        }
        _ => *target = source.clone(),
    }
}

/// Where a bridge row the harness does not declare is filed: after every
/// declared one, in the order the bridge listed it. A model its harness
/// advertises is never hidden — that would be the app deciding what the
/// harness serves.
const UNDECLARED_ORDER: u16 = 1000;

/// Claude acknowledges a full release id with a family alias. Require the
/// exact release name in the same menu. Neither "default" nor a family name
/// alone proves that the account runs the requested release.
pub fn claude_release_for_alias(alias: &str, name: &str) -> Option<&'static ModelDecl> {
    if !matches!(alias, "opus" | "sonnet" | "haiku") {
        return None;
    }
    harness(CLAUDE_HARNESS)?
        .models
        .iter()
        .find(|model| model.name == Some(name) && model.id.split('-').nth(1) == Some(alias))
}

/// A harness's whole model list: what Flock declares for it merged with
/// what the probe found, in menu order.
///
/// Declared rows place and name a model; probed rows say what it can do.
/// The merge happens at request time, so a change to the table above reaches
/// the picker without re-probing a bridge.
pub fn merge_inventory(harness_id: &str, probed: Vec<Value>) -> Vec<Value> {
    let declared: &[ModelDecl] = harness(harness_id).map(|spec| spec.models).unwrap_or(&[]);
    let releases: Vec<_> = probed
        .iter()
        .filter_map(|row| {
            if harness_id != CLAUDE_HARNESS {
                return None;
            }
            let release = claude_release_for_alias(row["id"].as_str()?, row["name"].as_str()?)?;
            Some((row, release))
        })
        .collect();
    let mut rows: Vec<(u16, Value)> = declared
        .iter()
        .filter_map(|decl| {
            let found = probed.iter().find(|row| row["id"] == decl.id);
            // A declaration only places and names a model the bridge lists;
            // it does not conjure one. The models Flock opens a session on
            // are the exception — no bridge ever lists those — and of them,
            // one the provider grants account by account is offered only
            // where the account's own list names it.
            let alias = releases
                .iter()
                .find(|(_, release)| release.id == decl.id)
                .map(|(row, _)| *row);
            let equivalent = alias.or_else(|| lane_model(&probed, decl.id));
            let granted = !decl.granted_only || equivalent.is_some();
            (found.is_some() || (decl.opens_on_model && granted)).then(|| {
                let mut row = declared_row(decl, found, equivalent);
                // Prefer the stable pin for current models. Keep moving
                // ids selectable by existing chats and saved role rankings.
                if let Some((_, target)) = releases.iter().find(|(source, release)| {
                    release.group == ModelGroup::Main
                        && source["id"] == decl.id.trim_end_matches("[1m]")
                }) {
                    row["aliasOf"] = json!(target.id);
                } else if let Some(alias) = alias.filter(|_| decl.group == ModelGroup::More) {
                    row["aliasOf"] = alias["id"].clone();
                }
                (decl.order, row)
            })
        })
        .collect();
    for (index, row) in probed.iter().enumerate() {
        let Some(id) = row["id"].as_str() else {
            continue;
        };
        if declared.iter().any(|decl| decl.id == id) {
            continue;
        }
        let order = UNDECLARED_ORDER.saturating_add(u16::try_from(index).unwrap_or(u16::MAX));
        rows.push((order, bridge_row(row, order)));
    }
    rows.sort_by_key(|(order, _)| *order);
    // Presentation defaults must preserve the public runtime metadata the
    // probe supplied. Kimi uses its model definition when starting an owned
    // sandbox session; dropping it makes even a freshly probed list unusable.
    for (_, row) in &mut rows {
        if let Some(probed) = probed.iter().find(|probed| probed["id"] == row["id"]) {
            if let Some(context) = probed.get("contextLimit") {
                row["contextLimit"] = context.clone();
            }
            if harness_id == "kimi-acp" {
                if let Some(model) = probed.get("kimiModel") {
                    row["kimiModel"] = model.clone();
                }
            }
        }
    }
    // A model is filed with the older ones once a newer major generation is
    // listed, or a newer generation of its own tier; one that names no tier,
    // once any newer generation is. A minor generation need not be whole:
    // GPT-6.1 arrived as Sol and Terra, and GPT-6 Astra and Luna stayed the
    // current ones of their tiers.
    let superseded: Vec<bool> = rows
        .iter()
        .map(|(_, row)| {
            model_lineage(harness_id, row).is_some_and(|(generation, tier)| {
                rows.iter()
                    .filter_map(|(_, other)| model_lineage(harness_id, other))
                    .any(|(newer, newer_tier)| {
                        newer > generation
                            && (newer.0 > generation.0 || tier.is_empty() || newer_tier == tier)
                    })
            })
        })
        .collect();
    for ((_, row), superseded) in rows.iter_mut().zip(superseded) {
        if superseded {
            row["group"] = json!(ModelGroup::More.as_str());
        }
    }
    // These native menus are oldest-first (Kimi also uses stable aliases for
    // older generations). Keep current models first and order the older page
    // newest-first, without changing the other harnesses' curated order.
    if matches!(harness_id, "zai-acp" | "kimi-acp") {
        rows.sort_by(|(_, left), (_, right)| {
            model_generation(harness_id, right)
                .cmp(&model_generation(harness_id, left))
                .then_with(|| left["name"].as_str().cmp(&right["name"].as_str()))
        });
        for (index, (_, row)) in rows.iter_mut().enumerate() {
            row["order"] = json!(index);
        }
    }
    rows.into_iter().map(|(_, row)| row).collect()
}

/// The models `harness_id` serves to granted accounts only, by the ids the
/// provider's own model list names them: Claude's Mythos releases.
pub fn granted_only_models(harness_id: &str) -> Vec<&'static str> {
    harness(harness_id)
        .map(|spec| spec.models)
        .unwrap_or(&[])
        .iter()
        .filter(|decl| decl.granted_only && decl.alias_of.is_some())
        .map(|decl| decl.id)
        .collect()
}

/// The model `id` is declared another name for on `harness_id`, if any:
/// Claude Code's `opus` for `opus[1m]`, `fable` and `claude-fable-5-2` for
/// `claude-fable-5-2[1m]` and `claude-fable-5-1` for `claude-fable-5-1[1m]`,
/// the ids it lists once 1M is a model's native window. A moving alias
/// (`default`) declares none.
pub fn alias_target(harness_id: &str, id: &str) -> Option<&'static str> {
    harness(harness_id)?
        .models
        .iter()
        .find(|model| model.id == id)?
        .alias_of
}

/// The probed row of the model a context lane asks for: Claude Code's `X[1m]`
/// is X at its 1M context, one model under the release name the bridge gives X.
fn lane_model<'a>(probed: &'a [Value], id: &str) -> Option<&'a Value> {
    let base = id.strip_suffix("[1m]")?;
    probed.iter().find(|row| row["id"] == base)
}

/// These harnesses publish versioned models but no current/older grouping.
/// Compare only known lineages within this inventory. Unknown IDs stay main,
/// and speed variants of one generation stay together in the bridge's order.
fn model_generation(harness_id: &str, row: &Value) -> Option<(u32, u32)> {
    model_lineage(harness_id, row).map(|(generation, _)| generation)
}

/// A model's generation and the tier it is the generation of: `(6, 1)` and
/// `sol` for `gpt-6.1-sol`, `(4, 7)` and `build-fast` for
/// `grok-4.7-build-fast`. A model that names no tier has an empty one, and so
/// does every Kimi model, whose generation is read from a label.
fn model_lineage<'a>(harness_id: &str, row: &'a Value) -> Option<((u32, u32), &'a str)> {
    if harness_id == "kimi-acp" {
        // `kimi-for-coding` and `kimi-for-coding-highspeed` currently name
        // different generations. Read the advertised K label, not the alias.
        return Some((
            parse_model_version(row["name"].as_str()?.strip_prefix('K')?)?,
            "",
        ));
    }
    let prefix = match harness_id {
        "codex-acp" => "gpt-",
        "grok-acp" => "grok-",
        "zai-acp" => "zai-coding-plan/glm-",
        _ => return None,
    };
    let versioned = row["id"].as_str()?.strip_prefix(prefix)?;
    let tier = versioned.split_once('-').map_or("", |(_, tier)| tier);
    Some((parse_model_version(versioned)?, tier))
}

fn parse_model_version(value: &str) -> Option<(u32, u32)> {
    let version = value.split(['-', ' ']).next()?;
    let (major, minor) = version.split_once('.').unwrap_or((version, "0"));
    Some((major.parse().ok()?, minor.parse().ok()?))
}

/// A declared model, wearing whatever the probe learned about it. What the
/// bridge itself reported always wins: the declared effort levels and fast
/// support exist for the models the probe cannot select, and would otherwise
/// go on being believed after a bridge starts offering one of them.
fn declared_row(decl: &ModelDecl, listed: Option<&Value>, equivalent: Option<&Value>) -> Value {
    let probed = listed.or(equivalent);
    let probed_str = |key: &str| {
        probed
            .and_then(|row| row.get(key))
            .and_then(Value::as_str)
            .map(str::to_string)
    };
    let name = decl
        .name
        .map(str::to_string)
        .or_else(|| probed_str("name"))
        .unwrap_or_else(|| decl.id.to_string());
    let description = decl
        .description
        .map(str::to_string)
        .or_else(|| probed_str("description"));
    let found = probed_capabilities(probed);
    let declares = decl.efforts.is_some() || decl.supports_fast.is_some();
    let (efforts, default_effort, supports_fast, source) = if found.3 == "probed" || !declares {
        found
    } else {
        (
            decl.efforts
                .unwrap_or(&[])
                .iter()
                .map(|value| effort(value, None, None))
                .collect(),
            Value::Null,
            json!(decl.supports_fast),
            "declared",
        )
    };
    json!({
        "id": decl.id,
        "name": name,
        "description": description,
        "group": decl.group.as_str(),
        "order": decl.order,
        "aliasOf": decl.alias_of,
        "efforts": efforts,
        "defaultEffort": default_effort,
        "supportsFast": supports_fast,
        "opensOnModel": decl.opens_on_model && listed.is_none(),
        "capabilitySource": source,
    })
}

/// A model the harness advertises that Flock says nothing about.
fn bridge_row(probed: &Value, order: u16) -> Value {
    let id = probed["id"].as_str().unwrap_or_default();
    let (efforts, default_effort, supports_fast, source) = probed_capabilities(Some(probed));
    json!({
        "id": id,
        "name": probed.get("name").and_then(Value::as_str).unwrap_or(id),
        "description": probed.get("description").cloned().unwrap_or(Value::Null),
        "group": ModelGroup::Main.as_str(),
        "order": order,
        "aliasOf": Value::Null,
        "efforts": efforts,
        "defaultEffort": default_effort,
        "supportsFast": supports_fast,
        "opensOnModel": false,
        "capabilitySource": source,
    })
}

/// What a probed row says a model offers. An empty effort list with a source
/// of `probed` means the model has no effort control; with `unknown` it means
/// nobody has asked yet. The two must never read the same.
fn probed_capabilities(probed: Option<&Value>) -> (Vec<Value>, Value, Value, &'static str) {
    let source = probed
        .and_then(|row| row.get("capabilitySource"))
        .and_then(Value::as_str)
        .unwrap_or("unknown");
    if source == "unknown" {
        return (Vec::new(), Value::Null, Value::Null, "unknown");
    }
    let efforts = probed
        .and_then(|row| row.get("efforts"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let default_effort = probed
        .and_then(|row| row.get("defaultEffort"))
        .cloned()
        .unwrap_or(Value::Null);
    let supports_fast = probed
        .and_then(|row| row.get("supportsFast"))
        .cloned()
        .unwrap_or(Value::Null);
    (efforts, default_effort, supports_fast, "probed")
}

/// One effort value as the renderer lists it. A declared value carries no
/// name of its own, so it wears its id with a capital.
pub fn effort(value: &str, name: Option<&str>, description: Option<&str>) -> Value {
    let mut chars = value.chars();
    let capitalized = match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
        None => String::new(),
    };
    json!({
        "value": value,
        "name": name.unwrap_or(&capitalized),
        "description": description,
    })
}

/// The `_meta` that opens a session on `model_id`, when that model is one the
/// harness runs only that way; `None` for a model the bridge selects itself.
pub fn session_model_meta(spec: &HarnessSpec, model_id: &str) -> Option<Value> {
    let meta = spec.session_model_meta?;
    spec.models
        .iter()
        .any(|decl| decl.opens_on_model && decl.id == model_id)
        .then(|| meta(model_id))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Every Grok session, the model probe's included, opens on a named
    /// profile that inherits no MCP server from the CLI's own or Claude
    /// Code's configuration; the model meta merges over it.
    #[test]
    fn grok_sessions_open_on_a_named_profile_that_inherits_no_mcp_server() {
        let base = session_base_meta("grok-acp").unwrap();
        let profile = &base["agentProfile"];
        let name = profile["name"].as_str().unwrap();
        assert!(!name.is_empty() && name == name.to_lowercase());
        assert_eq!(profile["mcpInheritance"], "none");
        assert_eq!(probe_session_meta("grok-acp"), Some(base.clone()));
        assert_eq!(session_base_meta("codex-acp"), None);
        assert_eq!(
            probe_session_meta("codex-acp"),
            Some(json!({"codex":{"ephemeral": true}}))
        );
        // The CLI's imports from Claude Code's, Codex's and Cursor's folders are off,
        // and all telemetry, error reporting, and auto-update switches are disabled.
        let grok = harness("grok-acp").unwrap();
        assert_eq!(grok.env.len(), 18 + GROK_TELEMETRY_OFF.len());
        for tool in ["CLAUDE", "CODEX", "CURSOR"] {
            for part in ["SKILLS", "AGENTS", "RULES", "HOOKS", "MCPS", "SESSIONS"] {
                let switch = format!("GROK_{tool}_{part}_ENABLED");
                assert!(
                    grok.env.iter().any(|(k, v)| *k == switch && *v == "0"),
                    "{switch}"
                );
            }
        }
        for entry in GROK_TELEMETRY_OFF {
            assert!(
                grok.env.contains(entry),
                "missing Grok privacy flag {entry:?}"
            );
        }
        let merged = merge_session_meta(Some(base.clone()), Some(&json!({ "model": "grok-4.7" })));
        assert_eq!(
            merged.as_ref().unwrap()["agentProfile"],
            base["agentProfile"]
        );
        assert_eq!(merged.unwrap()["model"], "grok-4.7");
        assert_eq!(merge_session_meta(None, None), None);
    }

    /// A Claude session keeps no memory of its own outside the operator's
    /// (LAWS/MEMORY.md), and opening it on a model must not drop the switch:
    /// both live under `claudeCode.options`.
    #[test]
    fn claude_sessions_open_without_claude_codes_own_memory() {
        let claude = harness(CLAUDE_HARNESS).unwrap();
        let model_meta = session_model_meta(claude, "claude-opus-4-7").unwrap();
        let merged =
            merge_session_meta(session_base_meta(CLAUDE_HARNESS), Some(&model_meta)).unwrap();
        let options = &merged["claudeCode"]["options"];
        assert_eq!(options["extraArgs"]["system-prompt-snapshot"], "off");
        assert_eq!(options["promptSuggestions"], false);
        assert_eq!(options["settings"]["autoMemoryEnabled"], false);
        assert_eq!(options["model"], "claude-opus-4-7");
        assert!(claude
            .env
            .contains(&("CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION", "false")));
        assert!(claude.env.contains(&("CLAUDE_CODE_DISABLE_CRON", "1")));
        for entry in CLAUDE_TELEMETRY_OFF {
            assert!(claude.env.contains(entry), "missing privacy flag {entry:?}");
        }
    }

    #[test]
    fn claude_restores_the_native_agent_and_explicit_resets_alongside_the_model() {
        for value in ["reviewer", "default"] {
            let snapshot = json!({"configOptions":[{"id":"agent","currentValue":value}]});
            let agent = claude_agent(CLAUDE_HARNESS, &snapshot);
            let meta =
                restore_agent(Some(claude_session_model_meta("claude-opus-5-6")), agent).unwrap();
            assert_eq!(meta["claudeCode"]["options"]["agent"], value);
            assert_eq!(meta["claudeCode"]["options"]["model"], "claude-opus-5-6");
            assert!(claude_agent("codex-acp", &snapshot).is_none());
        }
        assert!(restore_agent(None, None).is_none());
    }

    #[test]
    fn every_harness_disables_telemetry_and_nonessential_background_traffic() {
        for (id, expected) in [
            ("claude-acp", CLAUDE_TELEMETRY_OFF),
            ("codex-acp", CODEX_TELEMETRY_OFF),
            ("grok-acp", GROK_TELEMETRY_OFF),
            ("kimi-acp", KIMI_TELEMETRY_OFF),
            ("zai-acp", ZAI_TELEMETRY_OFF),
            ("copilot-acp", COPILOT_TELEMETRY_OFF),
            ("antigravity-acp", ANTIGRAVITY_TELEMETRY_OFF),
            ("amp-acp", AMP_TELEMETRY_OFF),
        ] {
            let spec = harness(id).unwrap();
            assert!(
                spec.env.contains(&("DO_NOT_TRACK", "1")),
                "{id} must set DO_NOT_TRACK=1"
            );
            assert!(
                spec.env.contains(&("OTEL_SDK_DISABLED", "true")),
                "{id} must set OTEL_SDK_DISABLED=true"
            );
            for entry in expected {
                assert!(
                    spec.env.contains(entry),
                    "{id} missing privacy flag {entry:?}"
                );
            }
        }
        let agy = harness("antigravity-acp").unwrap();
        assert!(agy.args.contains(&"--disable-telemetry"));
        assert!(agy.env.contains(&("ANTIGRAVITY_DISABLE_TELEMETRY", "true")));
        let codex = harness("codex-acp").unwrap();
        assert!(codex
            .env
            .contains(&("CODEX_ACP_PROMPT_SUGGESTIONS", "false")));
        assert!(CODEX_APP_SERVER_PRIVACY_ARGS.contains(&"analytics.enabled=false"));
        assert!(CODEX_APP_SERVER_PRIVACY_ARGS.contains(&"features.remote_plugin=false"));
    }

    #[test]
    fn all_provider_telemetry_off_merges_without_conflicts_and_overrides_opt_in() {
        let mut seen: std::collections::BTreeMap<String, &str> = std::collections::BTreeMap::new();
        for table in ALL_PROVIDER_TELEMETRY_OFF {
            for &(key, value) in *table {
                let normalized = key.to_ascii_lowercase();
                if let Some(prev) = seen.insert(normalized, value) {
                    assert_eq!(
                        prev, value,
                        "conflicting telemetry opt-out value for {key}: {prev} vs {value}"
                    );
                }
            }
        }
        let mut env = vec![
            ("DISABLE_TELEMETRY".to_string(), "0".to_string()),
            (
                "ANTIGRAVITY_DISABLE_TELEMETRY".to_string(),
                "false".to_string(),
            ),
            ("GROK_TELEMETRY_ENABLED".to_string(), "1".to_string()),
            ("OTEL_SDK_DISABLED".to_string(), "false".to_string()),
            ("DO_NOT_TRACK".to_string(), "0".to_string()),
        ];
        #[cfg(windows)]
        env.push((
            "antigravity_disable_telemetry".to_string(),
            "false".to_string(),
        ));
        apply_all_provider_privacy_env(&mut env);
        for table in ALL_PROVIDER_TELEMETRY_OFF {
            for &(key, value) in *table {
                let matches: Vec<&str> = env
                    .iter()
                    .filter(|(k, _)| crate::services::env_key::matches(k, key))
                    .map(|(_, v)| v.as_str())
                    .collect();
                assert_eq!(matches, vec![value], "unexpected env entries for {key}");
            }
        }
    }

    #[test]
    fn kimi_uses_native_acp_modes_and_live_model_capabilities() {
        let spec = harness("kimi-acp").unwrap();
        assert_eq!(spec.command, "kimi");
        assert_eq!(spec.args, ["acp"]);
        assert!(spec.env.contains(&("KIMI_DISABLE_CRON", "1")));
        for (mode, expected) in [
            ("auto", "auto"),
            ("approve", "default"),
            ("smartApprove", "yolo"),
            ("chat", "plan"),
        ] {
            assert_eq!(bridge_mode(spec, mode), Some(expected));
        }
        let models = merge_inventory(
            "kimi-acp",
            vec![probed(
                "kimi-code/kimi-for-coding",
                "Kimi for Coding",
                &["off", "on"],
                false,
            )],
        );
        assert_eq!(models.len(), 1);
        assert_eq!(models[0]["id"], "kimi-code/kimi-for-coding");
        assert_eq!(models[0]["efforts"][1]["value"], "on");
        assert_eq!(models[0]["supportsFast"], false);
    }

    /// A row as `probe_models` writes it: the bridge's own name, plus what
    /// selecting the model showed.
    fn probed(id: &str, name: &str, efforts: &[&str], fast: bool) -> Value {
        json!({
            "id": id,
            "name": name,
            "description": Value::Null,
            "efforts": efforts.iter().map(|value| effort(value, None, None)).collect::<Vec<_>>(),
            "defaultEffort": Value::Null,
            "supportsFast": fast,
            "capabilitySource": "probed",
        })
    }

    fn claude_bridge_rows() -> Vec<Value> {
        vec![
            probed("default", "Default", CLAUDE_EFFORTS, true),
            probed("opus[1m]", "Opus (1M context)", CLAUDE_EFFORTS, true),
            probed("claude-fable-5[1m]", "Fable 5 (1M)", CLAUDE_EFFORTS, false),
            probed("sonnet", "Sonnet", CLAUDE_EFFORTS, false),
            probed("haiku", "Haiku 4.5", &[], false),
        ]
    }

    #[test]
    fn claudes_menu_is_the_one_claude_code_shows() {
        let models = merge_inventory("claude-acp", claude_bridge_rows());
        let layout: Vec<(&str, &str, u64, Option<&str>, bool)> = models
            .iter()
            .map(|model| {
                (
                    model["id"].as_str().unwrap_or_default(),
                    model["group"].as_str().unwrap_or_default(),
                    model["order"].as_u64().unwrap_or_default(),
                    model["aliasOf"].as_str(),
                    model["opensOnModel"].as_bool().unwrap_or_default(),
                )
            })
            .collect();
        assert_eq!(
            layout,
            [
                ("claude-fable-5-2[1m]", "main", 10, None, true),
                ("opus[1m]", "main", 20, None, false),
                ("default", "main", 20, None, false),
                ("sonnet", "main", 30, None, false),
                ("haiku", "main", 40, None, false),
                ("claude-opus-5-5", "more", 43, None, true),
                ("claude-sonnet-5-5", "more", 44, None, true),
                ("claude-fable-5-1[1m]", "more", 45, None, true),
                ("claude-fable-5[1m]", "more", 50, None, false),
                ("claude-opus-5", "more", 52, None, true),
                ("claude-sonnet-5", "more", 54, None, true),
                ("claude-opus-4-8", "more", 60, None, true),
                ("claude-opus-4-7", "more", 70, None, true),
                ("claude-opus-4-6", "more", 80, None, true),
                ("claude-sonnet-4-6", "more", 90, None, true),
                ("claude-haiku-4-5-20251001", "more", 95, Some("haiku"), true),
            ]
        );
        // Moving aliases keep the bridge's current name, not a pinned release.
        assert_eq!(models[1]["name"], "Opus (1M context)");
        assert_eq!(models[2]["name"], "Default");
    }

    #[test]
    fn a_granted_only_lane_is_offered_where_the_accounts_own_list_names_it() {
        // An account the provider has not granted Mythos sees none of it,
        // whatever Flock declares.
        let plain = merge_inventory("claude-acp", claude_bridge_rows());
        assert!(plain
            .iter()
            .all(|row| !row["id"].as_str().unwrap().contains("mythos")));
        // The provider's ids, as the grant read adds them to the account's
        // probed list.
        assert_eq!(
            granted_only_models("claude-acp"),
            ["claude-mythos-5-2", "claude-mythos-5-1"]
        );
        assert!(granted_only_models("codex-acp").is_empty());
        let granted_row = |id: &str| {
            json!({ "id": id, "name": id, "description": Value::Null,
                "capabilitySource": "unknown", "granted": true })
        };
        let mut rows = claude_bridge_rows();
        rows.extend(
            granted_only_models("claude-acp")
                .into_iter()
                .map(granted_row),
        );
        let models = merge_inventory("claude-acp", rows);
        let row = |id: &str| models.iter().find(|row| row["id"] == id).unwrap();
        let lane = row("claude-mythos-5-2[1m]");
        assert_eq!(lane["name"], "Mythos 5.2");
        assert_eq!(lane["group"], "more");
        assert_eq!(lane["opensOnModel"], true);
        assert_eq!(
            lane["efforts"].as_array().unwrap().len(),
            CLAUDE_EFFORTS.len()
        );
        assert_eq!(row("claude-mythos-5-1[1m]")["group"], "more");
        // The provider's id is another name for the lane, never a second model.
        assert_eq!(row("claude-mythos-5-2")["aliasOf"], "claude-mythos-5-2[1m]");
        assert_eq!(row("claude-mythos-5-2")["opensOnModel"], false);
        // Both stand where Claude's own app lists them: last, the newer first.
        let ids: Vec<&str> = models
            .iter()
            .filter(|row| row["aliasOf"].is_null())
            .filter_map(|row| row["id"].as_str())
            .collect();
        assert_eq!(
            ids[ids.len() - 2..],
            ["claude-mythos-5-2[1m]", "claude-mythos-5-1[1m]"]
        );
        // One release granted is one lane.
        let mut rows = claude_bridge_rows();
        rows.push(granted_row("claude-mythos-5-1"));
        let models = merge_inventory("claude-acp", rows);
        assert!(models
            .iter()
            .any(|row| row["id"] == "claude-mythos-5-1[1m]"));
        assert!(models
            .iter()
            .all(|row| row["id"] != "claude-mythos-5-2[1m]"));
        // The lane opens like the other models the menu does not list.
        let claude = harness(CLAUDE_HARNESS).unwrap();
        assert_eq!(
            session_model_meta(claude, "claude-mythos-5-2[1m]").unwrap()["claudeCode"]["options"]
                ["model"],
            "claude-mythos-5-2[1m]"
        );
    }

    #[test]
    fn claude_codes_full_id_menu_folds_into_one_row_per_model() {
        // 11-10: Claude Code 2.1.322 lists `fable` (Fable 5.2 now) and
        // `opus` as the current models, `default` as Fable 5.1, and the
        // previous releases, Fable 5.1 among them, by full id.
        let listed = [
            ("default", "Default (recommended)"),
            ("opus", "Opus 5.5"),
            ("fable", "Fable 5.2"),
            ("sonnet", "Sonnet 5.5"),
            ("haiku", "Haiku 5.5"),
            ("claude-fable-5-1", "Fable 5.1"),
            ("claude-haiku-4-5-20251001", "Haiku 4.5"),
            ("claude-sonnet-5", "Sonnet 5"),
            ("claude-opus-5", "Opus 5"),
            ("claude-fable-5", "Fable 5"),
            ("claude-opus-4-8", "Opus 4.8"),
            ("claude-opus-4-7", "Opus 4.7"),
            ("claude-opus-4-6", "Opus 4.6"),
            ("claude-sonnet-4-6", "Sonnet 4.6"),
        ];
        let models = merge_inventory(
            "claude-acp",
            listed
                .iter()
                .map(|(id, name)| probed(id, name, CLAUDE_EFFORTS, false))
                .collect(),
        );
        let row = |id: &str| models.iter().find(|row| row["id"] == id).unwrap();
        // Every listed id is a declared row; none is filed as unknown.
        assert!(models
            .iter()
            .all(|row| row["order"].as_u64().unwrap() < 1000));
        // The ids Claude Code lists for a lane are other names for it.
        assert_eq!(row("fable")["aliasOf"], "claude-fable-5-2[1m]");
        assert_eq!(row("claude-fable-5-1")["aliasOf"], "claude-fable-5-1[1m]");
        assert_eq!(row("opus")["aliasOf"], "opus[1m]");
        assert_eq!(row("claude-fable-5")["aliasOf"], "claude-fable-5[1m]");
        // `default` is Fable 5.1 today and was Opus yesterday: no alias.
        assert_eq!(row("default")["aliasOf"], Value::Null);
        // The previous releases are on the second page.
        for id in [
            "claude-fable-5-1",
            "claude-haiku-4-5-20251001",
            "claude-sonnet-5",
            "claude-opus-5",
            "claude-fable-5",
        ] {
            assert_eq!(row(id)["group"], "more", "{id}");
        }
        assert_eq!(row("opus[1m]")["name"], "Opus 5.5");
        assert_eq!(row("claude-fable-5-2[1m]")["name"], "Fable 5.2");
        assert_eq!(row("claude-fable-5-1[1m]")["name"], "Fable 5.1");
        assert_eq!(
            alias_target("claude-acp", "fable"),
            Some("claude-fable-5-2[1m]")
        );
        assert_eq!(
            alias_target("claude-acp", "claude-fable-5-1"),
            Some("claude-fable-5-1[1m]")
        );
        assert_eq!(alias_target("claude-acp", "default"), None);
        assert_eq!(alias_target("codex-acp", "opus"), None);
    }

    #[test]
    fn the_fable_claude_code_lists_as_current_is_the_main_one() {
        // 11-10: Claude Code 2.1.322 lists Fable 5.2 as `fable` among the
        // current models and Fable 5.1 by its full id with the older.
        let listed = [
            ("default", "Default (recommended)"),
            ("opus", "Opus 5.5"),
            ("fable", "Fable 5.2"),
            ("sonnet", "Sonnet 5.5"),
            ("haiku", "Haiku 5.5"),
            ("claude-fable-5-1", "Fable 5.1"),
            ("claude-fable-5", "Fable 5"),
        ];
        let models = merge_inventory(
            "claude-acp",
            listed
                .iter()
                .map(|(id, name)| probed(id, name, CLAUDE_EFFORTS, false))
                .collect(),
        );
        let row = |id: &str| models.iter().find(|row| row["id"] == id).unwrap();
        assert_eq!(models[0]["id"], "claude-fable-5-2[1m]");
        assert_eq!(row("claude-fable-5-2[1m]")["name"], "Fable 5.2");
        assert_eq!(row("claude-fable-5-2[1m]")["group"], "main");
        assert_eq!(row("claude-fable-5-2[1m]")["supportsFast"], true);
        assert_eq!(row("fable")["aliasOf"], "claude-fable-5-2[1m]");
        assert_eq!(row("fable")["group"], "main");
        // The previous Fable stays offered, on the second page.
        assert_eq!(row("claude-fable-5-1[1m]")["name"], "Fable 5.1");
        assert_eq!(row("claude-fable-5-1[1m]")["group"], "more");
        assert_eq!(row("claude-fable-5-1")["aliasOf"], "claude-fable-5-1[1m]");
        assert_eq!(row("claude-fable-5-1")["group"], "more");
        assert!(models
            .iter()
            .all(|row| row["order"].as_u64().unwrap() < 1000));
        // The full id Claude Code 2.1.312 listed Fable 5.2 by still names it.
        assert_eq!(
            alias_target("claude-acp", "claude-fable-5-2"),
            Some("claude-fable-5-2[1m]")
        );
    }

    #[test]
    fn moving_claude_aliases_keep_the_current_bridge_release_name() {
        let models = merge_inventory(
            "claude-acp",
            vec![
                probed("opus[1m]", "Opus 5.5", CLAUDE_EFFORTS, true),
                probed("claude-fable-5-1[1m]", "Fable 5.1", CLAUDE_EFFORTS, false),
            ],
        );
        let opus = models.iter().find(|row| row["id"] == "opus[1m]").unwrap();
        assert_eq!(opus["name"], "Opus 5.5");
        let fable = models
            .iter()
            .find(|row| row["id"] == "claude-fable-5-1[1m]")
            .unwrap();
        assert_eq!(fable["opensOnModel"], false);
    }

    #[test]
    fn claude_pins_follow_the_accounts_version_and_capabilities() {
        let mut opus = probed("opus", "Opus 5.6", &["medium", "max"], false);
        opus["defaultEffort"] = json!("medium");
        let models = merge_inventory(
            "claude-acp",
            vec![
                opus,
                probed("sonnet", "Sonnet 5.5", CLAUDE_EFFORTS, false),
                probed("haiku", "Haiku 5.5", CLAUDE_EFFORTS, false),
            ],
        );
        let row = |id: &str| models.iter().find(|row| row["id"] == id).unwrap();
        assert!(!models.iter().any(|row| row["id"] == "claude-sonnet-5-6"));
        for id in ["opus", "opus[1m]", "claude-opus-5-6"] {
            assert_eq!(row(id)["supportsFast"], false);
            assert_eq!(row(id)["defaultEffort"], "medium");
            assert_eq!(row(id)["efforts"], row("opus")["efforts"]);
        }
        assert_eq!(row("opus")["aliasOf"], "claude-opus-5-6");
        assert_eq!(row("opus[1m]")["aliasOf"], "claude-opus-5-6");
        assert_eq!(row("haiku")["aliasOf"], "claude-haiku-5-5");
        assert_eq!(row("claude-opus-5-6")["opensOnModel"], true);
        assert_eq!(row("claude-opus-5-5")["group"], "more");
        assert_eq!(row("claude-sonnet-5-5")["aliasOf"], "sonnet");
    }

    #[test]
    fn opus_keeps_its_1m_lane_when_the_bridge_lists_it_as_plain_opus() {
        // 10-31: Claude Code 2.1.312 gives Opus 5.5 a native 1M window and
        // lists `opus` without `opus[1m]`, and a benchmark row measured on
        // Opus at 1M read as a model the account no longer offered.
        let models = merge_inventory(
            "claude-acp",
            vec![
                probed("default", "Default (recommended)", CLAUDE_EFFORTS, true),
                probed("opus", "Opus 5.5", CLAUDE_EFFORTS, true),
                probed("sonnet", "Sonnet 5.5", CLAUDE_EFFORTS, true),
            ],
        );
        let row = |id: &str| models.iter().find(|row| row["id"] == id).unwrap();
        let lane = row("opus[1m]");
        assert_eq!(lane["name"], "Opus 5.5");
        assert_eq!(lane["group"], "main");
        assert_eq!(lane["opensOnModel"], true);
        assert_eq!(lane["supportsFast"], true);
        assert_eq!(
            lane["efforts"]
                .as_array()
                .unwrap()
                .iter()
                .filter_map(|value| value["value"].as_str())
                .collect::<Vec<_>>(),
            CLAUDE_EFFORTS
        );
        // The listed id is the same Opus, which the picker folds into it.
        assert_eq!(row("opus")["aliasOf"], "opus[1m]");
        assert_eq!(row("opus")["opensOnModel"], false);
        // A lane whose model the bridge does not list keeps its own name.
        let fable = row("claude-fable-5-1[1m]");
        assert_eq!(fable["name"], "Fable 5.1");
    }

    #[test]
    fn a_model_the_probe_cannot_select_carries_what_flock_declares() {
        let models = merge_inventory("claude-acp", claude_bridge_rows());
        let row = |id: &str| {
            models
                .iter()
                .find(|model| model["id"] == id)
                .cloned()
                .expect("row")
        };

        let opus_4_6 = row("claude-opus-4-6");
        assert_eq!(opus_4_6["capabilitySource"], "declared");
        let efforts: Vec<&str> = opus_4_6["efforts"]
            .as_array()
            .expect("efforts")
            .iter()
            .filter_map(|value| value["value"].as_str())
            .collect();
        // 4.6-class models have no xhigh: asking for it lands on "default".
        assert_eq!(efforts, ["default", "low", "medium", "high", "max"]);
        assert_eq!(opus_4_6["efforts"][0]["name"], "Default");
        assert_eq!(opus_4_6["supportsFast"], false);
        assert_eq!(row("claude-opus-4-8")["supportsFast"], true);

        // A bridge row keeps what the probe saw, and "no effort control" is
        // not the same answer as "nobody has looked".
        let haiku = row("haiku");
        assert_eq!(haiku["capabilitySource"], "probed");
        assert_eq!(haiku["efforts"].as_array().expect("efforts").len(), 0);
        assert_eq!(row("opus[1m]")["capabilitySource"], "probed");
        assert_eq!(row("opus[1m]")["supportsFast"], true);
    }

    #[test]
    fn a_bridge_that_starts_offering_a_declared_model_is_believed_over_the_table() {
        // The declared levels are a stand-in for a model the probe cannot
        // select. The day claude-agent-acp lists one, it stops being one.
        let mut rows = claude_bridge_rows();
        rows.push(probed(
            "claude-opus-4-6",
            "Opus 4.6",
            &["default", "high", "xhigh"],
            true,
        ));
        let models = merge_inventory("claude-acp", rows);
        let opus_4_6 = models
            .iter()
            .find(|model| model["id"] == "claude-opus-4-6")
            .expect("row");
        assert_eq!(opus_4_6["capabilitySource"], "probed");
        assert_eq!(opus_4_6["supportsFast"], true);
        assert_eq!(opus_4_6["efforts"].as_array().expect("efforts").len(), 3);
        // Its place in the menu is still Flock's to decide.
        assert_eq!(opus_4_6["group"], "more");
        assert_eq!(opus_4_6["order"], 80);
        assert_eq!(opus_4_6["opensOnModel"], false);
    }

    #[test]
    fn a_harness_that_declares_nothing_lists_its_bridge_in_its_own_order() {
        let models = merge_inventory(
            "codex-acp",
            vec![
                probed("gpt-6-astra", "GPT-6-Astra", &["low", "ultra"], true),
                probed(
                    "gpt-5.3-codex-spark",
                    "GPT-5.3-Codex-Spark",
                    &["low"],
                    false,
                ),
            ],
        );
        let placed: Vec<(&str, &str, u64)> = models
            .iter()
            .map(|model| {
                (
                    model["id"].as_str().unwrap_or_default(),
                    model["group"].as_str().unwrap_or_default(),
                    model["order"].as_u64().unwrap_or_default(),
                )
            })
            .collect();
        assert_eq!(
            placed,
            [
                ("gpt-6-astra", "main", 1000),
                ("gpt-5.3-codex-spark", "more", 1001),
            ]
        );
        assert_eq!(models[1]["supportsFast"], false);
        assert!(merge_inventory("codex-acp", Vec::new()).is_empty());
    }

    #[test]
    fn codex_and_grok_group_previous_generations_without_hiding_models() {
        for (harness_id, ids, groups) in [
            (
                "codex-acp",
                vec![
                    "gpt-6-astra",
                    "gpt-6-sol",
                    "gpt-6-luna",
                    "gpt-5.6-sol",
                    "gpt-5.5",
                    "custom-model",
                ],
                vec!["main", "main", "main", "more", "more", "main"],
            ),
            (
                "grok-acp",
                vec!["grok-4.7", "grok-4.7-build-fast", "grok-4.6", "grok-4.5"],
                vec!["main", "main", "more", "more"],
            ),
            (
                "grok-acp",
                vec!["grok-4.9", "grok-4.10", "grok-next"],
                vec!["more", "main", "main"],
            ),
            (
                "codex-acp",
                vec!["gpt-5.6-sol", "gpt-5.6-luna"],
                vec!["main", "main"],
            ),
            // 11-10: GPT-6.1 arrived as Sol and Terra only, so GPT-6 Astra
            // and Luna are still the current models of their tiers.
            (
                "codex-acp",
                vec![
                    "gpt-6.1-sol",
                    "gpt-6-astra",
                    "gpt-6.1-terra",
                    "gpt-6-sol",
                    "gpt-6-luna",
                    "gpt-5.6-sol",
                    "gpt-5.6-terra",
                    "gpt-5.6-luna",
                ],
                vec![
                    "main", "main", "main", "more", "main", "more", "more", "more",
                ],
            ),
            // 12-11: GPT-6.3 Astra supersedes GPT-6.2 Astra while GPT-6.2 Sol,
            // GPT-6.1 Terra and GPT-6 Luna remain current for their tiers.
            (
                "codex-acp",
                vec![
                    "gpt-6.3-astra",
                    "gpt-6.2-sol",
                    "gpt-6.2-astra",
                    "gpt-6.1-terra",
                    "gpt-6-luna",
                ],
                vec!["main", "main", "more", "main", "main"],
            ),
        ] {
            let models = merge_inventory(
                harness_id,
                ids.iter()
                    .map(|id| probed(id, id, &["low", "high"], false))
                    .collect(),
            );
            assert_eq!(models.len(), ids.len());
            for ((row, id), group) in models.iter().zip(ids).zip(groups) {
                assert_eq!(row["id"], id);
                assert_eq!(row["group"], group, "{id}");
                assert_eq!(row["efforts"].as_array().unwrap().len(), 2);
            }
        }
    }

    #[test]
    fn a_model_the_bridge_adds_is_listed_rather_than_hidden() {
        let mut rows = claude_bridge_rows();
        rows.push(probed("claude-opus-5-1", "Opus 5.1", &["high"], false));
        let models = merge_inventory("claude-acp", rows);
        let newcomer = models.last().expect("the new model");
        assert_eq!(newcomer["id"], "claude-opus-5-1");
        assert_eq!(newcomer["group"], "main");
        assert_eq!(newcomer["order"], 1005);
        assert_eq!(models.len(), 17);
    }

    #[test]
    fn zai_and_kimi_show_newest_models_before_the_older_page() {
        for (provider, rows, expected) in [
            (
                "zai-acp",
                vec![
                    ("zai-coding-plan/glm-4.7", "GLM-4.7"),
                    ("zai-coding-plan/glm-5.2", "GLM-5.2"),
                    ("zai-coding-plan/glm-5.3-flash", "GLM-5.3-Flash"),
                    ("zai-coding-plan/glm-5.3", "GLM-5.3"),
                ],
                vec![
                    ("GLM-5.3", "main"),
                    ("GLM-5.3-Flash", "main"),
                    ("GLM-5.2", "more"),
                    ("GLM-4.7", "more"),
                ],
            ),
            (
                "kimi-acp",
                vec![
                    ("kimi-code/kimi-for-coding", "K2.8 Preview"),
                    ("kimi-code/kimi-for-coding-highspeed", "K2.7 Code Highspeed"),
                    ("kimi-code/k3-256k", "K3-256k"),
                    ("kimi-code/k3", "K3"),
                    ("kimi-code/k3.1-pro-highspeed", "K3.1 Pro Highspeed"),
                    ("kimi-code/k3.1-pro", "K3.1 Pro"),
                ],
                vec![
                    ("K3.1 Pro", "main"),
                    ("K3.1 Pro Highspeed", "main"),
                    ("K3", "more"),
                    ("K3-256k", "more"),
                    ("K2.8 Preview", "more"),
                    ("K2.7 Code Highspeed", "more"),
                ],
            ),
        ] {
            let models = merge_inventory(
                provider,
                rows.into_iter()
                    .map(|(id, name)| probed(id, name, &["high", "max"], false))
                    .collect(),
            );
            for (index, (model, (name, group))) in models.iter().zip(expected).enumerate() {
                assert_eq!(model["name"], name);
                assert_eq!(model["group"], group);
                assert_eq!(model["order"], index);
                assert_eq!(model["efforts"].as_array().unwrap().len(), 2);
            }
        }
    }

    #[test]
    fn a_declaration_places_a_bridge_row_rather_than_inventing_one() {
        // Only opus[1m] came back: a bridge that stops listing a model has
        // stopped serving it, and Flock does not list it on its behalf.
        // The models it opens a session on are its own to offer.
        let models = merge_inventory(
            "claude-acp",
            vec![probed(
                "opus[1m]",
                "Opus (1M context)",
                CLAUDE_EFFORTS,
                true,
            )],
        );
        let ids: Vec<&str> = models
            .iter()
            .filter_map(|model| model["id"].as_str())
            .collect();
        assert_eq!(
            ids,
            [
                "claude-fable-5-2[1m]",
                "opus[1m]",
                "claude-opus-5-5",
                "claude-sonnet-5-5",
                "claude-fable-5-1[1m]",
                "claude-fable-5[1m]",
                "claude-opus-5",
                "claude-sonnet-5",
                "claude-opus-4-8",
                "claude-opus-4-7",
                "claude-opus-4-6",
                "claude-sonnet-4-6",
                "claude-haiku-4-5-20251001",
            ]
        );
    }

    #[test]
    fn a_list_cached_before_capabilities_existed_reads_as_unknown() {
        let models = merge_inventory(
            "grok-acp",
            vec![json!({ "id": "grok-4.6", "name": "Grok 4.6" })],
        );
        assert_eq!(models[0]["capabilitySource"], "unknown");
        assert_eq!(models[0]["efforts"].as_array().expect("efforts").len(), 0);
        assert_eq!(models[0]["supportsFast"], Value::Null);
    }

    #[test]
    fn only_an_unlisted_model_opens_a_session_on_it() {
        let claude = harness("claude-acp").expect("claude harness");
        assert_eq!(
            session_model_meta(claude, "claude-opus-4-7"),
            Some(json!({ "claudeCode": { "options": { "model": "claude-opus-4-7" } } }))
        );
        // Every Fable: the bridge lists the one its operator's Claude Code
        // runs and refuses the others, and which is which differs by
        // machine. And Opus's 1M lane, which a bridge that lists Opus as
        // `opus` no longer lists.
        for id in [
            "claude-fable-5-2[1m]",
            "claude-fable-5-1[1m]",
            "opus[1m]",
            "claude-fable-5[1m]",
            "claude-opus-5",
            "claude-sonnet-5",
            "claude-opus-4-8",
            "claude-opus-4-7",
            "claude-opus-4-6",
            "claude-sonnet-4-6",
            "claude-haiku-4-5-20251001",
        ] {
            assert!(session_model_meta(claude, id).is_some(), "{id} opens on it");
        }
        // The aliases a bridge lists are selected, not opened on.
        for id in ["default", "opus", "sonnet", "haiku"] {
            assert_eq!(
                session_model_meta(claude, id),
                None,
                "{id} is bridge-listed"
            );
        }
        let codex = harness("codex-acp").expect("codex harness");
        assert_eq!(session_model_meta(codex, "claude-opus-4-7"), None);
    }
}
