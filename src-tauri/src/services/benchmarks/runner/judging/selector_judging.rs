//! A selector measurement reserves exactly one published panel per answer.
//! Plan admission and later dispatches use the same eligibility checks.
use super::super::engine::{measured_again_by_itself, reached_provider, retry_after_turn};
use super::*;
use crate::services::benchmarks::{data_use::DataUse, owed, store::EvidenceHold, Restart};
use std::collections::{HashMap, HashSet};

fn invalid(reason: impl Into<String>) -> BenchmarkError {
    BenchmarkError::new("invalid_judge_panel", reason)
}

fn panel(draft: &BenchmarkDraft, candidates: &[&Configuration]) -> Result<Vec<Configuration>> {
    let seats =
        frozen::frozen(draft, candidates)?.ok_or_else(|| invalid("Missing frozen panel"))?;
    if !balanced(draft, &seats) {
        return Err(invalid(
            "A frozen panel needs two judges who did not author the case",
        ));
    }
    let issues = validate_judge_input(draft);
    if !issues.is_empty() {
        return Err(invalid(issues.join("; ")));
    }
    Ok(seats)
}

/// A stale proof can arrive as a refusal of the listing, an unavailable
/// model in it, or a refusal of the final readiness check.
async fn check_listing<'a>(
    backend: &dyn ExecutionBackend,
    judge: &'a Configuration,
    account: &'a str,
    listings: &mut HashMap<(&'a str, &'a str), Vec<InventoryModel>>,
) -> Result<()> {
    let provider = judge.provider_id.as_str();
    let key = (provider, account);
    if let std::collections::hash_map::Entry::Vacant(entry) = listings.entry(key) {
        entry.insert(backend.inventory(provider, Some(account), false).await?);
    }
    let rows = &listings[&key];
    if !rows.iter().any(|row| frozen::offered(judge, row)) {
        for row in rows.iter().filter(|row| {
            !row.available
                && row.configuration.model_id == judge.model_id
                && row.configuration.execution_profile == judge.execution_profile
        }) {
            if let Some(reason) = &row.reason {
                let error = BenchmarkError::new("capability_missing", reason);
                if stale_policy_check(&error) {
                    return Err(error);
                }
            }
        }
        return Err(invalid(format!(
            "Frozen judge {} is unavailable at its published settings and runtime",
            judge.model_id
        )));
    }
    backend
        .readiness_for_budget(judge, JUDGE_TIMEOUT_SECONDS)
        .await
}

/// Never send a candidate to a panel with a missing or stale seat. Reuse
/// inventory within this decision only, never across a pause or a retry.
async fn available(
    backend: &dyn ExecutionBackend,
    store: &Store,
    seats: &[Configuration],
    run_id: Option<&str>,
) -> Result<()> {
    if seats.is_empty() {
        return Ok(());
    }
    let rules = DataUse::load(&store.root).await;
    let mut listings = HashMap::new();
    let mut renewed = HashSet::new();
    let mut wait = None;
    for judge in seats {
        let provider = judge.provider_id.as_str();
        if judge.fast_mode == Some(true) {
            return Err(invalid("Frozen measurements cannot use fast mode"));
        }
        if matches!(provider, "zai-acp" | "kimi-acp") {
            return Err(invalid("GLM and Kimi cannot judge selector measurements"));
        }
        if let Some(reason) = rules.judge_refusal(provider) {
            return Err(invalid(reason));
        }
        let account = judge
            .account_id
            .as_deref()
            .ok_or_else(|| invalid("Missing judge account"))?;
        match backend
            .judge_account(provider, account, &judge.model_id)
            .await
        {
            Ok(true) => {}
            Ok(false) => {
                return Err(invalid(format!(
                    "Frozen judge {} needs its enabled, signed-in account",
                    judge.model_id
                )));
            }
            Err(error) if error.code == JUDGE_QUOTA_WAIT => {
                wait.get_or_insert(error);
                continue;
            }
            Err(error) => return Err(error),
        }
        if let Some(until) = run_id.and_then(|id| exhausted_until(id, account)) {
            wait.get_or_insert_with(|| judge_quota_wait(Some(until)));
            continue;
        }
        if let Err(error) = check_listing(backend, judge, account, &mut listings).await {
            if run_id.is_none() || !stale_policy_check(&error) || !renewed.insert(provider) {
                return Err(error);
            }
            // Resume renews candidate proofs separately. A pinned judge may
            // be the only user of this provider. Never adopt a changed pin.
            backend.renew_stale_policy_check(provider).await?;
            listings.retain(|(listed, _), _| *listed != provider);
            check_listing(backend, judge, account, &mut listings).await?;
        }
    }
    wait.map_or(Ok(()), Err)
}

