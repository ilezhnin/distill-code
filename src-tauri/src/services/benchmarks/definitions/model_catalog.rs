//! Effective-dated model facts: vendor list prices, context size and display
//! overrides. Measurements never store these; a report resolves the entry that
//! applied when the measurement was taken, so a later price change adds an
//! entry instead of rewriting history.
use crate::services::benchmarks::types::{CatalogEntry, Configuration, TokenUsage};

/// The model a row stands for: a declared alias resolves to its target, an
/// undeclared moving alias to nothing.
pub(crate) fn concrete_model(provider: &str, model: &str) -> Option<String> {
    let declared = crate::services::agent_host::harness::harness(provider)
        .and_then(|h| h.models.iter().find(|m| m.id.eq_ignore_ascii_case(model)));
    match declared.and_then(|m| m.alias_of) {
        Some(target) => Some(target.to_lowercase()),
        None if matches!(model.to_lowercase().as_str(), "default" | "current") => None,
        None => Some(model.to_lowercase()),
    }
}

/// The model a model id names whatever context window it asks for, aliases
/// resolved as [`concrete_model`] resolves them: Claude Code's `[1m]` suffix
/// (`opus[1m]`, `claude-fable-5-1[1m]`) asks the same model for a longer
/// context, so `opus`, `opus[1m]` and `default` are one Opus. A judge never
/// sits on its own model's output by this identity, an author is matched by
/// it, and a panel seats each such model once.
pub(crate) fn model_identity(provider: &str, model: &str) -> Option<String> {
    let concrete = concrete_model(provider, model)?;
    if crate::services::agent_host::execution::NativeProvider::for_harness(provider)
        != Some(crate::services::agent_host::execution::NativeProvider::Claude)
    {
        return Some(concrete);
    }
    Some(
        match concrete
            .strip_suffix(']')
            .and_then(|rest| rest.rsplit_once('['))
        {
            Some((base, _)) if !base.is_empty() => base.to_owned(),
            _ => concrete,
        },
    )
}
pub const ANTHROPIC_PRICING: &str = "https://platform.claude.com/docs/en/about-claude/pricing";
pub const ANTHROPIC_MODELS: &str = "https://platform.claude.com/docs/en/models/overview";
pub const OPENAI_PRICING: &str = "https://developers.openai.com/api/docs/pricing";
pub const XAI_MODELS: &str = "https://docs.x.ai/docs/models";
pub const MOONSHOT_PRICING: &str = "https://platform.kimi.ai/docs/pricing/chat";
pub const MOONSHOT_MODELS: &str = "https://platform.kimi.ai/docs/guide/models";
pub const ZAI_PRICING: &str = "https://docs.z.ai/guides/overview/pricing";
pub const ZAI_GLM_5_3_FLASH: &str = "https://docs.z.ai/guides/llm/glm-5.3-flash";
pub const GOOGLE_PRICING: &str = "https://ai.google.dev/gemini-api/docs/pricing";
pub const GOOGLE_MODELS: &str = "https://ai.google.dev/gemini-api/docs/models";

/// 2026-10-02T12:00:00Z: the day the seed sources were read, at noon so every
/// time zone shows the same date.
const SEED_CHECKED_AT: i64 = 1_790_942_400_000;
/// 2026-10-22 00:00 UTC: the Sonnet context sizes checked against the models
/// overview after the 2026-10-02 seed left Sonnet 5's unknown.
const ANTHROPIC_CONTEXT_CHECKED_AT: i64 = 1_792_627_200_000;
/// 2026-10-03T12:00:00Z: the day the OpenAI, xAI and Moonshot sources were read.
const VENDOR_SEEDS_CHECKED_AT: i64 = 1_791_028_800_000;
/// 2026-10-05T12:00:00Z: the day the estimates for unpriced models were set.
const ESTIMATES_CHECKED_AT: i64 = 1_791_201_600_000;
/// 2026-10-23T00:00:00Z: K3.1 Pro and Highspeed were available in Kimi Code
/// and their public API prices were checked on this date.
const KIMI_K3_1_CHECKED_AT: i64 = 1_792_713_600_000;
/// 2026-11-01T12:00:00Z: the day the vendor API windows were read beside
/// the windows the CLIs serve.
const CONTEXT_WINDOWS_CHECKED_AT: i64 = 1_793_534_400_000;
/// 2026-11-02T00:00:00Z: from when an owned Codex runs with
/// `model_context_window = 872000` (benchmark-native-policies.json), which
/// the CLI clamps to each model's ceiling. A measurement before it ran at the
/// 272,000 the CLI serves by default.
pub const CODEX_WINDOW_RAISED_AT: i64 = 1_793_577_600_000;
/// 2026-11-09T00:00:00Z: the day Fable 5.2 was released and its price and
/// window were read.
const FABLE_5_2_CHECKED_AT: i64 = 1_794_182_400_000;
/// 2026-11-23T12:00:00Z: the day every vendor's price page and model list
/// were read again, beside the window each CLI reported in the runs' records.
const RECHECKED_AT: i64 = 1_795_435_200_000;
/// 2026-12-11T00:00:00Z: the day GPT-6.3 Astra was released and its price and
/// window were read.
const OPENAI_6_3_CHECKED_AT: i64 = 1_796_947_200_000;
/// 2026-12-19T12:00:00Z: the day Google Antigravity's Gemini 4 / Helium prices
/// and 1,048,576 context window were added to the benchmark catalog.
const GOOGLE_CHECKED_AT: i64 = 1_797_681_600_000;
/// 2026-12-21T00:00:00Z, the release date of Claude Opus and Sonnet 5.6.
const CLAUDE_5_6_RELEASED_AT: i64 = 1_797_811_200_000;
/// 2026-12-22T00:00:00Z, when both models' prices and windows were checked.
const CLAUDE_5_6_CHECKED_AT: i64 = 1_797_897_600_000;
/// Unified context window for Gemini 4 and Gemini Helium models on both the
/// Gemini API and the Antigravity CLI (`usage_update.size = 1_048_576`).
const GOOGLE_CONTEXT: u64 = 1_048_576;
pub const ZAI_GLM_5_3: &str = "https://docs.z.ai/guides/llm/glm-5.3";
pub const ZAI_GLM_5_4: &str = "https://docs.z.ai/guides/llm/glm-5.4";
/// What every OpenAI model takes on the API, where a prompt over 272K input
/// tokens is billed at 2x input and 1.5x output for the whole request.
const OPENAI_API_CONTEXT: u64 = 1_050_000;
/// What Grok 4.5 to 4.7 take on the xAI API, billed at 2x from 200K prompt
/// tokens; the Grok CLI serves 256,000.
const XAI_API_CONTEXT: u64 = 500_000;

/// The model entry that applied to `configuration` at `at`, as
/// `lib/modelCatalog.ts` resolves it: an entry of its provider or of none,
/// whose needle is in the model's name or id, with the latest effective date
/// not after `at`. A price recorded afterwards is no evidence about a run.
pub fn resolve<'a>(
    entries: &'a [CatalogEntry],
    configuration: &Configuration,
    at: i64,
) -> Option<&'a CatalogEntry> {
    // A versioned Claude id can arrive without a display name. Moving aliases
    // must still use the name captured at measurement time.
    let id = &configuration.model_id;
    let name = if configuration.provider_id == "claude-acp" && id.starts_with("claude-") {
        crate::services::agent_host::harness::harness(&configuration.provider_id)
            .and_then(|h| h.models.iter().find(|m| m.id == id.as_str()))
            .and_then(|m| m.name)
    } else {
        None
    };
    let name = name.or(configuration.model_name.as_deref()).unwrap_or("");
    let haystack = format!("{name} {id}").to_lowercase();
    entries
        .iter()
        .filter(|entry| {
            entry.kind == "model"
                && entry
                    .provider_id
                    .as_deref()
                    .is_none_or(|provider| provider == configuration.provider_id)
                && haystack.contains(&entry.needle.to_lowercase())
                && entry.effective_from <= at
        })
        .max_by_key(|entry| (entry.effective_from, entry.created_at))
}

/// What `usage` costs at `entry`'s list prices, in USD: uncached input,
/// output, cache reads and cache writes, each at its price per million tokens.
/// Input counts the uncached prompt and output includes reasoning, as the
/// host records a turn's usage. Unknown without both counts, or when tokens
/// of a kind have no price.
pub fn list_cost(entry: &CatalogEntry, usage: &TokenUsage) -> Option<f64> {
    let part = |tokens: Option<u64>, price: Option<f64>| match tokens {
        None | Some(0) => Some(0.0),
        Some(count) => price.map(|per_million| count as f64 * per_million / 1_000_000.0),
    };
    usage.input?;
    usage.output?;
    Some(
        part(usage.input, entry.input_per_million)?
            + part(usage.output, entry.output_per_million)?
            + part(usage.cache_read, entry.cache_read_per_million)?
            + part(usage.cache_write, entry.cache_write_per_million)?,
    )
}

/// Whether the usage recorded for a turn on `configuration` covers only the
/// turn's last model request. OpenCode, the Z.ai runtime, reports its latest
/// request's usage as the turn's and nothing else, so a repository turn's
/// counters miss every request before the last (11-16: 1 output token
/// recorded for a 20-minute turn of 13 requests). A text turn is a single
/// request and is whole.
pub fn usage_is_last_request_only(configuration: &Configuration) -> bool {
    configuration.provider_id == "zai-acp"
        && configuration.execution_profile == "protected_repository"
}

/// An attempt's cost as every report reads it: its tokens at the list prices
/// that applied when it ran (`at`), so every provider is priced the same way;
/// what the provider reported only where no list price resolves. Providers
/// report on different bases (Grok's figure runs near a third of its list
/// price, Kimi reports none), so a reported figure is evidence for the
/// attempt's details, not a board. Unknown where the usage covers only the
/// turn's last request: pricing that would understate the turn.
pub fn attempt_cost(
    entries: &[CatalogEntry],
    configuration: &Configuration,
    usage: &TokenUsage,
    at: Option<i64>,
) -> Option<f64> {
    if usage_is_last_request_only(configuration) {
        return None;
    }
    at.and_then(|at| list_cost(resolve(entries, configuration, at)?, usage))
        .or(usage.cost)
}

/// The seed sets in the order they shipped, by id. A store adds each set once.
pub fn seed_sets() -> Vec<(&'static str, Vec<CatalogEntry>)> {
    vec![
        ("anthropic-2026-10-02", seeds()),
        ("openai-2026-10-03", openai_seeds()),
        ("xai-2026-10-03", xai_seeds()),
        ("moonshot-2026-10-03", moonshot_seeds()),
        ("estimates-2026-10-05", estimate_seeds()),
        ("anthropic-2026-10-22", anthropic_context_seeds()),
        ("contexts-2026-10-22", context_seeds_2026_10_22()),
        ("moonshot-2026-10-23", moonshot_seeds_2026_10_23()),
        ("contexts-2026-11-01", context_seeds_2026_11_01()),
        ("anthropic-2026-11-09", anthropic_seeds_2026_11_09()),
        ("recheck-2026-11-23", recheck_seeds_2026_11_23()),
        ("openai-2026-12-11", openai_seeds_2026_12_11()),
        ("google-2026-12-19", google_seeds_2026_12_19()),
        ("anthropic-2026-12-21", anthropic_seeds_2026_12_21()),
    ]
}

fn anthropic_seeds_2026_12_21() -> Vec<CatalogEntry> {
    [
        ("Opus", [4.0, 20.0, 0.20, 5.0]),
        ("Sonnet", [2.0, 10.0, 0.10, 2.5]),
    ]
    .into_iter()
    .map(|(family, [input, output, read, write])| CatalogEntry {
        id: format!("seed-anthropic-{}-5-6-2026-12-21", family.to_lowercase()),
        kind: "model".into(),
        provider_id: None,
        needle: format!("{} 5.6", family.to_lowercase()),
        display_name: Some(format!("Claude {family} 5.6")),
        vendor: Some("Anthropic".into()),
        input_per_million: Some(input),
        output_per_million: Some(output),
        cache_read_per_million: Some(read),
        cache_write_per_million: Some(write),
        context_tokens: Some(1_000_000),
        max_context_tokens: None,
        effective_from: CLAUDE_5_6_RELEASED_AT,
        checked_at: CLAUDE_5_6_CHECKED_AT,
        source: format!("{ANTHROPIC_PRICING} ; {ANTHROPIC_MODELS}"),
        created_at: CLAUDE_5_6_CHECKED_AT,
    })
    .collect()
}

