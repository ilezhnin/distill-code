//! What the app reads: the change notice, the page data and the reports kept
//! from it.
use super::*;
use serde::{de::DeserializeOwned, Serialize};
use std::time::Duration;

/// How often the leaderboard is brought up to date while no view asks for it
/// and what was counted is written for the next start, and how long after a
/// start the first time comes: what the app starts with goes first.
const LEADERBOARD_EVERY: Duration = Duration::from_secs(300);
const LEADERBOARD_AFTER_START: Duration = Duration::from_secs(60);

/// The reports the store keeps, by name.
const CASE_STATS: &str = "case-stats";
/// The leaderboard without the scores of panels that carry a mark in `hidden`.
fn leaderboard_name(hidden: &[String]) -> String {
    let mut parts: Vec<&str> = hidden.iter().map(String::as_str).collect();
    parts.sort_unstable();
    parts.insert(0, "leaderboard");
    parts.join("\u{1f}")
}
/// The selector against fixed models, by everything the `queries` ask.
fn harness_name(queries: &[selector::HarnessQuery]) -> Result<String> {
    let asked = fixtures::hash(&serde_json::to_vec(queries)?);
    Ok(format!("selector-harness\u{1f}{asked}"))
}
/// The leaderboard as a view lists it: no evidence behind any row.
fn listed(mut report: LeaderboardReport) -> LeaderboardReport {
    for model in &mut report.models {
        model.row.leave_out_evidence();
    }
    report
}

impl BenchmarkService {
    pub async fn changed(&self) {
        notify_changed(&self.store, self.app.as_ref()).await;
    }

    /// The leaderboard as it was last counted, whatever was saved since: what
    /// Benchmarks opens with. None until it was counted once.
    pub async fn stored_leaderboard(&self, hidden: &[String]) -> Result<Option<LeaderboardReport>> {
        let report = self.store.last_report(&leaderboard_name(hidden)).await?;
        Ok(report.map(listed))
    }

    /// The leaderboard of the ledger as it stands.
    pub async fn leaderboard(&self, hidden: Vec<String>) -> Result<LeaderboardReport> {
        let name = leaderboard_name(&hidden);
        let report = self
            .report(&name, move |data| {
                let mut report = analysis::leaderboard(
                    data,
                    &ResultQuery {
                        // Ranks and places need every row; this is the most
                        // the leaderboard returns.
                        limit: Some(500),
                        exclude_judge_flags: Some(hidden),
                        ..Default::default()
                    },
                );
                // An opened model is measured by its own cells, never by one
                // configuration's.
                for row in &mut report.rows {
                    row.leave_out_evidence();
                }
                Ok(report)
            })
            .await?;
        Ok(listed(report))
    }

    /// The row of the model `key` with the attempts and cases behind it, from
    /// the leaderboard as it was last counted. None for a model it does not
    /// name.
    pub async fn leaderboard_row(
        &self,
        hidden: &[String],
        key: &str,
    ) -> Result<Option<LeaderboardRow>> {
        let report: Option<LeaderboardReport> =
            self.store.last_report(&leaderboard_name(hidden)).await?;
        Ok(report
            .and_then(|report| report.models.into_iter().find(|model| model.key == key))
            .map(|model| model.row))
    }

    /// The tests' statistics as they were last counted, whatever was saved
    /// since. None until they were counted once.
    pub async fn stored_case_stats(&self) -> Result<Option<Vec<CaseStats>>> {
        self.store.last_report(CASE_STATS).await
    }

    /// The tests' statistics over the ledger as it stands.
    pub async fn case_stats(&self) -> Result<Vec<CaseStats>> {
        self.report(CASE_STATS, |data| Ok(analysis::case_tracker(data)))
            .await
    }

    /// The selector against fixed models as it was last counted for these
    /// `queries`, whatever was saved since. None until it was counted once.
    pub async fn stored_selector_harness(
        &self,
        queries: &[selector::HarnessQuery],
    ) -> Result<Option<Vec<selector::HarnessReport>>> {
        self.store.last_report(&harness_name(queries)?).await
    }

    /// The selector against fixed models on the class of each query, over the
    /// ledger as it stands.
    pub async fn selector_harness(
        &self,
        queries: Vec<selector::HarnessQuery>,
    ) -> Result<Vec<selector::HarnessReport>> {
        self.report(&harness_name(&queries)?, move |data| {
            queries
                .iter()
                .map(|query| selector::harness(data, query))
                .collect()
        })
        .await
    }