pub(super) fn reserved(
    request: &RunRequest,
    attempt: &Attempt,
    version: &BenchmarkVersion,
) -> bool {
    request.version_ids.contains(&attempt.version_id)
        && version.id == attempt.version_id
        && attempt.repetition < request.repetitions
        && request.configurations.iter().any(|c| {
            c.id == attempt.configuration.id
                && analysis::leaderboard_key(c) == analysis::leaderboard_key(&attempt.configuration)
                && owed(request, version, c)
        })
}

impl BenchmarkService {
    /// Validation is read-only, also when an extension has not committed yet.
    /// Plan errors refuse admission. A damaged receipt withholds just that
    /// attempt when the caller actually restarts the run.
    pub(in crate::services::benchmarks) async fn check_selector_plan(
        &self,
        request: &RunRequest,
        versions: &[BenchmarkVersion],
        previous: Option<&BenchmarkRun>,
    ) -> Result<HashMap<String, BenchmarkError>> {
        let mut held = HashMap::new();
        request.check_judge_policy()?;
        if request.judge_policy.is_none() {
            return Ok(held);
        }
        let mut due = Vec::new();
        let mut added = Vec::new();
        let mut visual = false;
        for version in versions
            .iter()
            .filter(|v| request.uses_selector_panel(&v.manifest))
        {
            request.require_dispatch_admission(now())?;
            if previous.is_some() {
                self.store
                    .require_current_versions(std::slice::from_ref(&version.id))
                    .await?;
            }
            let draft = &version.manifest;
            let candidates: Vec<_> = request
                .configurations
                .iter()
                .filter(|c| owed(request, version, c))
                .collect();
            let seats = panel(draft, &candidates)?;
            let mut needed: Vec<&Configuration> = Vec::new();
            for candidate in candidates {
                let mut existing = false;
                if let Some(run) = previous {
                    for attempt in run.attempts.iter().filter(|a| {
                        a.version_id == version.id
                            && a.configuration.id == candidate.id
                            && !analysis::is_superseded(a)
                    }) {
                        existing = true;
                        if matches!(attempt.outcome.as_deref(), Some("excluded" | "unsupported")) {
                            continue;
                        }
                        match remaining(attempt, draft, &seats) {
                            Ok(missing) => needed.extend(missing),
                            Err(error) => {
                                held.insert(attempt.id.clone(), error);
                            }
                        }
                    }
                }
                if !existing {
                    visual |= !text_judged(draft);
                    for seat in &seats {
                        if !added.contains(seat) {
                            added.push(seat.clone());
                        }
                    }
                }
            }
            visual |= !needed.is_empty() && !text_judged(draft);
            for seat in needed {
                if !due.contains(seat) {
                    due.push(seat.clone());
                }
            }
        }
        if visual {
            crate::services::benchmarks::worker::ready_for_attempt().await?;
        }
        let run_id = previous.map(|r| r.id.as_str());
        // New cells pass Start's checks. Existing cells can wait separately
        // for their own judges while the rest of the run continues.
        available(self.backend.as_ref(), &self.store, &added, run_id).await?;
        due.retain(|seat| !added.contains(seat));
        if let Err(error) = available(self.backend.as_ref(), &self.store, &due, run_id).await {
            if error.code != JUDGE_QUOTA_WAIT {
                return Err(error);
            }
        }
        request.require_dispatch_admission(now())?;
        Ok(held)
    }