/// Google Antigravity Gemini 4 and Gemini Helium models: published Gemini API
/// standard paid-tier rates (input, output including thinking tokens, and 95%
/// off implicit cache reads; no separate cache-write fee today) and the unified
/// 1,048,576-token context window served by both the API and `agy`. Hybrid
/// Antigravity Orchestrator models have no separate API list price and are
/// recorded as labelled estimates at their planner model's rate; the bare
/// `gemini-pro-orchestrator` row comes before `-neon` and `-argon` so each
/// suffixed orchestrator wins their shared needle by later `created_at`.
/// Effective from the vendor seeds' date so every Antigravity measurement
/// resolves price, context and list-price attempt cost.
fn google_seeds_2026_12_19() -> Vec<CatalogEntry> {
    let published = format!("{GOOGLE_PRICING} ; {GOOGLE_MODELS}");
    let argon_source = format!("{published} ; deprecated alias routed to Gemini 4 Carbon");
    let orchestrator = |label: &str, planner: &str| {
        format!(
            "estimate: Google publishes no separate API price for Antigravity's hybrid {label}, so it is priced as its planner model {planner} ({GOOGLE_PRICING}) until a published price appears"
        )
    };
    let rows = [
        (
            "gemini-4-carbon",
            "gemini-4-carbon",
            "Gemini 4 Carbon",
            [Some(4.0), Some(20.0), Some(0.20), None],
            published.clone(),
        ),
        (
            "gemini-4-neon",
            "gemini-4-neon",
            "Gemini 4 Neon",
            [Some(3.0), Some(15.0), Some(0.15), None],
            published.clone(),
        ),
        (
            "gemini-4-hydrogen",
            "gemini-4-hydrogen",
            "Gemini 4 Hydrogen",
            [Some(1.5), Some(7.5), Some(0.075), None],
            published.clone(),
        ),
        (
            "gemini-helium",
            "gemini-helium",
            "Gemini Helium",
            [Some(1.5), Some(7.5), Some(0.075), None],
            published.clone(),
        ),
        (
            "gemini-4-helium",
            "gemini-4-helium",
            "Gemini Helium",
            [Some(1.5), Some(7.5), Some(0.075), None],
            published,
        ),
        (
            "gemini-4-argon",
            "gemini-4-argon",
            "Gemini 4 Argon",
            [Some(4.0), Some(20.0), Some(0.20), None],
            argon_source,
        ),
        (
            "gemini-pro-orchestrator",
            "gemini-pro-orchestrator",
            "Orchestrator (Carbon)",
            [Some(4.0), Some(20.0), Some(0.20), None],
            orchestrator("Orchestrator (Carbon)", "Gemini 4 Carbon"),
        ),
        (
            "gemini-pro-orchestrator-neon",
            "gemini-pro-orchestrator-neon",
            "Orchestrator (Neon)",
            [Some(3.0), Some(15.0), Some(0.15), None],
            orchestrator("Orchestrator (Neon)", "Gemini 4 Neon"),
        ),
        (
            "gemini-pro-orchestrator-argon",
            "gemini-pro-orchestrator-argon",
            "Orchestrator (Argon)",
            [Some(4.0), Some(20.0), Some(0.20), None],
            orchestrator("Orchestrator (Argon)", "Gemini 4 Carbon / Argon"),
        ),
    ];
    rows.into_iter()
        .zip(0i64..)
        .map(
            |((slug, needle, name, prices, source), position)| CatalogEntry {
                id: format!("seed-google-{slug}-2026-12-19"),
                kind: "model".into(),
                provider_id: Some("antigravity-acp".into()),
                needle: needle.into(),
                display_name: Some(name.into()),
                vendor: Some("Google".into()),
                input_per_million: prices[0],
                output_per_million: prices[1],
                cache_read_per_million: prices[2],
                cache_write_per_million: prices[3],
                context_tokens: Some(GOOGLE_CONTEXT),
                max_context_tokens: None,
                effective_from: VENDOR_SEEDS_CHECKED_AT,
                checked_at: GOOGLE_CHECKED_AT,
                source,
                created_at: GOOGLE_CHECKED_AT + position,
            },
        )
        .collect()
}

/// GPT-6.3 Astra, released on 2026-12-11 and served since Codex CLI 0.177.0.
/// Priced identically to GPT-6.2 Astra ($8 input / $40 output / $0.40 cached
/// input / $10 cache write); the Codex CLI serves 272,000 by default and the
/// benchmark policy raises it to its ceiling of 872,000 against 1.05M on API.
fn openai_seeds_2026_12_11() -> Vec<CatalogEntry> {
    let openai_note = "prompts over 272K input tokens are billed at 2x input and 1.5x output for the whole request";
    vec![CatalogEntry {
        id: "seed-openai-gpt-6-3-astra-raised-2026-12-11".into(),
        kind: "model".into(),
        provider_id: Some("codex-acp".into()),
        needle: "gpt-6.3-astra".into(),
        display_name: Some("GPT-6.3 Astra".into()),
        vendor: Some("OpenAI".into()),
        input_per_million: Some(8.0),
        output_per_million: Some(40.0),
        cache_read_per_million: Some(0.4),
        cache_write_per_million: Some(10.0),
        context_tokens: Some(872_000),
        max_context_tokens: Some(OPENAI_API_CONTEXT),
        effective_from: OPENAI_6_3_CHECKED_AT,
        checked_at: OPENAI_6_3_CHECKED_AT,
        source: format!(
            "{OPENAI_PRICING} ; https://developers.openai.com/api/docs/models/gpt-6.3-astra ; {openai_note} ; the Codex CLI serves 272,000 by default, raised to its ceiling by the benchmark policy (model_context_window)"
        ),
        created_at: OPENAI_6_3_CHECKED_AT,
    }]
}

/// Every vendor's price page and model list read again on 2026-11-23, beside
/// the window each CLI reported in the runs' own records (the session's
/// `usage_update` size; for Codex, its model list). What that adds and
/// corrects:
///
/// - Anthropic: the models a run can name that had no row, so the board
///   showed them without a price or a window and priced them by the
///   provider's own figure (Fable 5, Opus 5, Opus 4.8, 4.7 and 4.6, Sonnet
///   4.6, Haiku 5.5, Mythos 5.1 and 5.2), and Sonnet 5.5's cache read, $0.10
///   where the seed carried Sonnet 5's $0.20. Claude Code runs Opus 4.6 and
///   Sonnet 4.6 at 200K against the API's 1M, the measured others at 1M.
///   Fable 5.1 and Opus 5.5 are restated after Fable 5 and Opus 5, whose
///   needles their names contain, so each keeps resolving to its own row.
/// - OpenAI: GPT-6.1 Sol at the window it runs at, and the three models the
///   Codex CLI lists since (GPT-6.1 Terra, GPT-6.2 Sol, GPT-6.2 Astra). A
///   benchmark run raises every one of them to the CLI's ceiling, 872,000,
///   from the 500,000 (GPT-6.2 Astra: 272,000) the CLI serves by default.
/// - Moonshot: the K3 window is 1,048,576, as the price page gives it for
///   the whole K3 series, not the rounded 1M; K3-256k is restated after K3
///   to keep winning their shared needle.
/// - Z.ai: GLM-5.3, and GLM-5.4 as a labelled estimate at GLM-5.3's price,
///   since the price page does not list it; GLM-5.3-Flash is restated after
///   GLM-5.3, whose needle its id contains.
///
/// Corrections of the seeds, not changes at the vendors, so each applies from
/// its seed's date to every measurement; a model released later can match no
/// earlier one. Mythos 5.2 applies from its release, like Fable 5.2, and the
/// OpenAI rows from the policy that raises the window.
///
/// A store seeded on 2026-10-22 holds that day's context corrections
/// effective from that day: they were dated back to the seeds' dates only
/// afterwards, and a store adds a set once. There a row dated at the seed
/// would lose to them from 10-22 on, so the rows that correct one of them
/// (Sonnet 5.5, K3 and K3-256k) are stated twice, from the seed's date and
/// from 10-22, and win in either store.
fn recheck_seeds_2026_11_23() -> Vec<CatalogEntry> {
    let anthropic = format!("{ANTHROPIC_PRICING} ; {ANTHROPIC_MODELS}");
    let claude_code_200k = format!(
        "{anthropic} ; Claude Code runs it at 200K (the window its sessions report), the API takes 1M"
    );
    let haiku_5_5 = format!(
        "{anthropic} ; prompts over 100,000 tokens are billed at $0.50 input and $2.50 output"
    );
    let openai_note = "prompts over 272K input tokens are billed at 2x input and 1.5x output for the whole request";
    let openai = |needle: &str, served: &str| {
        format!(
            "{OPENAI_PRICING} ; https://developers.openai.com/api/docs/models/{needle} ; {openai_note} ; the Codex CLI serves {served} by default, raised to its ceiling by the benchmark policy (model_context_window)"
        )
    };
    let glm_5_4 = format!(
        "estimate: Z.ai lists no price for GLM-5.4 ({ZAI_PRICING}), so it is priced as GLM-5.3, as GLM-5.1 and GLM-5.2 are, until a published price appears; 1M context per {ZAI_GLM_5_4}"
    );
    struct Row {
        id: &'static str,
        provider: Option<&'static str>,
        vendor: &'static str,
        needle: &'static str,
        name: &'static str,
        prices: [Option<f64>; 4],
        context: u64,
        max_context: Option<u64>,
        effective_from: i64,
        source: String,
    }
    let claude = |id, needle, name, prices: [f64; 4], context, max_context, source: &str| Row {
        id,
        provider: None,
        vendor: "Anthropic",
        needle,
        name,
        prices: prices.map(Some),
        context,
        max_context,
        effective_from: SEED_CHECKED_AT,
        source: source.into(),
    };
    let codex = |id, needle, name, prices: [f64; 4], served: &str| Row {
        id,
        provider: Some("codex-acp"),
        vendor: "OpenAI",
        needle,
        name,
        prices: prices.map(Some),
        context: 872_000,
        max_context: Some(OPENAI_API_CONTEXT),
        effective_from: CODEX_WINDOW_RAISED_AT,
        source: openai(needle, served),
    };
    let listed = |id, provider, vendor, needle, name, prices, context, source: String| Row {
        id,
        provider: Some(provider),
        vendor,
        needle,
        name,
        prices,
        context,
        max_context: None,
        effective_from: VENDOR_SEEDS_CHECKED_AT,
        source,
    };
    let opus_4 = [5.0, 25.0, 0.50, 6.25];
    let k3 = [Some(3.0), Some(15.0), Some(0.3), Some(3.0)];
    let glm_5_3 = [Some(1.4), Some(4.4), Some(0.26), None];
    let rows = vec![
        claude(
            "anthropic-fable-5",
            "fable 5",
            "Claude Fable 5",
            [10.0, 50.0, 1.0, 12.5],
            1_000_000,
            None,
            &anthropic,
        ),
        claude(
            "anthropic-fable-5-1",
            "fable 5.1",
            "Claude Fable 5.1",
            [10.0, 50.0, 0.25, 12.5],
            1_000_000,
            None,
            &anthropic,
        ),
        claude(
            "anthropic-opus-5",
            "opus 5",
            "Claude Opus 5",
            opus_4,
            1_000_000,
            None,
            &anthropic,
        ),
        claude(
            "anthropic-opus-5-5",
            "opus 5.5",
            "Claude Opus 5.5",
            [4.0, 20.0, 0.20, 5.0],
            1_000_000,
            None,
            &anthropic,
        ),
        claude(
            "anthropic-opus-4-8",
            "opus 4.8",
            "Claude Opus 4.8",
            opus_4,
            1_000_000,
            None,
            &anthropic,
        ),
        claude(
            "anthropic-opus-4-7",
            "opus 4.7",
            "Claude Opus 4.7",
            opus_4,
            1_000_000,
            None,
            &anthropic,
        ),
        claude(
            "anthropic-opus-4-6",
            "opus 4.6",
            "Claude Opus 4.6",
            opus_4,
            200_000,
            Some(1_000_000),
            &claude_code_200k,
        ),
        claude(
            "anthropic-sonnet-4-6",
            "sonnet 4.6",
            "Claude Sonnet 4.6",
            [3.0, 15.0, 0.30, 3.75],
            200_000,
            Some(1_000_000),
            &claude_code_200k,
        ),
        claude(
            "anthropic-sonnet-5-5",
            "sonnet 5.5",
            "Claude Sonnet 5.5",
            [2.0, 10.0, 0.10, 2.5],
            1_000_000,
            None,
            &anthropic,
        ),
        claude(
            "anthropic-haiku-5-5",
            "haiku 5.5",
            "Claude Haiku 5.5",
            [0.10, 0.50, 0.01, 0.125],
            1_000_000,
            None,
            &haiku_5_5,
        ),
        claude(
            "anthropic-mythos-5-1",
            "mythos 5.1",
            "Claude Mythos 5.1",
            [10.0, 50.0, 0.25, 12.5],
            1_000_000,
            None,
            &anthropic,
        ),
        Row {
            effective_from: FABLE_5_2_CHECKED_AT,
            ..claude(
                "anthropic-mythos-5-2",
                "mythos 5.2",
                "Claude Mythos 5.2",
                [8.0, 40.0, 0.20, 10.0],
                1_000_000,
                None,
                &anthropic,
            )
        },
        codex(
            "openai-gpt-6-1-sol-raised",
            "gpt-6.1-sol",
            "GPT-6.1 Sol",
            [2.0, 10.0, 0.1, 2.5],
            "500,000",
        ),
        codex(
            "openai-gpt-6-1-terra-raised",
            "gpt-6.1-terra",
            "GPT-6.1 Terra",
            [1.0, 5.0, 0.05, 1.25],
            "500,000",
        ),
        codex(
            "openai-gpt-6-2-sol-raised",
            "gpt-6.2-sol",
            "GPT-6.2 Sol",
            [2.0, 10.0, 0.1, 2.5],
            "500,000",
        ),
        codex(
            "openai-gpt-6-2-astra-raised",
            "gpt-6.2-astra",
            "GPT-6.2 Astra",
            [8.0, 40.0, 0.4, 10.0],
            "272,000",
        ),
        listed(
            "moonshot-k3",
            "kimi-acp",
            "Moonshot AI",
            "kimi-code/k3",
            "Kimi K3",
            k3,
            1_048_576,
            MOONSHOT_PRICING.into(),
        ),
        listed(
            "moonshot-k3-256k",
            "kimi-acp",
            "Moonshot AI",
            "kimi-code/k3-256k",
            "Kimi K3 (256K)",
            k3,
            262_144,
            MOONSHOT_PRICING.into(),
        ),
        listed(
            "zai-glm-5-3",
            "zai-acp",
            "Z.ai",
            "glm-5.3",
            "GLM-5.3",
            glm_5_3,
            1_000_000,
            format!("{ZAI_GLM_5_3} ; {ZAI_PRICING}"),
        ),
        listed(
            "zai-glm-5-3-flash",
            "zai-acp",
            "Z.ai",
            "glm-5.3-flash",
            "GLM-5.3-Flash",
            [Some(0.15), Some(0.50), Some(0.03), None],
            1_000_000,
            format!("{ZAI_GLM_5_3_FLASH} ; {ZAI_PRICING}"),
        ),
        listed(
            "zai-glm-5-4",
            "zai-acp",
            "Z.ai",
            "glm-5.4",
            "GLM-5.4",
            glm_5_3,
            1_000_000,
            glm_5_4,
        ),
        // Again from 10-22, for a store that holds that day's rows from then.
        Row {
            effective_from: ANTHROPIC_CONTEXT_CHECKED_AT,
            ..claude(
                "anthropic-sonnet-5-5-since-10-22",
                "sonnet 5.5",
                "Claude Sonnet 5.5",
                [2.0, 10.0, 0.10, 2.5],
                1_000_000,
                None,
                &anthropic,
            )
        },
        Row {
            effective_from: ANTHROPIC_CONTEXT_CHECKED_AT,
            ..listed(
                "moonshot-k3-since-10-22",
                "kimi-acp",
                "Moonshot AI",
                "kimi-code/k3",
                "Kimi K3",
                k3,
                1_048_576,
                MOONSHOT_PRICING.into(),
            )
        },
        Row {
            effective_from: ANTHROPIC_CONTEXT_CHECKED_AT,
            ..listed(
                "moonshot-k3-256k-since-10-22",
                "kimi-acp",
                "Moonshot AI",
                "kimi-code/k3-256k",
                "Kimi K3 (256K)",
                k3,
                262_144,
                MOONSHOT_PRICING.into(),
            )
        },
    ];
    rows.into_iter()
        .zip(0i64..)
        .map(|(row, position)| CatalogEntry {
            id: format!("seed-{}-2026-11-23", row.id),
            kind: "model".into(),
            provider_id: row.provider.map(Into::into),
            needle: row.needle.into(),
            display_name: Some(row.name.into()),
            vendor: Some(row.vendor.into()),
            input_per_million: row.prices[0],
            output_per_million: row.prices[1],
            cache_read_per_million: row.prices[2],
            cache_write_per_million: row.prices[3],
            context_tokens: Some(row.context),
            max_context_tokens: row.max_context,
            effective_from: row.effective_from,
            checked_at: RECHECKED_AT,
            source: row.source,
            created_at: RECHECKED_AT + position,
        })
        .collect()
}

