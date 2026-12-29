//! Going on, once the app has started again, with the runs the app itself
//! stopped: parked for its close, or running when its process ended.
//!
//! Neither stop is the operator's word, yet such a run stood until a Resume,
//! mostly a whole night for a restart in the evening. The app takes it up as a
//! Resume would, with three differences: it adopts no updated runtime, it asks
//! no account again that waits for its limit, and it leaves to the operator a
//! run whose rules allow no second try. Which runs these are, the store keeps
//! (`ledger/store/app_stops.rs`); a run the operator paused is none of them.
use super::control::cells_lock;
use super::*;
use std::time::{Duration, Instant};

/// How often a stopped run is looked at while the tries its stop cut off
/// still settle.
const LOOKS_EVERY: Duration = if cfg!(test) {
    Duration::from_millis(10)
} else {
    Duration::from_secs(5)
};
/// The pause after a failed try, doubled after each: right after a start the
/// sandbox, a CLI or the network may not answer yet.
const FIRST_PAUSE: Duration = if cfg!(test) {
    Duration::from_millis(10)
} else {
    Duration::from_secs(30)
};
/// Failed tries before a run is left stopped, about half an hour in all. The
/// next start of the app tries it again.
const TRIES: u32 = 7;

/// What became of one look at a run the app had stopped.
#[derive(Debug, PartialEq, Eq)]
pub(in super::super) enum Look {
    /// The run goes on.
    TakenUp,
    /// The run is the operator's: why the app does not take it up.
    Left(&'static str),
    /// Tries its stop cut off have yet to settle.
    Settles,
}

impl BenchmarkService {
    /// Takes up every run the app had stopped before this start, each as soon
    /// as it may go on.
    pub(in super::super) async fn take_up_app_stopped_runs(self: Arc<Self>) {
        let mut stopped: Vec<(String, u32, Instant)> = match self.store.app_stopped_runs().await {
            Ok(runs) => runs.into_iter().map(|id| (id, 0, Instant::now())).collect(),
            Err(error) => {
                log::warn!(
                    "[benchmarks] the runs the app stopped cannot be read and wait for a Resume: {}",
                    error.message
                );
                return;
            }
        };
        while !stopped.is_empty() && !self.store.closing() {
            let mut waiting = Vec::new();
            for (id, tries, due) in stopped {
                if due > Instant::now() {
                    waiting.push((id, tries, due));
                    continue;
                }
                match self.take_up(&id).await {
                    Ok(Look::TakenUp) => {
                        log::info!("[benchmarks] run {id} goes on: only the app had stopped it");
                    }
                    Ok(Look::Left(why)) => {
                        log::info!("[benchmarks] run {id} is not taken up: {why}");
                    }
                    Ok(Look::Settles) => waiting.push((id, tries, due)),
                    Err(error) if tries + 1 < TRIES => {
                        log::info!("[benchmarks] run {id} cannot go on yet: {}", error.message);
                        waiting.push((
                            id,
                            tries + 1,
                            Instant::now() + FIRST_PAUSE * 2_u32.pow(tries),
                        ));
                    }
                    Err(error) => {
                        log::warn!(
                            "[benchmarks] run {id} waits for a Resume or the app's next start: {}",
                            error.message
                        );
                        if let Err(error) = self.store.window_runs_on(&id).await {
                            log::warn!(
                                "[benchmarks] run {id} keeps its window as it was: {}",
                                error.message
                            );
                        }
                    }
                }
            }
            stopped = waiting;
            if !stopped.is_empty() {
                tokio::time::sleep(LOOKS_EVERY).await;
            }
        }
    }