    pub(in crate::services::benchmarks) async fn check_selector_dispatch(
        &self,
        run: &BenchmarkRun,
        attempt: &Attempt,
        version: &BenchmarkVersion,
        budget: Option<&std::result::Result<bool, String>>,
    ) -> Result<()> {
        run.request.require_dispatch_admission(now())?;
        if attempt.configuration.fast_mode == Some(true) {
            return Err(BenchmarkError::new(
                "validation",
                "Benchmarks cannot dispatch fast mode",
            ));
        }
        if let Some(Err(message)) = budget {
            return Err(BenchmarkError::new("validation", message.clone()));
        }
        if matches!(budget, Some(Ok(false)))
            || self.planned_executions(&run.request).await? > run.request.max_executions as usize
        {
            return Err(BenchmarkError::new(
                "validation",
                "The saved execution budget is insufficient",
            ));
        }
        if !run.request.uses_selector_panel(&version.manifest) {
            return Ok(());
        }
        self.store.require_unheld(&attempt.id).await?;
        if budget.is_none() || !reserved(&run.request, attempt, version) {
            return Err(invalid(
                "The plan does not reserve this candidate and its frozen judges",
            ));
        }
        self.store
            .require_current_versions(std::slice::from_ref(&version.id))
            .await?;
        let seats = panel(&version.manifest, &[&attempt.configuration])?;
        let checked = available(self.backend.as_ref(), &self.store, &seats, Some(&run.id)).await;
        run.request.require_dispatch_admission(now())?;
        checked
    }