/// Fable 5.2, released on 2026-11-09 below Fable 5.1's price: a new model,
/// so its row applies from its release and leaves Fable 5.1's untouched.
fn anthropic_seeds_2026_11_09() -> Vec<CatalogEntry> {
    vec![CatalogEntry {
        id: "seed-anthropic-fable-5-2-2026-11-09".into(),
        kind: "model".into(),
        provider_id: None,
        needle: "fable 5.2".into(),
        display_name: Some("Claude Fable 5.2".into()),
        vendor: Some("Anthropic".into()),
        input_per_million: Some(8.0),
        output_per_million: Some(40.0),
        cache_read_per_million: Some(0.20),
        cache_write_per_million: Some(10.0),
        context_tokens: Some(1_000_000),
        max_context_tokens: None,
        effective_from: FABLE_5_2_CHECKED_AT,
        checked_at: FABLE_5_2_CHECKED_AT,
        source: format!("{ANTHROPIC_PRICING} ; {ANTHROPIC_MODELS}"),
        created_at: FABLE_5_2_CHECKED_AT,
    }]
}

/// Both windows of every OpenAI and xAI row, checked on 2026-11-01: the one
/// the CLI serves and the vendor API's. The Codex CLI serves 272,000 by
/// default and lets a configuration raise it to each model's ceiling,
/// 872,000 (GPT-5.5: 272,000), against 1,050,000 on the API; the Grok CLI
/// serves 256,000 against 500,000. Corrections of the vendor seeds and the
/// Grok 4.7 Fast estimate, dated back so every measurement shows both, plus
/// the OpenAI rows at the raised window from the policy that raises it.
fn context_seeds_2026_11_01() -> Vec<CatalogEntry> {
    let openai_note = "prompts over 272K input tokens are billed at 2x input and 1.5x output for the whole request";
    // Slug, needle, name, prices, the window served by default and the raised one.
    let openai = [
        (
            "gpt-6-astra",
            "gpt-6-astra",
            "GPT-6 Astra",
            [Some(10.0), Some(50.0), Some(1.0), Some(12.5)],
            Some(272_000),
            Some(872_000),
        ),
        (
            "gpt-6-sol",
            "gpt-6-sol",
            "GPT-6 Sol",
            [Some(2.0), Some(10.0), Some(0.2), Some(2.5)],
            Some(272_000),
            Some(872_000),
        ),
        (
            "gpt-6-luna",
            "gpt-6-luna",
            "GPT-6 Luna",
            [Some(0.1), Some(0.5), Some(0.01), Some(0.125)],
            Some(272_000),
            Some(872_000),
        ),
        // Not served by the pinned Codex runtime; its window stays unknown.
        (
            "gpt-6-1-sol",
            "gpt-6.1-sol",
            "GPT-6.1 Sol",
            [Some(2.0), Some(10.0), Some(0.1), Some(2.5)],
            None,
            None,
        ),
        (
            "gpt-5-6-sol",
            "gpt-5.6-sol",
            "GPT-5.6 Sol",
            [Some(4.0), Some(20.0), Some(0.4), Some(5.0)],
            Some(272_000),
            Some(872_000),
        ),
        (
            "gpt-5-6-terra",
            "gpt-5.6-terra",
            "GPT-5.6 Terra",
            [Some(2.0), Some(12.0), Some(0.2), Some(2.5)],
            Some(272_000),
            Some(872_000),
        ),
        (
            "gpt-5-6-luna",
            "gpt-5.6-luna",
            "GPT-5.6 Luna",
            [Some(0.2), Some(1.2), Some(0.02), Some(0.25)],
            Some(272_000),
            Some(872_000),
        ),
        // Its ceiling is its default.
        (
            "gpt-5-5",
            "gpt-5.5",
            "GPT-5.5",
            [Some(5.0), Some(30.0), Some(0.5), None],
            Some(272_000),
            Some(272_000),
        ),
    ];
    // After Grok 4.7, whose needle it also matches, and priced as the
    // estimate it corrects, so the board keeps reading it as one.
    let xai = [
        ("grok-4-7", "grok-4.7", "Grok 4.7", [Some(2.0), Some(6.0), Some(0.5), None], XAI_MODELS),
        (
            "grok-4-7-build-fast",
            "grok-4.7-build-fast",
            "Grok 4.7 Fast",
            [Some(2.0), Some(6.0), Some(0.5), None],
            "estimate: xAI lists no separate price for Grok 4.7 Fast and describes it as Grok 4.7 served faster, so it is priced as Grok 4.7 (https://docs.x.ai/docs/models) until a published price appears",
        ),
        ("grok-4-6", "grok-4.6", "Grok 4.6", [Some(2.0), Some(6.0), Some(0.5), None], XAI_MODELS),
        ("grok-4-5", "grok-4.5", "Grok 4.5", [Some(2.0), Some(6.0), Some(0.3), None], XAI_MODELS),
    ];
    let mut rows = Vec::new();
    let mut row = |id: String,
                   provider: &str,
                   vendor: &str,
                   needle: &str,
                   name: &str,
                   prices: [Option<f64>; 4],
                   context: Option<u64>,
                   max_context: u64,
                   effective_from: i64,
                   source: String| {
        let position = rows.len() as i64;
        rows.push(CatalogEntry {
            id,
            kind: "model".into(),
            provider_id: Some(provider.into()),
            needle: needle.into(),
            display_name: Some(name.into()),
            vendor: Some(vendor.into()),
            input_per_million: prices[0],
            output_per_million: prices[1],
            cache_read_per_million: prices[2],
            cache_write_per_million: prices[3],
            context_tokens: context,
            max_context_tokens: Some(max_context),
            effective_from,
            checked_at: CONTEXT_WINDOWS_CHECKED_AT,
            source,
            created_at: CONTEXT_WINDOWS_CHECKED_AT + position,
        });
    };
    for (slug, needle, name, prices, served, raised) in openai {
        let page = format!("https://developers.openai.com/api/docs/models/{needle}");
        row(
            format!("seed-openai-{slug}-served-2026-11-01"),
            "codex-acp",
            "OpenAI",
            needle,
            name,
            prices,
            served,
            OPENAI_API_CONTEXT,
            VENDOR_SEEDS_CHECKED_AT,
            format!("{OPENAI_PRICING} ; {page} ; {openai_note}"),
        );
        if raised != served {
            row(
                format!("seed-openai-{slug}-raised-2026-11-01"),
                "codex-acp",
                "OpenAI",
                needle,
                name,
                prices,
                raised,
                OPENAI_API_CONTEXT,
                CODEX_WINDOW_RAISED_AT,
                format!("{OPENAI_PRICING} ; {page} ; {openai_note} ; window raised to the Codex CLI's ceiling by the benchmark policy (model_context_window)"),
            );
        }
    }
    for (slug, needle, name, prices, source) in xai {
        row(
            format!("seed-xai-{slug}-2026-11-01"),
            "grok-acp",
            "xAI",
            needle,
            name,
            prices,
            Some(256_000),
            XAI_API_CONTEXT,
            VENDOR_SEEDS_CHECKED_AT,
            format!("{source} ; prompts of 200K tokens or more are billed at 2x"),
        );
    }
    rows
}