    /// One look at a run the app had stopped, which goes on if it may.
    pub(in super::super) async fn take_up(&self, id: &str) -> Result<Look> {
        const MOVED: Look = Look::Left("the operator moved it first");
        const CLOSING: Look = Look::Left("the app closes; its next start takes it up");
        if !self.store.stopped_by_app(id).await? {
            return Ok(MOVED);
        }
        // A lost try is measured again only once it has settled as lost.
        if self.store.settles_what_was_cut_off(id).await? {
            return Ok(Look::Settles);
        }
        let run = self.store.run(id).await?;
        if let Some(why) = self.kept_for_operator(&run).await? {
            self.store.leave_to_operator(id).await?;
            return Ok(Look::Left(why));
        }
        let cells = cells_lock(id);
        let _one_at_a_time = cells.lock().await;
        // The operator may have moved the run while its runtime was checked.
        if !self.store.stopped_by_app(id).await? {
            return Ok(MOVED);
        }
        if self.store.closing() {
            return Ok(CLOSING);
        }
        let run = self.store.run(id).await?;
        runner::keep_usage_waits(&self.store, &run).await?;
        self.restart_after_stop(&run, true).await?;
        if !self.store.take_up_run(id).await? {
            return Ok(MOVED);
        }
        // A close that began meanwhile may have listed what runs before this
        // run did.
        if self.store.closing() {
            self.store.park_run(id).await?;
            return Ok(CLOSING);
        }
        self.wake.notify_one();
        self.changed().await;
        Ok(Look::TakenUp)
    }

    /// Why a run the app stopped goes on only by the operator's Resume, if it
    /// does.
    async fn kept_for_operator(&self, run: &BenchmarkRun) -> Result<Option<&'static str>> {
        if !matches!(run.state.as_str(), "paused" | "needs_attention") {
            return Ok(Some("it is no longer stopped"));
        }
        if run.baked_at.is_some() || now() >= analysis::window_closes(run) {
            return Ok(Some("its time to be measured is over"));
        }
        if !run.request.automatic_retry() || run.request.require_dispatch_admission(now()).is_err()
        {
            return Ok(Some("its own limits allow no further try"));
        }
        if run.request.workflow_policy.is_some()
            || self
                .store
                .workflow_campaign_owns(&run.request.request_key)
                .await?
        {
            return Ok(Some(
                "a workflow comparison goes on only by its own control",
            ));
        }
        let versions = &run.request.version_ids;
        let counted = self.store.counted_versions(versions).await?;
        if versions.iter().any(|id| !counted.contains_key(id)) {
            return Ok(Some("a test it holds is excluded from all results"));
        }
        let updated = self
            .renewing_stale_checks(run, || self.updated_runtimes(run, false))
            .await?;
        Ok((!updated.is_empty())
            .then_some("the benchmark runtime was updated, which only a Resume adopts"))
    }
}

#[cfg(test)]
mod tests {
    use super::super::planning::tests::{republished, service};
    use super::*;

    #[tokio::test]
    async fn the_app_never_takes_up_a_run_with_an_excluded_test() {
        for carried in [false, true] {
            let (directory, s, request) = service().await;
            let run = s.start_run(request).await.unwrap();
            // The process ended with the run under way.
            s.store.recover().await.unwrap();
            let mut excluded = run.request.version_ids[0].clone();
            if carried {
                excluded = republished(&s, &excluded, "revision-2").await.unwrap().id;
            }
            s.store.exclude_version(&excluded).await;
            let before = s.store.run(&run.id).await.unwrap();
            let Look::Left(why) = s.take_up(&run.id).await.unwrap() else {
                panic!("the run is the operator's");
            };
            assert!(why.contains("excluded"), "{why}");
            let after = s.store.run(&run.id).await.unwrap();
            assert_eq!(after.state, before.state);
            assert_ne!(after.state, "running");
            assert_eq!(
                serde_json::to_value((&after.request, &after.attempts)).unwrap(),
                serde_json::to_value((&before.request, &before.attempts)).unwrap()
            );
            // No later start tries it again.
            s.store.recover().await.unwrap();
            assert!(s.store.app_stopped_runs().await.unwrap().is_empty());
            directory.close().await;
        }
    }
}