    /// Called under the run's restart lock. An extension can still overlap
    /// a live judge, so only settle unchanged receipts under their own lock.
    pub(in crate::services::benchmarks) async fn selector_restart_holds(
        &self,
        run: &BenchmarkRun,
        versions: &[BenchmarkVersion],
        restart: Restart,
    ) -> Result<HashSet<String>> {
        let automatic = restart == Restart::Automatic;
        let mut errors = self
            .check_selector_plan(&run.request, versions, Some(run))
            .await?;
        let frozen: HashMap<_, _> = versions
            .iter()
            .filter(|v| run.request.uses_selector_panel(&v.manifest))
            .map(|v| (&v.id, v))
            .collect();
        let mut skip = HashSet::new();
        for summary in &run.attempts {
            let Some(version) = frozen.get(&summary.version_id) else {
                continue;
            };
            let error = errors.remove(&summary.id);
            let failed = summary.phase == "terminal"
                && summary.outcome.as_deref() == Some("infrastructure_failure");
            let needs_answer = matches!(
                summary.outcome.as_deref(),
                Some("pending_review" | "evaluation_error" | "completed")
            ) && analysis::score(summary).is_none();
            // A settled panel can still owe seal verification after a
            // failed Rescore. Only Resume may release that hold.
            let settled = error.is_none() && !needs_answer && !failed;
            if settled && (restart != Restart::Resume || analysis::score(summary).is_none()) {
                continue;
            }
            skip.insert(summary.id.clone());
            if !matches!(
                summary.phase.as_str(),
                "terminal" | AWAITING_JUDGES | "pending"
            ) {
                continue;
            }
            let lock = crate::services::benchmarks::evaluation_lock(&summary.id);
            let Ok(_guard) = lock.try_lock() else {
                continue;
            };
            let durable = self.store.evidence_hold(&summary.id).await?;
            if settled && durable.is_none() {
                skip.remove(&summary.id);
                continue;
            }
            let mut saved = self.store.attempt(&summary.id).await?;
            if saved.phase != summary.phase
                || saved.outcome != summary.outcome
                || saved.evidence_hash != summary.evidence_hash
                || serde_json::to_value(&saved.evaluations)?
                    != serde_json::to_value(&summary.evaluations)?
            {
                continue;
            }
            let held = durable.or_else(|| legacy_hold(&saved));
            let waiting = held == Some(EvidenceHold::Seal);
            if held == Some(EvidenceHold::Review) || (waiting && restart != Restart::Resume) {
                continue;
            }
            if evidence_wait(&saved) {
                // Only the local copy loses the wait until verification
                // succeeds. The original reason drives the retry policy.
                saved.reason = saved
                    .reason
                    .as_deref()
                    .and_then(|r| r.strip_prefix(EVIDENCE_WAIT))
                    .filter(|r| !r.is_empty())
                    .map(str::to_owned);
            }
            // Exhausted chains need neither a seal read nor another count
            // against this sitting's provider streak. Keep them out of the
            // generic replacement pass until an explicit Resume.
            if automatic
                && failed
                && error.is_none()
                && !measured_again_by_itself(&run.request, version, &saved, 0)
            {
                continue;
            }
            let missing = saved.output.is_none();
            let checking_answer =
                needs_answer && (error.is_none() || saved.evidence_hash.is_none());
            let checked = match error {
                Some(error) => Err(error),
                None if failed => check_failure(&self.store, &saved).await,
                None => sealed_answer(&self.store, &saved).await.map(|text| {
                    saved.output.get_or_insert(text);
                }),
            };
            if let Err(error) = checked {
                if checking_answer {
                    self.store.hold_for_seal(&saved).await?;
                } else if !waiting && !(automatic && error.code == "evidence_missing") {
                    hold(&mut saved, &error);
                    self.store.save_attempt(&saved).await?;
                }
                // Automatic take-up already backs off and tries again. A
                // manual Resume can still progress the other repetitions.
                if (automatic || !run.request.automatic_retry()) && error.code == "evidence_missing"
                {
                    return Err(error);
                }
                continue;
            }
            if waiting && saved.outcome.as_deref() == Some("pending_review") {
                saved.phase = AWAITING_JUDGES.into();
                saved.wait_until = None;
            }
            if waiting && saved.outcome.as_deref() == Some("completed") {
                saved.phase = "interrupted".into();
                saved.wait_until = None;
            }
            if durable.is_some() {
                self.store.save_verified_attempt(&saved).await?;
            } else if waiting || (needs_answer && missing) {
                self.store.save_attempt(&saved).await?;
            }
            if failed && automatic {
                if retry_after_turn(run, version, &mut saved) {
                    self.measure_again(run, saved).await?;
                } else {
                    self.store.save_attempt(&saved).await?;
                }
            } else {
                skip.remove(&summary.id);
            }
        }
        Ok(skip)
    }
}

pub(in crate::services::benchmarks) const HELD: &str = "Frozen measurement needs review";
pub(in crate::services::benchmarks) const EVIDENCE_WAIT: &str =
    "Frozen evidence unavailable. Restore access and resume. ";

/// Absence of a host id is not a dispatch receipt. Only a new preflight
/// record, still strictly before the durable dispatch boundary, is safe.
pub(in super::super) fn before_dispatch(a: &Attempt) -> bool {
    let Some(times) = &a.phase_times else {
        return false;
    };
    !times.contains_key("dispatchStarted")
        && !times.contains_key("dispatched")
        && a.started_at.is_some()
        && a.host_run_id.is_none()
        && a.output.is_none()
        && a.evidence_hash.is_none()
        && a.evaluations.is_empty()
        && a.workflow_steps.is_empty()
        && a.native_execution_ms.is_none()
        && a.credit_use.is_none()
        && a.event_cursor == 0
        && a.usage == TokenUsage::default()
        && ((times.contains_key("preparationFailed") && !reached_provider(a))
            || (times.contains_key("checkingPanel")
                && a.session_id
                    .as_deref()
                    .is_some_and(|id| !id.trim().is_empty())
                && a.observed.is_some()))
}