    /// The report `name` of the ledger as it stands: the kept one while
    /// nothing was committed since it was computed, else computed and kept.
    async fn report<T>(
        &self,
        name: &str,
        compute: impl FnOnce(&QueryData) -> Result<T> + Send + 'static,
    ) -> Result<T>
    where
        T: Clone + Serialize + DeserializeOwned + Send + Sync + 'static,
    {
        let report = self
            .queries
            .share(name, || async move {
                if let Some(report) = self.store.current_report(name).await? {
                    return Ok(report);
                }
                // Read first: what is committed while the ledger loads may be
                // missing from the report, so it must count as newer.
                let seen = self.store.newest_event().await?;
                let data = self.query_data().await?;
                let (store, name) = (self.store.clone(), name.to_owned());
                tokio::task::spawn_blocking(move || {
                    let report = compute(&data)?;
                    store.keep_report(&name, seen, &report)?;
                    Ok(report)
                })
                .await
                .map_err(|error| BenchmarkError::new("infrastructure_failure", error.to_string()))?
            })
            .await?;
        Ok(Arc::unwrap_or_clone(report))
    }

    /// Keeps the leaderboard close to the ledger while no view asks for it,
    /// and what was counted in the database, so Benchmarks opens on recent
    /// results, after a start too.
    pub(in super::super) async fn keep_leaderboard(self: Arc<Self>) {
        tokio::time::sleep(LEADERBOARD_AFTER_START).await;
        loop {
            let counted = self.leaderboard(Vec::new()).await.map(drop);
            // What a view asked for is written whether or not this count
            // worked.
            let written = self.store.write_reports().await;
            for error in [counted, written].into_iter().filter_map(Result::err) {
                log::warn!(
                    "[benchmarks] the leaderboard was not brought up to date: {}",
                    error.message
                );
            }
            tokio::time::sleep(LEADERBOARD_EVERY).await;
        }
    }

    /// What every analysis reads. Views asking at once share one load, and
    /// none overlaps another (see [`flights::Flights`]).
    pub async fn query_data(&self) -> Result<Arc<QueryData>> {
        self.queries
            .share("query-data", || self.load_query_data())
            .await
    }

    pub(in super::super) async fn load_query_data(&self) -> Result<QueryData> {
        // Analyses read a definition's archive state only; its draft stays in
        // the store, and published manifests come parsed from the store.
        let definitions = self.store.definition_states().await?;
        let versions = self.store.all_versions().await?;
        let mut runs = self.store.all_runs().await?;
        // A mixed-worker trajectory is not a measurement of its root column
        // or of any one of its workers. Raw run/attempt views retain it.
        runs.retain(|run| run.request.workflow_policy.is_none());
        // A cost the provider left out is its tokens at the list prices of the
        // day, so every board and the model page price every provider alike.
        let catalog = self.store.catalog_entries().await?;
        for attempt in runs.iter_mut().flat_map(|run| run.attempts.iter_mut()) {
            attempt.usage.cost = model_catalog::attempt_cost(
                &catalog,
                &attempt.configuration,
                &attempt.usage,
                attempt.finished_at.or(attempt.started_at),
            );
        }
        // Cells of a version an evaluator-only republication replaced are the
        // carrying version's cells in every analysis; the store keeps them
        // where they ran.
        let carried = analysis::carried_versions(&versions);
        if !carried.is_empty() {
            for run in &mut runs {
                for id in &mut run.request.version_ids {
                    if let Some(to) = carried.get(id) {
                        id.clone_from(to);
                    }
                }
                let mut seen = BTreeSet::new();
                run.request.version_ids.retain(|id| seen.insert(id.clone()));
                for attempt in &mut run.attempts {
                    if let Some(to) = carried.get(&attempt.version_id) {
                        attempt.carried_from =
                            Some(std::mem::replace(&mut attempt.version_id, to.clone()));
                    }
                }
            }
        }
        let attempts = runs.iter().flat_map(|r| r.attempts.clone()).collect();
        let releases = self.store.releases().await?;
        // Every analysis reads this data, so a measurement of an unknown
        // effort is left out of all of them alike, and an attempt its event
        // record stopped is unscored in all of them alike; the store keeps
        // both as they settled.
        Ok(evidence::with_answer_caps(effort::with_known_effort(
            QueryData {
                releases,
                definitions,
                versions,
                runs,
                attempts,
                required_repetitions: analysis::REQUIRED_REPETITIONS,
            },
        )))
    }
}