/// Separate release rows: the older `kimi-code/k3` needle also matches
/// K3.1, but its name and prices must not describe the new generation.
/// Highspeed follows Pro to win their shared needle. Cache writes use the
/// provider's default 5-minute TTL, as with the existing K3 catalog row.
fn moonshot_seeds_2026_10_23() -> Vec<CatalogEntry> {
    [
        ("k3.1-pro", "Kimi K3.1 Pro", 2.0, 10.0),
        ("k3.1-pro-highspeed", "Kimi K3.1 Pro Highspeed", 4.0, 20.0),
    ]
    .into_iter()
    .zip(0i64..)
    .map(|((model, name, input, output), position)| CatalogEntry {
        id: format!("seed-moonshot-{model}-2026-10-23"),
        kind: "model".into(),
        provider_id: Some("kimi-acp".into()),
        needle: model.into(),
        display_name: Some(name.into()),
        vendor: Some("Moonshot AI".into()),
        input_per_million: Some(input),
        output_per_million: Some(output),
        cache_read_per_million: Some(0.20),
        cache_write_per_million: Some(input),
        context_tokens: Some(1_048_576),
        max_context_tokens: None,
        effective_from: KIMI_K3_1_CHECKED_AT,
        checked_at: KIMI_K3_1_CHECKED_AT,
        source: format!("{MOONSHOT_PRICING} ; https://platform.kimi.ai/docs/guide/kimi-k3-1-pro-quickstart ; cache writes: default 5m TTL"),
        created_at: KIMI_K3_1_CHECKED_AT + position,
    })
    .collect()
}

/// Rows checked on 2026-10-22 for models the board showed without a
/// context: Kimi K3 (1M per the models guide; the Kimi Code CLI's
/// `k3-256k` is the 256K window of the same model and price, listed after
/// the K3 row so it wins their shared needle) and Z.ai's GLM-5.3-Flash
/// (1M context per its model page, priced per the Z.ai pricing page: cache
/// writes are a limited-time free tier there, so left unknown). Corrections
/// of the vendor seeds, effective from their date, so every measurement
/// shows the context.
fn context_seeds_2026_10_22() -> Vec<CatalogEntry> {
    let row = |slug: &str,
               provider: &str,
               vendor: &str,
               needle: &str,
               name: &str,
               prices: [Option<f64>; 4],
               context: u64,
               source: &str,
               position: i64| {
        CatalogEntry {
            id: format!("seed-{slug}-2026-10-22"),
            kind: "model".into(),
            provider_id: Some(provider.into()),
            needle: needle.into(),
            display_name: Some(name.into()),
            vendor: Some(vendor.into()),
            input_per_million: prices[0],
            output_per_million: prices[1],
            cache_read_per_million: prices[2],
            cache_write_per_million: prices[3],
            context_tokens: Some(context),
            max_context_tokens: None,
            effective_from: VENDOR_SEEDS_CHECKED_AT,
            checked_at: ANTHROPIC_CONTEXT_CHECKED_AT,
            source: source.into(),
            created_at: ANTHROPIC_CONTEXT_CHECKED_AT + position,
        }
    };
    vec![
        row(
            "moonshot-k3",
            "kimi-acp",
            "Moonshot AI",
            "kimi-code/k3",
            "Kimi K3",
            [Some(3.0), Some(15.0), Some(0.3), Some(3.0)],
            1_000_000,
            MOONSHOT_MODELS,
            0,
        ),
        row(
            "moonshot-k3-256k",
            "kimi-acp",
            "Moonshot AI",
            "kimi-code/k3-256k",
            "Kimi K3 (256K)",
            [Some(3.0), Some(15.0), Some(0.3), Some(3.0)],
            262_144,
            MOONSHOT_MODELS,
            1,
        ),
        row(
            "zai-glm-5-3-flash",
            "zai-acp",
            "Z.ai",
            "glm-5.3-flash",
            "GLM-5.3-Flash",
            [Some(0.15), Some(0.50), Some(0.03), None],
            1_000_000,
            &format!("{ZAI_GLM_5_3_FLASH} ; {ZAI_PRICING}"),
            2,
        ),
    ]
}

/// The Sonnet rows checked again on 2026-10-22: the 2026-10-02 seed left
/// Sonnet 5's context unknown, and the models overview lists 1M for both
/// Sonnet 5 and Sonnet 5.5. Prices unchanged. A correction of the seed, not
/// a change at the vendor, so it applies from the seed's own date to every
/// measurement; created later, it wins the ties of that date. Sonnet 5.5
/// comes last, so it also wins the tie its name shares with "sonnet 5".
fn anthropic_context_seeds() -> Vec<CatalogEntry> {
    let rows = [
        ("sonnet-5", "sonnet 5", "Claude Sonnet 5"),
        ("sonnet-5-5", "sonnet 5.5", "Claude Sonnet 5.5"),
    ];
    rows.into_iter()
        .zip(0i64..)
        .map(|((slug, needle, name), position)| CatalogEntry {
            id: format!("seed-anthropic-{slug}-2026-10-22"),
            kind: "model".into(),
            provider_id: None,
            needle: needle.into(),
            display_name: Some(name.into()),
            vendor: Some("Anthropic".into()),
            input_per_million: Some(2.0),
            output_per_million: Some(10.0),
            cache_read_per_million: Some(0.20),
            cache_write_per_million: Some(2.5),
            context_tokens: Some(1_000_000),
            max_context_tokens: None,
            effective_from: SEED_CHECKED_AT,
            checked_at: ANTHROPIC_CONTEXT_CHECKED_AT,
            source: format!("{ANTHROPIC_PRICING} ; {ANTHROPIC_MODELS}"),
            created_at: ANTHROPIC_CONTEXT_CHECKED_AT + position,
        })
        .collect()
}

/// Models no vendor prices, priced as their nearest published sibling so a
/// board never treats an unpriced model as free or as worst. Each entry names
/// its basis in `source`; a published price added later wins by date.
/// Effective from the vendor seeds' date, so every measurement since is
/// priced; later creation wins the tie against the unpriced vendor rows.
fn estimate_seeds() -> Vec<CatalogEntry> {
    let estimate = |position: i64,
                    slug: &str,
                    provider_id: &str,
                    needle: &str,
                    name: &str,
                    vendor: &str,
                    prices: [Option<f64>; 4],
                    context: Option<u64>,
                    source: &str| CatalogEntry {
        id: format!("seed-estimate-{slug}"),
        kind: "model".into(),
        provider_id: Some(provider_id.into()),
        needle: needle.into(),
        display_name: Some(name.into()),
        vendor: Some(vendor.into()),
        input_per_million: prices[0],
        output_per_million: prices[1],
        cache_read_per_million: prices[2],
        cache_write_per_million: prices[3],
        context_tokens: context,
        max_context_tokens: None,
        effective_from: VENDOR_SEEDS_CHECKED_AT,
        checked_at: ESTIMATES_CHECKED_AT,
        source: source.into(),
        created_at: ESTIMATES_CHECKED_AT + position,
    };
    vec![
        estimate(
            0,
            "grok-4-7-build-fast",
            "grok-acp",
            "grok-4.7-build-fast",
            "Grok 4.7 Fast",
            "xAI",
            [Some(2.0), Some(6.0), Some(0.5), None],
            Some(256_000),
            "estimate: xAI lists no separate price for Grok 4.7 Fast and describes it as Grok 4.7 served faster, so it is priced as Grok 4.7 (https://docs.x.ai/docs/models) until a published price appears",
        ),
        estimate(
            1,
            "kimi-k2-8-preview",
            "kimi-acp",
            "k2.8",
            "Kimi K2.8 Preview",
            "Moonshot AI",
            [Some(0.95), Some(4.0), Some(0.19), None],
            Some(262_144),
            "estimate: Moonshot publishes no price for K2.8 Preview (kimi-for-coding), so it is priced as K2.7 Code, the previous model on the same id (https://platform.kimi.ai/docs/pricing/chat, kimi-k2.7-code), until a published price appears",
        ),
    ]
}

struct Seed {
    slug: &'static str,
    needle: &'static str,
    name: &'static str,
    input: f64,
    output: f64,
    cache_read: f64,
    cache_write: f64,
    context: Option<u64>,
}

/// Anthropic's published rates and context windows on the day they were read.
fn seeds() -> Vec<CatalogEntry> {
    let seeds = [
        Seed {
            slug: "fable-5-1",
            needle: "fable 5.1",
            name: "Claude Fable 5.1",
            input: 10.0,
            output: 50.0,
            cache_read: 0.25,
            cache_write: 12.5,
            context: Some(1_000_000),
        },
        Seed {
            slug: "opus-5-5",
            needle: "opus 5.5",
            name: "Claude Opus 5.5",
            input: 4.0,
            output: 20.0,
            cache_read: 0.20,
            cache_write: 5.0,
            context: Some(1_000_000),
        },
        Seed {
            slug: "sonnet-5-5",
            needle: "sonnet 5.5",
            name: "Claude Sonnet 5.5",
            input: 2.0,
            output: 10.0,
            cache_read: 0.20,
            cache_write: 2.5,
            context: Some(1_000_000),
        },
        Seed {
            slug: "sonnet-5",
            needle: "sonnet 5",
            name: "Claude Sonnet 5",
            input: 2.0,
            output: 10.0,
            cache_read: 0.20,
            cache_write: 2.5,
            context: None,
        },
        Seed {
            slug: "haiku-4-5",
            needle: "haiku 4.5",
            name: "Claude Haiku 4.5",
            input: 1.0,
            output: 5.0,
            cache_read: 0.10,
            cache_write: 1.25,
            context: Some(200_000),
        },
    ];
    seeds
        .into_iter()
        .map(|seed| CatalogEntry {
            id: format!("seed-anthropic-{}", seed.slug),
            kind: "model".into(),
            provider_id: None,
            needle: seed.needle.into(),
            display_name: Some(seed.name.into()),
            vendor: Some("Anthropic".into()),
            input_per_million: Some(seed.input),
            output_per_million: Some(seed.output),
            cache_read_per_million: Some(seed.cache_read),
            cache_write_per_million: Some(seed.cache_write),
            context_tokens: seed.context,
            max_context_tokens: None,
            effective_from: SEED_CHECKED_AT,
            checked_at: SEED_CHECKED_AT,
            source: format!("{ANTHROPIC_PRICING} ; {ANTHROPIC_MODELS}"),
            created_at: SEED_CHECKED_AT,
        })
        .collect()
}

/// A model one provider's bridge serves, at the vendor's list price: input,
/// output, cache read and cache write per million tokens. A price the vendor
/// does not publish stays unknown.
struct VendorSeed {
    slug: &'static str,
    needle: &'static str,
    name: Option<&'static str>,
    prices: [Option<f64>; 4],
    context: Option<u64>,
    source: &'static str,
}

/// One vendor's set. Later rows win ties on the same date, so a row whose
/// needle another row's id contains (`grok-4.7` in `grok-4.7-build-fast`)
/// comes before that row.
fn vendor_set(
    vendor_slug: &str,
    vendor: &str,
    provider_id: &str,
    seeds: Vec<VendorSeed>,
) -> Vec<CatalogEntry> {
    seeds
        .into_iter()
        .zip(0i64..)
        .map(|(seed, position)| CatalogEntry {
            id: format!("seed-{vendor_slug}-{}", seed.slug),
            kind: "model".into(),
            provider_id: Some(provider_id.into()),
            needle: seed.needle.into(),
            display_name: seed.name.map(Into::into),
            vendor: Some(vendor.into()),
            input_per_million: seed.prices[0],
            output_per_million: seed.prices[1],
            cache_read_per_million: seed.prices[2],
            cache_write_per_million: seed.prices[3],
            context_tokens: seed.context,
            max_context_tokens: None,
            effective_from: VENDOR_SEEDS_CHECKED_AT,
            checked_at: VENDOR_SEEDS_CHECKED_AT,
            source: seed.source.into(),
            created_at: VENDOR_SEEDS_CHECKED_AT + position,
        })
        .collect()
}