/// Run summaries omit the text. A partial stream on a failed turn is
/// evidence, never an answer for the panel. Check its seal before replacing.
pub(in super::super) fn replaceable_failure(a: &Attempt) -> bool {
    if a.phase != "terminal"
        || a.outcome.as_deref() != Some("infrastructure_failure")
        || review_required(a)
        || !a.evaluations.is_empty()
        || !a.workflow_steps.is_empty()
    {
        return false;
    }
    match (&a.host_run_id, &a.evidence_hash) {
        (None, None) => before_dispatch(a),
        (Some(host), Some(hash)) => {
            !host.trim().is_empty()
                && !hash.is_empty()
                && a.session_id
                    .as_deref()
                    .is_some_and(|id| !id.trim().is_empty())
                && a.finished_at.is_some()
        }
        _ => false,
    }
}

pub(in super::super) async fn check_failure(store: &Store, a: &Attempt) -> Result<()> {
    if replaceable_failure(a) {
        if a.evidence_hash.is_none() {
            return Ok(());
        }
        let record = read_receipt(store, a).await?;
        if record["output"].as_str().is_some_and(|text| {
            a.output
                .as_deref()
                .map_or_else(|| text.trim().is_empty(), |saved| saved == text)
        }) && record
            .get("outcome")
            .is_none_or(|v| v == "infrastructure_failure")
        {
            return Ok(());
        }
    }
    Err(BenchmarkError::new(
        "evidence_mismatch",
        "The saved candidate failure does not match a confirmed failed turn.",
    ))
}

async fn read_receipt(store: &Store, a: &Attempt) -> Result<Value> {
    let record = fixtures::read_sealed_record(
        &store.root,
        &a.run_id,
        &a.id,
        a.session_id.as_deref(),
        a.evidence_hash.as_deref().unwrap_or_default(),
    )
    .await?;
    // Older seals carry the host identity in the last native event.
    let events = &record["events"];
    let dispatch = events
        .get("turnEvents")
        .unwrap_or(events)
        .as_array()
        .and_then(|events| events.last())
        .and_then(|event| event.get("terminalDispatch"));
    if (record.get("hostRunId").is_none() && dispatch.is_none())
        || record
            .get("hostRunId")
            .is_some_and(|id| id != &json!(a.host_run_id))
        || dispatch.is_some_and(|d| {
            d["phase"] != "terminal"
                || d["runId"] != json!(a.host_run_id)
                || d["sessionId"] != json!(a.session_id)
        })
        || record["usage"] != json!(a.usage)
        || record["observed"] != json!(a.observed)
    {
        return Err(BenchmarkError::new(
            "evidence_mismatch",
            "The sealed candidate receipt differs from the saved turn.",
        ));
    }
    Ok(record)
}

async fn sealed_answer(store: &Store, a: &Attempt) -> Result<String> {
    let mut record = read_receipt(store, a).await?;
    let Value::String(output) = record["output"].take() else {
        return Err(BenchmarkError::new(
            "evidence_mismatch",
            "The sealed answer is missing.",
        ));
    };
    if a.output.as_deref().is_some_and(|text| text != output)
        || record
            .get("outcome")
            .is_some_and(|v| !v.is_null() && v != "completed")
    {
        return Err(BenchmarkError::new(
            "evidence_mismatch",
            "The answer differs from the sealed text.",
        ));
    }
    Ok(output)
}

/// Validate at each entry into judging, under the evaluation lock. A
/// restored file does not by itself release a previously held attempt.
pub(in crate::services::benchmarks) async fn require_frozen_answer(
    store: &Store,
    attempt: &Attempt,
) -> Result<()> {
    store.require_unheld(&attempt.id).await?;
    if held(attempt) {
        return Err(BenchmarkError::new(
            "evidence_mismatch",
            "Resume the run to verify the frozen evidence before judging.",
        ));
    }
    if let Err(error) = sealed_answer(store, attempt).await {
        store.hold_for_seal(attempt).await?;
        return Err(error);
    }
    if attempt.output.is_none() {
        store.hold_for_seal(attempt).await?;
        return Err(BenchmarkError::new(
            "evidence_missing",
            "Resume the run to restore its sealed answer.",
        ));
    }
    Ok(())
}

