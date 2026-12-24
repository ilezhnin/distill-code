//! The runs the app itself stopped, which its next start takes up again (see
//! `service/take_up.rs`).
//!
//! Closing Flock parks the runs under way, and a process that ended leaves
//! them where they were. A row says so until the run moves again: a run the
//! operator paused, or that stopped for the operator, has none. A run the app
//! took up by itself keeps its row with the time, so one that ended the app
//! soon after is left for the operator.
use super::*;
use std::sync::atomic::Ordering;

/// How long the app must have lived after it took a run up by itself for its
/// next end to be no work of that run.
const LASTED_MS: i64 = 10 * 60 * 1000;

/// What a move of a run means for the app's own stop of it.
pub(super) enum AppStop {
    /// The operator moved the run, or it ended or stopped for the operator:
    /// the app owes it nothing more. Settling a pause changes nothing.
    Over,
    /// The app parks the running run for its close.
    Parks,
    /// The app takes the run up again.
    TakesUp,
}

impl AppStop {
    /// Records it in the transaction that moves `id` to `state` as of `at`;
    /// false when the operator's word came first and the run stays put.
    pub(super) async fn record(
        self,
        tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
        id: &str,
        state: &str,
        at: i64,
    ) -> Result<bool> {
        let recorded = match self {
            Self::Over if state == "paused" => return Ok(true),
            Self::Over => {
                sqlx::query("DELETE FROM app_stopped_runs WHERE run_id=?")
                    .bind(id)
                    .execute(&mut **tx)
                    .await?;
                return Ok(true);
            }
            Self::Parks => {
                sqlx::query(
                    "INSERT INTO app_stopped_runs(run_id) SELECT id FROM run_plans WHERE id=? AND state='running'
                     ON CONFLICT(run_id) DO UPDATE SET taken_up_at=NULL",
                )
                .bind(id)
            }
            Self::TakesUp => sqlx::query(
                "UPDATE app_stopped_runs SET taken_up_at=? WHERE run_id=? AND taken_up_at IS NULL",
            )
            .bind(at)
            .bind(id),
        };
        Ok(recorded.execute(&mut **tx).await?.rows_affected() > 0)
    }
}

impl Store {
    /// The app closes: it takes no run up by itself any more, also when it
    /// lives on until the turns under way are over.
    pub fn begin_closing(&self) {
        self.closing.store(true, Ordering::SeqCst);
    }

    pub fn closing(&self) -> bool {
        self.closing.load(Ordering::SeqCst)
    }

    /// Parks a running run for the app's close: its turns finish, and the next
    /// start goes on with it.
    pub async fn park_run(&self, id: &str) -> Result<bool> {
        self.move_run(id, "pausing", now(), AppStop::Parks).await
    }

    /// Puts a run the app stopped back under way; false when the operator has
    /// moved it since.
    pub async fn take_up_run(&self, id: &str) -> Result<bool> {
        self.move_run(id, "running", now(), AppStop::TakesUp).await
    }

    /// Leaves a stopped run to the operator: no start of the app takes it up.
    pub async fn leave_to_operator(&self, id: &str) -> Result<()> {
        sqlx::query("DELETE FROM app_stopped_runs WHERE run_id=?")
            .bind(id)
            .execute(&self.pool)
            .await?;
        self.window_runs_on(id).await
    }

    /// The window of a run this start of the app does not take up runs again,
    /// as for any run that waits for the operator: only the time the app was
    /// away is not the run's.
    pub async fn window_runs_on(&self, id: &str) -> Result<()> {
        sqlx::query(
            "UPDATE run_plans SET paused_ms=paused_ms+MAX(0,?-paused_since),paused_since=NULL
             WHERE id=? AND state='needs_attention' AND paused_since IS NOT NULL",
        )
        .bind(now())
        .bind(id)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Lists the runs an ended process left running; it was last known alive
    /// at `alive`. A run that was pausing keeps what it had: a row when the
    /// app had parked it, none when the operator had paused it. The windows of
    /// the listed runs stand still from then on, as a paused run's does.
    pub(super) async fn list_runs_left_running(&self, alive: Option<i64>) -> Result<()> {
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        sqlx::query(
            "INSERT INTO app_stopped_runs(run_id) SELECT id FROM run_plans r WHERE r.state='running'
             AND NOT EXISTS(SELECT 1 FROM app_stopped_runs s WHERE s.run_id=r.id AND s.taken_up_at>?)
             ON CONFLICT(run_id) DO UPDATE SET taken_up_at=NULL",
        )
        .bind(alive.map_or(i64::MAX, |at| at.saturating_sub(LASTED_MS)))
        .execute(&mut *tx)
        .await?;
        let left: Vec<String> = sqlx::query_scalar(
            "SELECT run_id FROM app_stopped_runs s JOIN run_plans r ON r.id=s.run_id
             WHERE s.taken_up_at IS NOT NULL AND r.state='running'",
        )
        .fetch_all(&mut *tx)
        .await?;
        sqlx::query("DELETE FROM app_stopped_runs WHERE taken_up_at IS NOT NULL")
            .execute(&mut *tx)
            .await?;
        sqlx::query(
            "UPDATE run_plans SET paused_since=MAX(created_at,?) WHERE state IN ('running','pausing')
             AND paused_since IS NULL AND id IN (SELECT run_id FROM app_stopped_runs)",
        )
        .bind(alive.unwrap_or_else(now))
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        for id in left {
            log::warn!(
                "[benchmarks] run {id} waits for a Resume: the app ended soon after it had taken the run up by itself"
            );
        }
        Ok(())
    }

    /// The runs the app stopped and has not taken up again, oldest first.
    pub async fn app_stopped_runs(&self) -> Result<Vec<String>> {
        Ok(sqlx::query_scalar(
            "SELECT s.run_id FROM app_stopped_runs s JOIN run_plans r ON r.id=s.run_id
             WHERE s.taken_up_at IS NULL ORDER BY r.created_at,r.rowid",
        )
        .fetch_all(&self.pool)
        .await?)
    }

    /// Whether the app stopped `id` and nobody has moved the run since.
    pub async fn stopped_by_app(&self, id: &str) -> Result<bool> {
        Ok(sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM app_stopped_runs WHERE run_id=? AND taken_up_at IS NULL)",
        )
        .bind(id)
        .fetch_one(&self.pool)
        .await?)
    }

    /// Whether a try of `id` that a stop cut off has yet to settle. One whose
    /// sealed answer only waits for room to be checked holds nothing up.
    pub async fn settles_what_was_cut_off(&self, id: &str) -> Result<bool> {
        Ok(sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM attempts WHERE run_id=?
             AND phase NOT IN ('pending','terminal','awaiting_judges')
             AND json_extract(data_json,'$.waitUntil') IS NULL)",
        )
        .bind(id)
        .fetch_one(&self.pool)
        .await?)
    }
}