/// Standard short-context rates. The context is what the Codex CLI serves,
/// not the API maximum.
fn openai_seeds() -> Vec<CatalogEntry> {
    let seed = |slug, needle, name, prices, context| VendorSeed {
        slug,
        needle,
        name: Some(name),
        prices,
        context,
        source: OPENAI_PRICING,
    };
    let served = Some(272_000);
    vendor_set(
        "openai",
        "OpenAI",
        "codex-acp",
        vec![
            seed(
                "gpt-6-astra",
                "gpt-6-astra",
                "GPT-6 Astra",
                [Some(10.0), Some(50.0), Some(1.0), Some(12.5)],
                served,
            ),
            seed(
                "gpt-6-sol",
                "gpt-6-sol",
                "GPT-6 Sol",
                [Some(2.0), Some(10.0), Some(0.2), Some(2.5)],
                served,
            ),
            seed(
                "gpt-6-luna",
                "gpt-6-luna",
                "GPT-6 Luna",
                [Some(0.1), Some(0.5), Some(0.01), Some(0.125)],
                served,
            ),
            // Served since the pinned Codex runtime moved to 0.166.0 (11-10).
            seed(
                "gpt-6-1-sol",
                "gpt-6.1-sol",
                "GPT-6.1 Sol",
                [Some(2.0), Some(10.0), Some(0.1), Some(2.5)],
                None,
            ),
            seed(
                "gpt-5-6-sol",
                "gpt-5.6-sol",
                "GPT-5.6 Sol",
                [Some(4.0), Some(20.0), Some(0.4), Some(5.0)],
                served,
            ),
            seed(
                "gpt-5-6-terra",
                "gpt-5.6-terra",
                "GPT-5.6 Terra",
                [Some(2.0), Some(12.0), Some(0.2), Some(2.5)],
                served,
            ),
            seed(
                "gpt-5-6-luna",
                "gpt-5.6-luna",
                "GPT-5.6 Luna",
                [Some(0.2), Some(1.2), Some(0.02), Some(0.25)],
                served,
            ),
            seed(
                "gpt-5-5",
                "gpt-5.5",
                "GPT-5.5",
                [Some(5.0), Some(30.0), Some(0.5), None],
                served,
            ),
        ],
    )
}

/// The under-200K tier; the context is what the Grok CLI serves.
fn xai_seeds() -> Vec<CatalogEntry> {
    let seed = |slug, needle, name, prices, source| VendorSeed {
        slug,
        needle,
        name: Some(name),
        prices,
        context: Some(256_000),
        source,
    };
    vendor_set(
        "xai",
        "xAI",
        "grok-acp",
        vec![
            seed(
                "grok-4-7",
                "grok-4.7",
                "Grok 4.7",
                [Some(2.0), Some(6.0), Some(0.5), None],
                XAI_MODELS,
            ),
            // After Grok 4.7, whose needle it also matches: the Fast row then
            // resolves to unknown prices instead of Grok 4.7's.
            seed(
                "grok-4-7-build-fast",
                "grok-4.7-build-fast",
                "Grok 4.7 Fast",
                [None; 4],
                "https://docs.x.ai/docs/models; Grok 4.7 Fast is not listed there, so its prices are unknown",
            ),
            seed(
                "grok-4-6",
                "grok-4.6",
                "Grok 4.6",
                [Some(2.0), Some(6.0), Some(0.5), None],
                XAI_MODELS,
            ),
            seed(
                "grok-4-5",
                "grok-4.5",
                "Grok 4.5",
                [Some(2.0), Some(6.0), Some(0.3), None],
                XAI_MODELS,
            ),
        ],
    )
}

/// Kimi Code names its own models; `kimi-code/kimi-for-coding` (K2.8 Preview)
/// has no published price and no entry.
fn moonshot_seeds() -> Vec<CatalogEntry> {
    vendor_set(
        "moonshot",
        "Moonshot AI",
        "kimi-acp",
        vec![
            // Matches `kimi-code/k3-256k` as well: the same model and price,
            // with a different window, so the context stays unknown.
            VendorSeed {
                slug: "k3",
                needle: "kimi-code/k3",
                name: None,
                prices: [Some(3.0), Some(15.0), Some(0.3), Some(3.0)],
                context: None,
                source: MOONSHOT_PRICING,
            },
            VendorSeed {
                slug: "k2-7-code-highspeed",
                needle: "kimi-for-coding-highspeed",
                name: None,
                prices: [Some(1.9), Some(8.0), Some(0.38), None],
                context: Some(262_144),
                source: MOONSHOT_PRICING,
            },
        ],
    )
}