fn review_required(attempt: &Attempt) -> bool {
    attempt
        .reason
        .as_deref()
        .is_some_and(|reason| reason.starts_with(HELD))
}

fn evidence_wait(attempt: &Attempt) -> bool {
    attempt
        .reason
        .as_deref()
        .is_some_and(|r| r.starts_with(EVIDENCE_WAIT))
}

pub(in crate::services::benchmarks) fn legacy_hold(attempt: &Attempt) -> Option<EvidenceHold> {
    if review_required(attempt) {
        Some(EvidenceHold::Review)
    } else if evidence_wait(attempt) {
        Some(EvidenceHold::Seal)
    } else {
        None
    }
}

pub(in super::super) fn held(attempt: &Attempt) -> bool {
    legacy_hold(attempt).is_some()
}

pub(in super::super) fn hold(attempt: &mut Attempt, error: &BenchmarkError) {
    if error.code == "evidence_missing" {
        // Preserve the provider's reason for rate and permanent refusals.
        attempt.phase = "terminal".into();
        attempt.reason = Some(format!(
            "{EVIDENCE_WAIT}{}",
            attempt.reason.as_deref().unwrap_or_default()
        ));
        return;
    }
    // An orphan or foreign vote can look scored to an older, generic
    // reader. Keep all receipts but withdraw that outcome from scoring.
    if analysis::score(attempt).is_some() || attempt.phase == "pending" {
        attempt.outcome = Some("evidence_mismatch".into());
    }
    attempt.phase = "terminal".into();
    attempt.wait_until = None;
    attempt.reason = Some(format!("{HELD}: {}", error.message));
}

pub(in super::super) fn check_receipt(attempt: &Attempt, draft: &BenchmarkDraft) -> Result<()> {
    let seats = panel(draft, &[&attempt.configuration])?;
    remaining(attempt, draft, &seats).map(|_| ())
}

/// Completed votes never depend on their judge's current account or quota.
fn remaining<'a>(
    attempt: &Attempt,
    draft: &BenchmarkDraft,
    seats: &'a [Configuration],
) -> Result<Vec<&'a Configuration>> {
    if attempt.outcome.as_deref() == Some("dispatch_uncertain")
        || (attempt.phase == "pending"
            && (attempt.host_run_id.is_some()
                || attempt.session_id.is_some()
                || attempt.started_at.is_some()
                || attempt.evidence_hash.is_some()
                || !attempt.evaluations.is_empty()))
    {
        return Err(BenchmarkError::new(
            "dispatch_uncertain",
            "Candidate dispatch is unresolved. Repeating it could charge twice.",
        ));
    }
    if analysis::score(attempt).is_some() {
        frozen::validate_evidence(draft, attempt, i64::MAX)?;
        checked_batch(attempt, draft, seats, true)?;
        return Ok(Vec::new());
    }
    let saved = saved_batch(attempt, draft, seats)?;
    if review_required(attempt)
        || (matches!(
            attempt.outcome.as_deref(),
            Some("pending_review" | "evaluation_error")
        ) && (attempt.evidence_hash.is_none() || !attempt.workflow_steps.is_empty()))
        || (saved.is_some() && attempt.outcome.as_deref() != Some("pending_review"))
        || (attempt.phase == "terminal"
            && !analysis::is_measured(attempt)
            && attempt.outcome.as_deref() != Some("evaluation_error")
            && !(evidence_wait(attempt) && attempt.outcome.as_deref() == Some("completed"))
            && (attempt.evidence_hash.is_some()
                || (reached_provider(attempt) && !before_dispatch(attempt))
                || attempt.outcome.as_deref() == Some("infrastructure_failure"))
            && !replaceable_failure(attempt))
    {
        return Err(BenchmarkError::new(
            "evidence_mismatch",
            "The saved dispatch cannot be repeated or matched to a sealed answer.",
        ));
    }
    Ok(seats
        .iter()
        .filter(|s| saved.as_ref().is_none_or(|b| !b.asked.contains(s)))
        .collect())
}