/// Rejects an entry that could not resolve or would misprice a run.
pub fn validate(entry: &CatalogEntry) -> Result<(), String> {
    if entry.kind != "model" {
        return Err(format!("Unknown catalog kind {}", entry.kind));
    }
    if entry.needle.trim().is_empty() {
        return Err("A model needle is required".into());
    }
    if entry.effective_from <= 0 {
        return Err("An effective date is required".into());
    }
    for (label, value) in [
        ("input", entry.input_per_million),
        ("output", entry.output_per_million),
        ("cache read", entry.cache_read_per_million),
        ("cache write", entry.cache_write_per_million),
    ] {
        if value.is_some_and(|v| !v.is_finite() || v < 0.0) {
            return Err(format!("The {label} price must be a non-negative number"));
        }
    }
    if let (Some(context), Some(max_context)) = (entry.context_tokens, entry.max_context_tokens) {
        if max_context < context {
            return Err(
                "The API context window cannot be smaller than the one the harness runs".into(),
            );
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seed_sets_validate_and_name_their_source() {
        let sets = seed_sets();
        let ids: Vec<_> = sets.iter().map(|(id, _)| *id).collect();
        assert_eq!(
            ids,
            [
                "anthropic-2026-10-02",
                "openai-2026-10-03",
                "xai-2026-10-03",
                "moonshot-2026-10-03",
                "estimates-2026-10-05",
                "anthropic-2026-10-22",
                "contexts-2026-10-22",
                "moonshot-2026-10-23",
                "contexts-2026-11-01",
                "anthropic-2026-11-09",
                "recheck-2026-11-23",
                "openai-2026-12-11",
                "google-2026-12-19",
                "anthropic-2026-12-21"
            ]
        );
        let mut google_ids = std::collections::HashSet::new();
        for seed in google_seeds_2026_12_19() {
            validate(&seed).unwrap();
            assert!(google_ids.insert(seed.id.clone()), "{}", seed.id);
            assert!(
                seed.source.starts_with("https://") || seed.source.starts_with("estimate:"),
                "{}",
                seed.id
            );
            assert_eq!(seed.provider_id.as_deref(), Some("antigravity-acp"));
            assert_eq!(seed.vendor.as_deref(), Some("Google"));
            assert_eq!(seed.effective_from, VENDOR_SEEDS_CHECKED_AT);
            assert_eq!(seed.checked_at, GOOGLE_CHECKED_AT);
            assert_eq!(seed.context_tokens, Some(GOOGLE_CONTEXT));
            assert_eq!(seed.max_context_tokens, None);
        }
        for seed in openai_seeds_2026_12_11() {
            validate(&seed).unwrap();
            assert!(seed.source.starts_with("https://"), "{}", seed.id);
            assert_eq!(seed.effective_from, seed.checked_at);
            assert_eq!(seed.checked_at, OPENAI_6_3_CHECKED_AT);
            assert_eq!(seed.context_tokens, Some(872_000));
            assert_eq!(seed.max_context_tokens, Some(OPENAI_API_CONTEXT));
        }
        let mut recheck_ids = std::collections::HashSet::new();
        for seed in recheck_seeds_2026_11_23() {
            validate(&seed).unwrap();
            assert!(recheck_ids.insert(seed.id.clone()), "{}", seed.id);
            assert!(
                seed.source.starts_with("https://") || seed.source.starts_with("estimate:"),
                "{}",
                seed.id
            );
            assert_eq!(seed.checked_at, RECHECKED_AT, "{}", seed.id);
            assert!(seed.effective_from < seed.checked_at, "{}", seed.id);
            assert!(seed.context_tokens.is_some(), "{}", seed.id);
            assert!(seed.input_per_million.is_some(), "{}", seed.id);
        }
        for seed in anthropic_seeds_2026_11_09() {
            validate(&seed).unwrap();
            assert!(seed.source.contains("platform.claude.com"));
            assert_eq!(seed.effective_from, seed.checked_at);
        }
        for seed in context_seeds_2026_10_22() {
            validate(&seed).unwrap();
            assert!(seed.source.starts_with("https://"), "{}", seed.id);
        }
        let mut window_ids = std::collections::HashSet::new();
        for seed in context_seeds_2026_11_01() {
            validate(&seed).unwrap();
            assert!(window_ids.insert(seed.id.clone()), "{}", seed.id);
            assert!(seed.max_context_tokens.is_some(), "{}", seed.id);
            assert_eq!(seed.checked_at, CONTEXT_WINDOWS_CHECKED_AT, "{}", seed.id);
        }
        let seeds = seeds();
        assert_eq!(seeds.len(), 5);
        assert_eq!(sets[0].1.len(), 5);
        for seed in anthropic_context_seeds() {
            validate(&seed).unwrap();
            assert_eq!(seed.effective_from, SEED_CHECKED_AT);
        }
        for seed in &seeds {
            validate(seed).unwrap();
            assert!(seed.source.contains("platform.claude.com"));
            assert_eq!(seed.effective_from, seed.checked_at);
        }
        // The renderer's resolution test reads the same rows.
        let vendors: Vec<CatalogEntry> = sets[1..4]
            .iter()
            .flat_map(|(_, entries)| entries.clone())
            .collect();
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../../../../src/features/benchmarks/__tests__/fixtures/catalog-seeds-2026-10-03.json"
        ))
        .unwrap();
        assert_eq!(serde_json::to_value(&vendors).unwrap(), fixture);
        let kimi_release = moonshot_seeds_2026_10_23();
        let fixture: Vec<CatalogEntry> = serde_json::from_str(include_str!(
            "../../../../../src/features/benchmarks/__tests__/fixtures/catalog-kimi-2026-10-23.json"
        ))
        .unwrap();
        assert_eq!(
            serde_json::to_value(&kimi_release).unwrap(),
            serde_json::to_value(&fixture).unwrap()
        );
        for seed in &kimi_release {
            validate(seed).unwrap();
        }
        let mut ids = std::collections::HashSet::new();
        for seed in &vendors {
            validate(seed).unwrap();
            assert!(ids.insert(seed.id.clone()), "{}", seed.id);
            assert!(seed.source.starts_with("https://"), "{}", seed.id);
            assert!(seed.provider_id.is_some(), "{}", seed.id);
            assert_eq!(seed.effective_from, seed.checked_at);
        }
        let mut broken = seeds[0].clone();
        broken.output_per_million = Some(-1.0);
        assert!(validate(&broken).is_err());
        broken.output_per_million = Some(1.0);
        broken.needle = " ".into();
        assert!(validate(&broken).is_err());
    }

    /// Fable 5.2 is priced by its own row from its release, whichever of its
    /// ids a run names, and Fable 5.1 keeps the price it had.
    #[test]
    fn fable_5_2_is_priced_apart_from_fable_5_1() {
        let entries: Vec<CatalogEntry> = seed_sets()
            .into_iter()
            .flat_map(|(_, entries)| entries)
            .collect();
        let fable = |id: &str, name: &str| Configuration {
            provider_id: "claude-acp".into(),
            model_id: id.into(),
            model_name: Some(name.into()),
            ..k3()
        };
        let current = fable("claude-fable-5-2[1m]", "Fable 5.2");
        let entry = resolve(&entries, &current, FABLE_5_2_CHECKED_AT).unwrap();
        assert_eq!(entry.id, "seed-anthropic-fable-5-2-2026-11-09");
        assert_eq!(entry.input_per_million, Some(8.0));
        assert_eq!(entry.output_per_million, Some(40.0));
        assert_eq!(entry.cache_read_per_million, Some(0.20));
        assert_eq!(entry.cache_write_per_million, Some(10.0));
        assert_eq!(entry.context_tokens, Some(1_000_000));
        // Before its release its own row applies to nothing.
        assert!(resolve(&entries, &current, FABLE_5_2_CHECKED_AT - 1)
            .is_none_or(|earlier| earlier.needle != "fable 5.2"));
        let previous = fable("claude-fable-5-1[1m]", "Fable 5.1");
        let entry = resolve(&entries, &previous, FABLE_5_2_CHECKED_AT).unwrap();
        assert_eq!(entry.id, "seed-anthropic-fable-5-1-2026-11-23");
        assert_eq!(entry.input_per_million, Some(10.0));
        assert_eq!(entry.cache_read_per_million, Some(0.25));
    }

    #[test]
    fn claude_5_6_prices_both_explicit_ids_and_recorded_aliases() {
        let entries: Vec<_> = seed_sets().into_iter().flat_map(|(_, set)| set).collect();
        for (family, input, output, read, write) in [
            ("opus", 4.0, 20.0, 0.20, 5.0),
            ("sonnet", 2.0, 10.0, 0.10, 2.5),
        ] {
            let mut model = Configuration {
                provider_id: "claude-acp".into(),
                model_id: format!("claude-{family}-5-6"),
                model_name: None,
                ..k3()
            };
            let row = resolve(&entries, &model, CLAUDE_5_6_RELEASED_AT).unwrap();
            validate(row).unwrap();
            assert_eq!(row.needle, format!("{family} 5.6"));
            assert_eq!(row.input_per_million, Some(input));
            assert_eq!(row.output_per_million, Some(output));
            assert_eq!(row.cache_read_per_million, Some(read));
            assert_eq!(row.cache_write_per_million, Some(write));
            assert_eq!(row.context_tokens, Some(1_000_000));
            assert_eq!(row.max_context_tokens, None);
            model.model_id = family.into();
            model.model_name = row.display_name.clone();
            let by_name = resolve(&entries, &model, CLAUDE_5_6_RELEASED_AT).unwrap();
            assert_eq!(by_name.id, row.id);
            assert!(resolve(&entries, &model, CLAUDE_5_6_RELEASED_AT - 1)
                .is_none_or(|earlier| earlier.id != row.id));
            model.model_name = Some(format!("{family} 5.5"));
            let old = resolve(&entries, &model, CLAUDE_5_6_RELEASED_AT).unwrap();
            assert_eq!(old.needle, format!("{family} 5.5"));
        }
    }

    /// Every OpenAI row reads with both windows: the 272K the Codex CLI
    /// serves by default until the benchmark policy raises it, 872K from
    /// then on, and the API's 1.05M beside either; GPT-5.5's ceiling is its
    /// default. Grok rows show 256K against the API's 500K, and Grok 4.7
    /// Fast stays the labelled estimate it was.
    #[test]
    fn the_window_correction_dates_the_raised_codex_window() {
        let entries: Vec<CatalogEntry> = seed_sets()
            .into_iter()
            .flat_map(|(_, entries)| entries)
            .collect();
        let model = |provider: &str, id: &str| Configuration {
            provider_id: provider.into(),
            model_id: id.into(),
            model_name: None,
            ..k3()
        };
        let windows = |entry: &CatalogEntry| (entry.context_tokens, entry.max_context_tokens);
        let luna = model("codex-acp", "gpt-5.6-luna");
        let before = resolve(&entries, &luna, CODEX_WINDOW_RAISED_AT - 1).unwrap();
        assert_eq!(before.id, "seed-openai-gpt-5-6-luna-served-2026-11-01");
        assert_eq!(windows(before), (Some(272_000), Some(1_050_000)));
        assert_eq!(before.input_per_million, Some(0.2));
        let after = resolve(&entries, &luna, CODEX_WINDOW_RAISED_AT).unwrap();
        assert_eq!(after.id, "seed-openai-gpt-5-6-luna-raised-2026-11-01");
        assert_eq!(windows(after), (Some(872_000), Some(1_050_000)));
        assert_eq!(after.output_per_million, Some(1.2));
        let five = model("codex-acp", "gpt-5.5");
        let five = resolve(&entries, &five, CODEX_WINDOW_RAISED_AT).unwrap();
        assert_eq!(windows(five), (Some(272_000), Some(1_050_000)));
        // Not served before the policy: no window, the API's beside it. It
        // has run since at the raised one.
        let sol = model("codex-acp", "gpt-6.1-sol");
        let unserved = resolve(&entries, &sol, CODEX_WINDOW_RAISED_AT - 1).unwrap();
        assert_eq!(windows(unserved), (None, Some(1_050_000)));
        let sol = resolve(&entries, &sol, CODEX_WINDOW_RAISED_AT).unwrap();
        assert_eq!(sol.id, "seed-openai-gpt-6-1-sol-raised-2026-11-23");
        assert_eq!(windows(sol), (Some(872_000), Some(1_050_000)));
        assert_eq!(sol.input_per_million, unserved.input_per_million);
        let fast = model("grok-acp", "grok-4.7-build-fast");
        let fast = resolve(&entries, &fast, CODEX_WINDOW_RAISED_AT).unwrap();
        assert_eq!(fast.id, "seed-xai-grok-4-7-build-fast-2026-11-01");
        assert!(fast.source.starts_with("estimate:"), "{}", fast.source);
        assert_eq!(windows(fast), (Some(256_000), Some(500_000)));
        assert_eq!(fast.input_per_million, Some(2.0));
        let grok = model("grok-acp", "grok-4.7");
        let grok = resolve(&entries, &grok, CODEX_WINDOW_RAISED_AT).unwrap();
        assert_eq!(grok.id, "seed-xai-grok-4-7-2026-11-01");
        assert!(grok.source.starts_with("https://"), "{}", grok.source);
        // Before the seeds' date nothing resolves, as for every seed.
        assert!(resolve(&entries, &luna, VENDOR_SEEDS_CHECKED_AT - 1).is_none());
        let mut broken = after.clone();
        broken.max_context_tokens = Some(1);
        assert!(validate(&broken).is_err());
    }

    fn kimi(at: i64, input: f64) -> CatalogEntry {
        CatalogEntry {
            id: format!("kimi-{at}"),
            kind: "model".into(),
            provider_id: Some("kimi-acp".into()),
            needle: "kimi-code/k3".into(),
            display_name: None,
            vendor: None,
            input_per_million: Some(input),
            output_per_million: Some(15.0),
            cache_read_per_million: Some(0.3),
            cache_write_per_million: None,
            context_tokens: None,
            max_context_tokens: None,
            effective_from: at,
            checked_at: at,
            source: "https://example.test".into(),
            created_at: at,
        }
    }

    fn k3() -> Configuration {
        Configuration {
            id: "k3".into(),
            provider_id: "kimi-acp".into(),
            account_id: None,
            model_id: "kimi-code/k3".into(),
            effort: Some("low".into()),
            fast_mode: None,
            billing_mode: "subscription".into(),
            execution_profile: "native_text".into(),
            inventory_revision: None,
            model_name: Some("Kimi K3".into()),
        }
    }

    fn usage(input: u64, output: u64, cache_read: u64, cache_write: u64) -> TokenUsage {
        TokenUsage {
            input: Some(input),
            output: Some(output),
            cache_read: Some(cache_read),
            cache_write: Some(cache_write),
            reasoning: None,
            cost: None,
            schema: "provider_turn_usage_v1".into(),
        }
    }

    #[test]
    fn an_unreported_cost_is_the_tokens_at_the_prices_of_the_day() {
        let entries = [kimi(100, 3.0), kimi(200, 4.0)];
        let configuration = k3();
        // 1,000,000 input at $3, 100,000 output at $15, 10,000 cached at $0.30.
        let spent = usage(1_000_000, 100_000, 10_000, 0);
        let cost = attempt_cost(&entries, &configuration, &spent, Some(150)).unwrap();
        assert!((cost - (3.0 + 1.5 + 0.003)).abs() < 1e-9, "{cost}");
        // A later price applies only from its own date on.
        let later = attempt_cost(&entries, &configuration, &spent, Some(250)).unwrap();
        assert!((later - (4.0 + 1.5 + 0.003)).abs() < 1e-9, "{later}");
        // Before any price, after a price-less kind or without counts: unknown.
        assert_eq!(
            attempt_cost(&entries, &configuration, &spent, Some(50)),
            None
        );
        assert_eq!(attempt_cost(&entries, &configuration, &spent, None), None);
        assert_eq!(
            attempt_cost(&entries, &configuration, &usage(1, 1, 0, 5), Some(150)),
            None
        );
        let mut silent = spent.clone();
        silent.output = None;
        assert_eq!(
            attempt_cost(&entries, &configuration, &silent, Some(150)),
            None
        );
        // The list price prices every provider alike; the provider's own
        // figure counts only where no list price resolves.
        let mut reported = spent.clone();
        reported.cost = Some(0.42);
        let priced = attempt_cost(&entries, &configuration, &reported, Some(150)).unwrap();
        assert!((priced - (3.0 + 1.5 + 0.003)).abs() < 1e-9, "{priced}");
        assert_eq!(
            attempt_cost(&entries, &configuration, &reported, Some(50)),
            Some(0.42)
        );
        assert_eq!(
            attempt_cost(&entries, &configuration, &reported, None),
            Some(0.42)
        );
        let mut other = configuration.clone();
        other.provider_id = "grok-acp".into();
        assert_eq!(attempt_cost(&entries, &other, &spent, Some(150)), None);
    }

    /// OpenCode reports only a turn's last request: a repository turn's
    /// counters understate it, so neither a list price of them nor a reported
    /// figure is its cost. A text turn is one request and is priced.
    #[test]
    fn a_last_request_usage_prices_no_turn() {
        let mut glm = k3();
        glm.provider_id = "zai-acp".into();
        glm.model_id = "zai-coding-plan/glm-5.3-flash".into();
        let mut entry = kimi(100, 0.6);
        entry.provider_id = Some("zai-acp".into());
        entry.needle = "glm-5.3-flash".into();
        let mut spent = usage(3_013, 1, 76_672, 0);
        spent.cost = Some(0.0);
        assert!(!usage_is_last_request_only(&glm));
        assert!(attempt_cost(&[entry.clone()], &glm, &spent, Some(150)).is_some());
        glm.execution_profile = "protected_repository".into();
        assert!(usage_is_last_request_only(&glm));
        assert_eq!(attempt_cost(&[entry], &glm, &spent, Some(150)), None);
        // Another runtime's repository turn reports the whole turn.
        let mut codex = glm.clone();
        codex.provider_id = "codex-acp".into();
        assert!(!usage_is_last_request_only(&codex));
    }

    /// An unpriced model resolves to its labelled estimate from the vendor
    /// seeds' date on, over the vendor row that left it unknown.
    #[test]
    fn unpriced_models_resolve_to_a_labelled_estimate() {
        let entries: Vec<CatalogEntry> = seed_sets()
            .into_iter()
            .flat_map(|(_, entries)| entries)
            .collect();
        let fast = Configuration {
            id: "grok".into(),
            provider_id: "grok-acp".into(),
            account_id: None,
            model_id: "grok-4.7-build-fast".into(),
            effort: Some("xhigh".into()),
            fast_mode: None,
            billing_mode: "subscription".into(),
            execution_profile: "native_text".into(),
            inventory_revision: None,
            model_name: Some("Grok 4.7 Fast".into()),
        };
        // The 2026-11-01 window correction carries the estimate forward.
        let entry = resolve(&entries, &fast, VENDOR_SEEDS_CHECKED_AT).unwrap();
        assert_eq!(entry.id, "seed-xai-grok-4-7-build-fast-2026-11-01");
        assert!(entry.source.starts_with("estimate:"));
        assert_eq!(entry.output_per_million, Some(6.0));
        let estimates = estimate_seeds();
        let estimate = resolve(&estimates, &fast, VENDOR_SEEDS_CHECKED_AT).unwrap();
        assert_eq!(estimate.id, "seed-estimate-grok-4-7-build-fast");
        assert_eq!(estimate.output_per_million, entry.output_per_million);
        let preview = Configuration {
            provider_id: "kimi-acp".into(),
            model_id: "kimi-code/kimi-for-coding".into(),
            model_name: Some("K2.8 Preview".into()),
            ..fast.clone()
        };
        let entry = resolve(&entries, &preview, ESTIMATES_CHECKED_AT).unwrap();
        assert_eq!(entry.id, "seed-estimate-kimi-k2-8-preview");
        // The highspeed row keeps its own published price.
        let highspeed = Configuration {
            model_id: "kimi-code/kimi-for-coding-highspeed".into(),
            model_name: Some("K2.7 Code Highspeed".into()),
            ..preview
        };
        let entry = resolve(&entries, &highspeed, ESTIMATES_CHECKED_AT).unwrap();
        assert_eq!(entry.id, "seed-moonshot-k2-7-code-highspeed");
        for seed in estimate_seeds() {
            validate(&seed).unwrap();
        }
    }

    /// The 2026-10-02 seed left Sonnet 5's context unknown; the correction
    /// supplies it from the seed's date on, and Sonnet 5.5 keeps resolving to
    /// its own row although its name contains "sonnet 5".
    #[test]
    fn the_sonnet_context_correction_resolves_each_sonnet_to_its_own_row() {
        let entries: Vec<CatalogEntry> = seed_sets()
            .into_iter()
            .flat_map(|(_, entries)| entries)
            .collect();
        let sonnet_5 = Configuration {
            id: "sonnet-5".into(),
            provider_id: "claude-acp".into(),
            account_id: None,
            model_id: "claude-sonnet-5".into(),
            effort: Some("low".into()),
            fast_mode: None,
            billing_mode: "subscription".into(),
            execution_profile: "native_text".into(),
            inventory_revision: None,
            model_name: Some("Claude Sonnet 5".into()),
        };
        // The correction applies to every measurement, the earliest included.
        let seeded = seeds()
            .into_iter()
            .find(|s| s.id == "seed-anthropic-sonnet-5")
            .unwrap();
        assert_eq!(seeded.context_tokens, None);
        for at in [SEED_CHECKED_AT, ANTHROPIC_CONTEXT_CHECKED_AT] {
            let after = resolve(&entries, &sonnet_5, at).unwrap();
            assert_eq!(after.id, "seed-anthropic-sonnet-5-2026-10-22");
            assert_eq!(after.context_tokens, Some(1_000_000));
            assert_eq!(after.output_per_million, seeded.output_per_million);
        }
        let sonnet_5_5 = Configuration {
            model_id: "claude-sonnet-5-5".into(),
            model_name: Some("Claude Sonnet 5.5".into()),
            ..sonnet_5
        };
        let entry = resolve(&entries, &sonnet_5_5, ANTHROPIC_CONTEXT_CHECKED_AT).unwrap();
        assert_eq!(entry.id, "seed-anthropic-sonnet-5-5-since-10-22-2026-11-23");
        assert_eq!(entry.display_name.as_deref(), Some("Claude Sonnet 5.5"));
        assert_eq!(entry.context_tokens, Some(1_000_000));
    }

    #[test]
    fn kimi_pro_and_highspeed_keep_distinct_prices_without_repricing_k3() {
        let entries: Vec<_> = seed_sets()
            .into_iter()
            .flat_map(|(_, entries)| entries)
            .collect();
        for (model, input, output) in [("k3.1-pro", 2.0, 10.0), ("k3.1-pro-highspeed", 4.0, 20.0)] {
            let configuration = Configuration {
                model_id: format!("kimi-code/{model}"),
                model_name: None,
                ..k3()
            };
            let entry = resolve(&entries, &configuration, KIMI_K3_1_CHECKED_AT).unwrap();
            assert_eq!(entry.id, format!("seed-moonshot-{model}-2026-10-23"));
            assert_eq!(entry.context_tokens, Some(1_048_576));
            assert_eq!(entry.input_per_million, Some(input));
            assert_eq!(entry.output_per_million, Some(output));
            assert_eq!(entry.cache_read_per_million, Some(0.20));
            assert_eq!(entry.cache_write_per_million, Some(input));
            let usage = TokenUsage {
                input: Some(1_000_000),
                output: Some(1_000_000),
                cache_read: Some(1_000_000),
                cache_write: Some(1_000_000),
                ..Default::default()
            };
            assert_eq!(list_cost(entry, &usage), Some(input * 2.0 + output + 0.20));
        }
        let old = resolve(&entries, &k3(), KIMI_K3_1_CHECKED_AT).unwrap();
        assert_eq!(old.id, "seed-moonshot-k3-since-10-22-2026-11-23");
        assert_eq!(old.input_per_million, Some(3.0));
        assert_eq!(old.output_per_million, Some(15.0));
        let first = resolve(&entries, &k3(), VENDOR_SEEDS_CHECKED_AT).unwrap();
        assert_eq!(first.id, "seed-moonshot-k3-2026-11-23");
        assert_eq!(first.input_per_million, old.input_per_million);
        assert_eq!(first.context_tokens, old.context_tokens);
    }

    /// The K3 rows share a needle: the 256K window resolves to its own row,
    /// the plain K3 to the series' 1,048,576, and GLM-5.3-Flash gets a priced
    /// row.
    #[test]
    fn the_context_correction_resolves_k3_windows_and_glm_flash() {
        let entries: Vec<CatalogEntry> = seed_sets()
            .into_iter()
            .flat_map(|(_, entries)| entries)
            .collect();
        let k3 = Configuration {
            model_name: Some("K3".into()),
            ..k3()
        };
        let entry = resolve(&entries, &k3, VENDOR_SEEDS_CHECKED_AT).unwrap();
        assert_eq!(entry.id, "seed-moonshot-k3-2026-11-23");
        assert_eq!(entry.context_tokens, Some(1_048_576));
        assert_eq!(entry.input_per_million, Some(3.0));
        let window = Configuration {
            model_id: "kimi-code/k3-256k".into(),
            model_name: Some("K3-256k".into()),
            ..k3.clone()
        };
        let entry = resolve(&entries, &window, ANTHROPIC_CONTEXT_CHECKED_AT).unwrap();
        assert_eq!(entry.id, "seed-moonshot-k3-256k-since-10-22-2026-11-23");
        assert_eq!(entry.context_tokens, Some(262_144));
        let flash = Configuration {
            provider_id: "zai-acp".into(),
            model_id: "zai-coding-plan/glm-5.3-flash".into(),
            model_name: Some("Z.AI Coding Plan/GLM-5.3-Flash".into()),
            ..k3
        };
        let entry = resolve(&entries, &flash, ANTHROPIC_CONTEXT_CHECKED_AT).unwrap();
        assert_eq!(entry.id, "seed-zai-glm-5-3-flash-2026-11-23");
        assert_eq!(entry.context_tokens, Some(1_000_000));
        assert_eq!(entry.output_per_million, Some(0.5));
    }

    /// The 2026-11-23 check: every model a run can name resolves to a priced
    /// row with a window, and a name that contains another's needle (Fable
    /// 5.1, Opus 5.5, Sonnet 5.5, K3-256k, GLM-5.3-Flash) keeps its own row.
    #[test]
    fn the_recheck_prices_every_listed_model_by_its_own_row() {
        let entries: Vec<CatalogEntry> = seed_sets()
            .into_iter()
            .flat_map(|(_, entries)| entries)
            .collect();
        let model = |provider: &str, id: &str, name: &str| Configuration {
            provider_id: provider.into(),
            model_id: id.into(),
            model_name: Some(name.into()),
            ..k3()
        };
        let p = |input: f64, output: f64, read: f64, write: f64| {
            [Some(input), Some(output), Some(read), Some(write)]
        };
        let no_write =
            |input: f64, output: f64, read: f64| [Some(input), Some(output), Some(read), None];
        let api = Some(1_000_000);
        let openai = Some(1_050_000);
        // Provider, model id, name, the row, its prices, run and API windows.
        let cases = [
            (
                "claude-acp",
                "claude-fable-5[1m]",
                "Fable 5",
                "seed-anthropic-fable-5-2026-11-23",
                p(10.0, 50.0, 1.0, 12.5),
                1_000_000,
                None,
            ),
            (
                "claude-acp",
                "claude-fable-5-1[1m]",
                "Fable 5.1",
                "seed-anthropic-fable-5-1-2026-11-23",
                p(10.0, 50.0, 0.25, 12.5),
                1_000_000,
                None,
            ),
            (
                "claude-acp",
                "claude-fable-5-2[1m]",
                "Fable 5.2",
                "seed-anthropic-fable-5-2-2026-11-09",
                p(8.0, 40.0, 0.2, 10.0),
                1_000_000,
                None,
            ),
            (
                "claude-acp",
                "default",
                "Mythos 5.2",
                "seed-anthropic-mythos-5-2-2026-11-23",
                p(8.0, 40.0, 0.2, 10.0),
                1_000_000,
                None,
            ),
            (
                "claude-acp",
                "claude-mythos-5-1",
                "Mythos 5.1",
                "seed-anthropic-mythos-5-1-2026-11-23",
                p(10.0, 50.0, 0.25, 12.5),
                1_000_000,
                None,
            ),
            (
                "claude-acp",
                "claude-opus-5",
                "Opus 5",
                "seed-anthropic-opus-5-2026-11-23",
                p(5.0, 25.0, 0.5, 6.25),
                1_000_000,
                None,
            ),
            (
                "claude-acp",
                "opus[1m]",
                "Opus 5.5",
                "seed-anthropic-opus-5-5-2026-11-23",
                p(4.0, 20.0, 0.2, 5.0),
                1_000_000,
                None,
            ),
            (
                "claude-acp",
                "claude-opus-4-8",
                "Opus 4.8",
                "seed-anthropic-opus-4-8-2026-11-23",
                p(5.0, 25.0, 0.5, 6.25),
                1_000_000,
                None,
            ),
            (
                "claude-acp",
                "claude-opus-4-7",
                "Opus 4.7",
                "seed-anthropic-opus-4-7-2026-11-23",
                p(5.0, 25.0, 0.5, 6.25),
                1_000_000,
                None,
            ),
            (
                "claude-acp",
                "claude-opus-4-6",
                "Opus 4.6",
                "seed-anthropic-opus-4-6-2026-11-23",
                p(5.0, 25.0, 0.5, 6.25),
                200_000,
                api,
            ),
            (
                "claude-acp",
                "claude-sonnet-4-6",
                "Sonnet 4.6",
                "seed-anthropic-sonnet-4-6-2026-11-23",
                p(3.0, 15.0, 0.3, 3.75),
                200_000,
                api,
            ),
            (
                "claude-acp",
                "claude-sonnet-5",
                "Sonnet 5",
                "seed-anthropic-sonnet-5-2026-10-22",
                p(2.0, 10.0, 0.2, 2.5),
                1_000_000,
                None,
            ),
            (
                "claude-acp",
                "sonnet",
                "Sonnet 5.5",
                "seed-anthropic-sonnet-5-5-since-10-22-2026-11-23",
                p(2.0, 10.0, 0.1, 2.5),
                1_000_000,
                None,
            ),
            (
                "claude-acp",
                "haiku",
                "Haiku 5.5",
                "seed-anthropic-haiku-5-5-2026-11-23",
                p(0.1, 0.5, 0.01, 0.125),
                1_000_000,
                None,
            ),
            (
                "claude-acp",
                "claude-haiku-4-5-20251001",
                "Haiku 4.5",
                "seed-anthropic-haiku-4-5",
                p(1.0, 5.0, 0.1, 1.25),
                200_000,
                None,
            ),
            (
                "codex-acp",
                "gpt-6.1-sol",
                "6.1 Sol",
                "seed-openai-gpt-6-1-sol-raised-2026-11-23",
                p(2.0, 10.0, 0.1, 2.5),
                872_000,
                openai,
            ),
            (
                "codex-acp",
                "gpt-6.1-terra",
                "6.1 Terra",
                "seed-openai-gpt-6-1-terra-raised-2026-11-23",
                p(1.0, 5.0, 0.05, 1.25),
                872_000,
                openai,
            ),
            (
                "codex-acp",
                "gpt-6.2-sol",
                "6.2 Sol",
                "seed-openai-gpt-6-2-sol-raised-2026-11-23",
                p(2.0, 10.0, 0.1, 2.5),
                872_000,
                openai,
            ),
            (
                "codex-acp",
                "gpt-6.2-astra",
                "6.2 Astra",
                "seed-openai-gpt-6-2-astra-raised-2026-11-23",
                p(8.0, 40.0, 0.4, 10.0),
                872_000,
                openai,
            ),
            (
                "codex-acp",
                "gpt-6-sol",
                "6 Sol",
                "seed-openai-gpt-6-sol-raised-2026-11-01",
                p(2.0, 10.0, 0.2, 2.5),
                872_000,
                openai,
            ),
            (
                "kimi-acp",
                "kimi-code/k3.1-pro",
                "K3.1 Pro",
                "seed-moonshot-k3.1-pro-2026-10-23",
                p(2.0, 10.0, 0.2, 2.0),
                1_048_576,
                None,
            ),
            (
                "kimi-acp",
                "kimi-code/k3",
                "K3",
                "seed-moonshot-k3-since-10-22-2026-11-23",
                p(3.0, 15.0, 0.3, 3.0),
                1_048_576,
                None,
            ),
            (
                "kimi-acp",
                "kimi-code/k3-256k",
                "K3-256k",
                "seed-moonshot-k3-256k-since-10-22-2026-11-23",
                p(3.0, 15.0, 0.3, 3.0),
                262_144,
                None,
            ),
            (
                "zai-acp",
                "zai-coding-plan/glm-5.3",
                "GLM-5.3",
                "seed-zai-glm-5-3-2026-11-23",
                no_write(1.4, 4.4, 0.26),
                1_000_000,
                None,
            ),
            (
                "zai-acp",
                "zai-coding-plan/glm-5.3-flash",
                "GLM-5.3-Flash",
                "seed-zai-glm-5-3-flash-2026-11-23",
                no_write(0.15, 0.5, 0.03),
                1_000_000,
                None,
            ),
            (
                "zai-acp",
                "zai-coding-plan/glm-5.4",
                "GLM-5.4",
                "seed-zai-glm-5-4-2026-11-23",
                no_write(1.4, 4.4, 0.26),
                1_000_000,
                None,
            ),
        ];
        for (provider, id, name, row, prices, context, max_context) in cases {
            let entry = resolve(&entries, &model(provider, id, name), RECHECKED_AT)
                .unwrap_or_else(|| panic!("{name} resolves to no row"));
            assert_eq!(entry.id, row, "{name}");
            assert_eq!(
                [
                    entry.input_per_million,
                    entry.output_per_million,
                    entry.cache_read_per_million,
                    entry.cache_write_per_million
                ],
                prices,
                "{name}"
            );
            assert_eq!(entry.context_tokens, Some(context), "{name}");
            assert_eq!(entry.max_context_tokens, max_context, "{name}");
        }
        // The corrections reach the first measurement of a model the seeds
        // left out or mispriced; Mythos 5.2 starts with its release.
        let sonnet = model("claude-acp", "claude-sonnet-4-6", "Sonnet 4.6");
        let first = resolve(&entries, &sonnet, SEED_CHECKED_AT).unwrap();
        assert_eq!(first.id, "seed-anthropic-sonnet-4-6-2026-11-23");
        let sonnet_5_5 = model("claude-acp", "sonnet", "Sonnet 5.5");
        let first = resolve(&entries, &sonnet_5_5, SEED_CHECKED_AT).unwrap();
        assert_eq!(first.cache_read_per_million, Some(0.10));
        let mythos = model("claude-acp", "default", "Mythos 5.2");
        assert!(resolve(&entries, &mythos, FABLE_5_2_CHECKED_AT - 1).is_none());
        // GLM-5.4 has no published price: a labelled estimate.
        let glm = model("zai-acp", "zai-coding-plan/glm-5.4", "GLM-5.4");
        let glm = resolve(&entries, &glm, RECHECKED_AT).unwrap();
        assert!(glm.source.starts_with("estimate:"), "{}", glm.source);
        // 1M input, 1M output, 1M cached and 1M written on Sonnet 4.6.
        let spent = usage(1_000_000, 1_000_000, 1_000_000, 1_000_000);
        let cost = attempt_cost(&entries, &sonnet, &spent, Some(RECHECKED_AT)).unwrap();
        assert!((cost - (3.0 + 15.0 + 0.30 + 3.75)).abs() < 1e-9, "{cost}");
    }

    /// A store seeded on 2026-10-22 holds that day's context corrections
    /// effective from that day, not from the seeds' dates. The recheck reads
    /// the same there: every correction of one of those rows wins at every
    /// date, and the rows it leaves alone keep resolving.
    #[test]
    fn the_recheck_wins_in_a_store_seeded_before_corrections_were_dated_back() {
        let entries: Vec<CatalogEntry> = seed_sets()
            .into_iter()
            .flat_map(|(set, mut entries)| {
                if matches!(set, "anthropic-2026-10-22" | "contexts-2026-10-22") {
                    for entry in &mut entries {
                        entry.effective_from = ANTHROPIC_CONTEXT_CHECKED_AT;
                    }
                }
                entries
            })
            .collect();
        let model = |provider: &str, id: &str, name: &str| Configuration {
            provider_id: provider.into(),
            model_id: id.into(),
            model_name: Some(name.into()),
            ..k3()
        };
        let sonnet_5_5 = model("claude-acp", "sonnet", "Sonnet 5.5");
        let sonnet_5 = model("claude-acp", "claude-sonnet-5", "Sonnet 5");
        let k3 = model("kimi-acp", "kimi-code/k3", "K3");
        let window = model("kimi-acp", "kimi-code/k3-256k", "K3-256k");
        let pro = model("kimi-acp", "kimi-code/k3.1-pro", "K3.1 Pro");
        let flash = model("zai-acp", "zai-coding-plan/glm-5.3-flash", "GLM-5.3-Flash");
        let glm = model("zai-acp", "zai-coding-plan/glm-5.3", "GLM-5.3");
        for at in [
            SEED_CHECKED_AT,
            VENDOR_SEEDS_CHECKED_AT,
            ANTHROPIC_CONTEXT_CHECKED_AT - 1,
            ANTHROPIC_CONTEXT_CHECKED_AT,
            KIMI_K3_1_CHECKED_AT,
            RECHECKED_AT,
        ] {
            let entry = resolve(&entries, &sonnet_5_5, at).unwrap();
            assert_eq!(entry.needle, "sonnet 5.5", "{at}");
            assert_eq!(entry.cache_read_per_million, Some(0.10), "{at}");
            let entry = resolve(&entries, &sonnet_5, at).unwrap();
            assert_eq!(entry.needle, "sonnet 5", "{at}");
            assert_eq!(entry.cache_read_per_million, Some(0.20), "{at}");
            if at < VENDOR_SEEDS_CHECKED_AT {
                continue;
            }
            let entry = resolve(&entries, &k3, at).unwrap();
            assert_eq!(entry.needle, "kimi-code/k3", "{at}");
            assert_eq!(entry.context_tokens, Some(1_048_576), "{at}");
            let entry = resolve(&entries, &window, at).unwrap();
            assert_eq!(entry.context_tokens, Some(262_144), "{at}");
            let entry = resolve(&entries, &flash, at).unwrap();
            assert_eq!(entry.needle, "glm-5.3-flash", "{at}");
            assert_eq!(entry.output_per_million, Some(0.5), "{at}");
            let entry = resolve(&entries, &glm, at).unwrap();
            assert_eq!(entry.needle, "glm-5.3", "{at}");
            assert_eq!(entry.output_per_million, Some(4.4), "{at}");
        }
        // K3.1 Pro keeps its own row from its release on.
        let entry = resolve(&entries, &pro, RECHECKED_AT).unwrap();
        assert_eq!(entry.id, "seed-moonshot-k3.1-pro-2026-10-23");
    }

    #[test]
    fn gpt_6_3_astra_resolves_from_its_release_without_moving_6_2_astra() {
        let entries: Vec<CatalogEntry> = seed_sets()
            .into_iter()
            .flat_map(|(_, entries)| entries)
            .collect();
        let astra_6_3 = Configuration {
            provider_id: "codex-acp".into(),
            model_id: "gpt-6.3-astra".into(),
            model_name: Some("6.3 Astra".into()),
            ..k3()
        };
        assert!(resolve(&entries, &astra_6_3, OPENAI_6_3_CHECKED_AT - 1).is_none());
        let entry = resolve(&entries, &astra_6_3, OPENAI_6_3_CHECKED_AT).unwrap();
        assert_eq!(entry.id, "seed-openai-gpt-6-3-astra-raised-2026-12-11");
        assert_eq!(entry.display_name.as_deref(), Some("GPT-6.3 Astra"));
        assert_eq!(entry.input_per_million, Some(8.0));
        assert_eq!(entry.output_per_million, Some(40.0));
        assert_eq!(entry.cache_read_per_million, Some(0.4));
        assert_eq!(entry.cache_write_per_million, Some(10.0));
        assert_eq!(entry.context_tokens, Some(872_000));
        assert_eq!(entry.max_context_tokens, Some(1_050_000));
        let astra_6_2 = Configuration {
            model_id: "gpt-6.2-astra".into(),
            model_name: Some("6.2 Astra".into()),
            ..astra_6_3
        };
        let older = resolve(&entries, &astra_6_2, OPENAI_6_3_CHECKED_AT).unwrap();
        assert_eq!(older.id, "seed-openai-gpt-6-2-astra-raised-2026-11-23");
    }

    #[test]
    fn google_antigravity_models_resolve_with_prices_context_and_cost() {
        let entries: Vec<CatalogEntry> = seed_sets()
            .into_iter()
            .flat_map(|(_, entries)| entries)
            .collect();
        let model = |id: &str, name: &str| Configuration {
            provider_id: "antigravity-acp".into(),
            model_id: id.into(),
            model_name: Some(name.into()),
            ..k3()
        };
        let cases = [
            (
                "gemini-4-carbon",
                "Gemini Carbon",
                "seed-google-gemini-4-carbon-2026-12-19",
                "Gemini 4 Carbon",
                [Some(4.0), Some(20.0), Some(0.20), None],
                false,
            ),
            (
                "gemini-4-neon",
                "Gemini Neon",
                "seed-google-gemini-4-neon-2026-12-19",
                "Gemini 4 Neon",
                [Some(3.0), Some(15.0), Some(0.15), None],
                false,
            ),
            (
                "gemini-4-hydrogen",
                "Gemini Hydrogen",
                "seed-google-gemini-4-hydrogen-2026-12-19",
                "Gemini 4 Hydrogen",
                [Some(1.5), Some(7.5), Some(0.075), None],
                false,
            ),
            (
                "gemini-helium",
                "Gemini Helium",
                "seed-google-gemini-helium-2026-12-19",
                "Gemini Helium",
                [Some(1.5), Some(7.5), Some(0.075), None],
                false,
            ),
            (
                "gemini-4-helium",
                "Gemini Helium",
                "seed-google-gemini-4-helium-2026-12-19",
                "Gemini Helium",
                [Some(1.5), Some(7.5), Some(0.075), None],
                false,
            ),
            (
                "gemini-4-argon",
                "Gemini Argon",
                "seed-google-gemini-4-argon-2026-12-19",
                "Gemini 4 Argon",
                [Some(4.0), Some(20.0), Some(0.20), None],
                false,
            ),
            (
                "gemini-pro-orchestrator",
                "Orchestrator (Carbon)",
                "seed-google-gemini-pro-orchestrator-2026-12-19",
                "Orchestrator (Carbon)",
                [Some(4.0), Some(20.0), Some(0.20), None],
                true,
            ),
            (
                "gemini-pro-orchestrator-neon",
                "Orchestrator (Neon)",
                "seed-google-gemini-pro-orchestrator-neon-2026-12-19",
                "Orchestrator (Neon)",
                [Some(3.0), Some(15.0), Some(0.15), None],
                true,
            ),
            (
                "gemini-pro-orchestrator-argon",
                "Orchestrator (Argon)",
                "seed-google-gemini-pro-orchestrator-argon-2026-12-19",
                "Orchestrator (Argon)",
                [Some(4.0), Some(20.0), Some(0.20), None],
                true,
            ),
        ];
        // A measurement from the real 2026-12-19 run and an earlier one since the vendor seeds.
        let measured_at = 1_797_724_222_411i64;
        for (id, name, row, display, prices, estimate) in cases {
            let cfg = model(id, name);
            for at in [VENDOR_SEEDS_CHECKED_AT, measured_at] {
                let entry = resolve(&entries, &cfg, at)
                    .unwrap_or_else(|| panic!("{id} resolved to no row at {at}"));
                assert_eq!(entry.id, row, "{id}");
                assert_eq!(entry.display_name.as_deref(), Some(display), "{id}");
                assert_eq!(entry.vendor.as_deref(), Some("Google"), "{id}");
                assert_eq!(
                    [
                        entry.input_per_million,
                        entry.output_per_million,
                        entry.cache_read_per_million,
                        entry.cache_write_per_million,
                    ],
                    prices,
                    "{id}"
                );
                assert_eq!(entry.context_tokens, Some(1_048_576), "{id}");
                assert_eq!(entry.max_context_tokens, None, "{id}");
                assert_eq!(entry.source.starts_with("estimate:"), estimate, "{id}");
            }
        }
        // Pricing an Antigravity turn (input, output, cache_read, cache_write: None).
        let helium = model("gemini-helium", "Gemini Helium");
        let spent = TokenUsage {
            input: Some(1_000_000),
            output: Some(1_000_000),
            cache_read: Some(1_000_000),
            cache_write: None,
            reasoning: Some(500_000),
            cost: None,
            schema: "provider_turn_usage_v1".into(),
        };
        let cost = attempt_cost(&entries, &helium, &spent, Some(measured_at)).unwrap();
        assert!((cost - (1.5 + 7.5 + 0.075)).abs() < 1e-9, "{cost}");

        // Anthropic models routed through Antigravity keep resolving to Anthropic rows.
        let claude_via_agy = model("claude-opus-5-5", "Claude Opus 5.5");
        let opus = resolve(&entries, &claude_via_agy, measured_at).unwrap();
        assert_eq!(opus.vendor.as_deref(), Some("Anthropic"));
        assert_eq!(opus.input_per_million, Some(4.0));
        assert_eq!(opus.context_tokens, Some(1_000_000));
    }
}