/// The candidate session may have waited for preparation since admission.
pub(in super::super) async fn before_prompt(
    backend: &dyn ExecutionBackend,
    store: &Store,
    attempt: &Attempt,
    version: &BenchmarkVersion,
) -> Result<()> {
    let seats = panel(&version.manifest, &[&attempt.configuration])?;
    available(backend, store, &seats, Some(&attempt.run_id)).await?;
    if !matches!(
        ordinary_judging::for_attempt(store, attempt, version).await?,
        JudgeEvidence::SelectorAttempt
    ) {
        return Err(invalid("The frozen run policy changed during preparation"));
    }
    Ok(())
}

pub(super) async fn recover(
    backend: &dyn ExecutionBackend,
    store: &Store,
    attempt: &Attempt,
    draft: &BenchmarkDraft,
) -> Result<Option<OpenBatch>> {
    require_frozen_answer(store, attempt).await?;
    let mut candidates = vec![&attempt.configuration];
    candidates.extend(attempt.observed.as_ref());
    let mut seats = panel(draft, &candidates)?;
    let open = saved_batch(attempt, draft, &seats)?;
    if let Some(open) = &open {
        seats.retain(|judge| !open.asked.contains(judge));
    }
    available(backend, store, &seats, Some(&attempt.run_id)).await?;
    Ok(open)
}

/// Native receipts record the runtime itself. The inventory pin also
/// commits to the model's listing, including its display name at dispatch.
pub(super) fn matches_runtime(judge: &Configuration, runtime: &str, name: Option<&str>) -> bool {
    let model = &judge.model_id;
    let listing =
        json!({"models": [{"modelId": model, "name": name.or(judge.model_name.as_deref())}]});
    judge.inventory_revision.as_deref() == Some(&text_inventory_revision(runtime, &listing, model))
}

pub(super) fn receipt_runtime_matches(
    draft: &BenchmarkDraft,
    judge: &Configuration,
    receipt: &Value,
) -> bool {
    let Some(runtime) = receipt.get("runtimeRevision") else {
        return !text_judged(draft);
    };
    runtime.as_str().is_some_and(|revision| {
        Some(revision) == judge.inventory_revision.as_deref()
            || matches_runtime(judge, revision, receipt["runtimeModelName"].as_str())
    })
}

/// A partial frozen batch has no replacement path. Even a manual rescore
/// must finish that batch or refuse, never buy a second set of votes.
pub(super) fn saved_batch(
    attempt: &Attempt,
    draft: &BenchmarkDraft,
    seats: &[Configuration],
) -> Result<Option<OpenBatch>> {
    checked_batch(attempt, draft, seats, false)
}

fn checked_batch(
    attempt: &Attempt,
    draft: &BenchmarkDraft,
    seats: &[Configuration],
    complete: bool,
) -> Result<Option<OpenBatch>> {
    let mismatch = || {
        BenchmarkError::new(
            "evidence_mismatch",
            "Saved votes cannot continue this frozen panel. No judge was asked.",
        )
    };
    let mut markers = attempt
        .evaluations
        .iter()
        .filter(|e| e.provenance == "render");
    let marker = markers.next();
    if markers.next().is_some()
        || attempt.evaluations.iter().any(|e| {
            !matches!(
                e.provenance.as_str(),
                "objective" | "render" | "judge" | "judge_failure"
            ) || e.evaluator_revision != draft.evaluator.revision
                || (e.provenance == "objective"
                    && (e.judge.is_some()
                        || e.usage.is_some()
                        || e.details.as_ref().is_some_and(|d| {
                            d.get("requestKey").is_some()
                                || d.get("sessionId").is_some()
                                || d.get("judgeBatchId").is_some()
                        })))
        })
    {
        return Err(mismatch());
    }
    let Some(marker) = marker else {
        if attempt
            .evaluations
            .iter()
            .any(|e| matches!(e.provenance.as_str(), "judge" | "judge_failure"))
            || attempt.outcome.as_deref() == Some("judged")
        {
            return Err(mismatch());
        }
        return Ok(None);
    };
    motion::check_saved(attempt, draft)?;
    let details = marker.details.as_ref().ok_or_else(mismatch)?;
    let mut expected = judge_protocol(draft, seats);
    let prompt = expected["prompt"].as_str().ok_or_else(mismatch)?;
    let renderer = expected["renderer"].as_str().ok_or_else(mismatch)?;
    let hash = sampled_protocol_hash(seats, prompt, renderer, None, 1);
    if !text_judged(draft) {
        let installed = details["protocol"]["installedRendererRevision"]
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or_else(mismatch)?;
        expected["installedRendererRevision"] = json!(installed);
    }
    let batch = details["judgeBatchId"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(mismatch)?;
    if marker.verdict != "rendered"
        || marker.score.is_some()
        || marker.usage.is_some()
        || marker.judge.is_some()
        || details["protocol"] != expected
        || details["protocolHash"] != motion::protocol_hash(hash, attempt.motion_scoring.as_deref())
        || details.get("judgeRecovery").is_some()
        || details["expectedJudges"] != seats.len()
    {
        return Err(mismatch());
    }
    let mut sessions = HashSet::new();
    let mut votes = HashSet::new();
    for e in attempt
        .evaluations
        .iter()
        .filter(|e| matches!(e.provenance.as_str(), "judge" | "judge_failure"))
    {
        let receipt = e.details.as_ref().ok_or_else(mismatch)?;
        let seat = seats
            .iter()
            .position(|s| Some(s) == e.judge.as_ref())
            .ok_or_else(mismatch)?;
        if receipt["judgeBatchId"] != batch
            || votes.contains(&seat)
            || receipt["usageComplete"] != true
            || ordinary_judging::is_copy(e)
            || receipt.get("sessionId").is_some_and(|id| {
                id.as_str()
                    .is_none_or(|id| id.trim().is_empty() || !sessions.insert(id))
            })
        {
            return Err(mismatch());
        }
        if e.provenance == "judge_failure" {
            if e.usage.is_some()
                || receipt.get("requestKey").is_some()
                || receipt.get("dispatched").is_some_and(|v| v != false)
                || (receipt.get("sessionId").is_some() && receipt["dispatched"] != false)
                || !receipt["providerError"].is_null()
                || !e.artifacts.is_empty()
            {
                return Err(mismatch());
            }
        } else if !valid_vote(e)
            || e.verdict != "judged"
            || !receipt["sessionId"].is_string()
            || !receipt_runtime_matches(draft, &seats[seat], receipt)
            || !receipt["requestKey"].as_str().is_some_and(|key| {
                key.starts_with(&format!("benchmark:{}:judge:{batch}:", attempt.id))
            })
        {
            return Err(mismatch());
        } else {
            votes.insert(seat);
        }
    }
    if complete {
        return (votes.len() == seats.len())
            .then_some(None)
            .ok_or_else(mismatch);
    }
    let open = open_batch_matching(&attempt.evaluations, |_| true).ok_or_else(mismatch)?;
    if open.asked.len() != votes.len() {
        return Err(mismatch());
    }
    Ok(Some(open))
}

#[tokio::test]
async fn selector_judges_cannot_be_enabled_by_a_data_use_override() {
    let (dir, service, backend) = crate::services::benchmarks::runner::tests::setup().await;
    tokio::fs::write(
        service.store.root.join("settings.json"),
        json!({"providerDataUse":{
            "zai-acp":{"trainsOnSubmissions":false},"kimi-acp":{"trainsOnSubmissions":false}
        }})
        .to_string(),
    )
    .await
    .unwrap();
    for provider in ["zai-acp", "kimi-acp"] {
        let rows = backend
            .inventory(provider, Some("invented-account"), false)
            .await
            .unwrap();
        let judge = &rows[0].configuration;
        let refusal = available(
            backend.as_ref(),
            &service.store,
            std::slice::from_ref(judge),
            None,
        )
        .await
        .unwrap_err();
        assert!(refusal
            .message
            .contains("cannot judge selector measurements"));
    }
    dir.close().await;
}
