//! Reports over the whole ledger, kept from one opening of Benchmarks to the
//! next.
//!
//! The leaderboard, the tests' statistics and the selector's comparison are
//! read from every attempt. On the 9 GB store of 2026-12-23 (86,000 attempts,
//! 460 MB of JSON) that took seven to ten seconds, and every opening waited
//! for it to show one page of rows. A report is a function of its name and
//! the ledger alone, so its last value is kept: Benchmarks shows that one at
//! once and replaces it with the current one.
//!
//! Every write a report reads commits a `benchmark_events` row in the same
//! transaction (see `store::event`), so a report is current while no event
//! follows the newest one it read. Only a report this process computed can be:
//! an earlier build may have counted differently, so after a start the one in
//! the database is shown and computed again.
use super::*;
use serde::{de::DeserializeOwned, Serialize};

/// The reports this process computed, by name.
pub(super) type Kept = Mutex<HashMap<String, Report>>;

pub(super) struct Report {
    /// The newest event it read.
    seen: i64,
    json: Arc<str>,
    /// Whether the database holds it, for the next start.
    written: bool,
}

impl Store {
    /// The newest change committed to the ledger.
    pub async fn newest_event(&self) -> Result<i64> {
        Ok(
            sqlx::query_scalar("SELECT COALESCE(MAX(sequence),0) FROM benchmark_events")
                .fetch_one(&self.pool)
                .await?,
        )
    }

    /// The report `name` while it is current: this process computed it and
    /// nothing was committed since.
    pub async fn current_report<T>(&self, name: &str) -> Result<Option<T>>
    where
        T: DeserializeOwned + Send + 'static,
    {
        let newest = self.newest_event().await?;
        let json = self
            .reports
            .lock()
            .unwrap()
            .get(name)
            .filter(|report| report.seen == newest)
            .map(|report| report.json.clone());
        match json {
            Some(json) => Ok(Some(parsed(json).await?)),
            None => Ok(None),
        }
    }

    /// The report `name` as last computed, by this process or by one before
    /// it, whatever was committed since. One stored in a shape this build does
    /// not read counts as none.
    pub async fn last_report<T>(&self, name: &str) -> Result<Option<T>>
    where
        T: DeserializeOwned + Send + 'static,
    {
        let kept = self
            .reports
            .lock()
            .unwrap()
            .get(name)
            .map(|report| report.json.clone());
        if let Some(json) = kept {
            return Ok(Some(parsed(json).await?));
        }
        let stored: Option<String> =
            sqlx::query_scalar("SELECT data_json FROM report_cache WHERE name=?")
                .bind(name)
                .fetch_optional(&self.pool)
                .await?;
        let Some(json) = stored else {
            return Ok(None);
        };
        match parsed(json.into()).await {
            Ok(report) => Ok(Some(report)),
            Err(error) => {
                log::warn!(
                    "[benchmarks] the stored report {name:?} is not readable here: {}",
                    error.message
                );
                Ok(None)
            }
        }
    }

    /// Keeps `report` under `name`, which read every event up to `seen`. The
    /// next start finds it once [`Store::write_reports`] wrote it.
    pub fn keep_report<T: Serialize>(&self, name: &str, seen: i64, report: &T) -> Result<()> {
        let report = Report {
            seen,
            json: serde_json::to_string(report)?.into(),
            written: false,
        };
        self.reports.lock().unwrap().insert(name.into(), report);
        Ok(())
    }

    /// Writes the reports computed since the last call to the database. They
    /// are computed again every few seconds while tests run, a leaderboard is
    /// several megabytes, and only the next start reads it there.
    pub async fn write_reports(&self) -> Result<()> {
        let unwritten: Vec<(String, Arc<str>)> = self
            .reports
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, report)| !report.written)
            .map(|(name, report)| (name.clone(), report.json.clone()))
            .collect();
        for (name, json) in unwritten {
            sqlx::query(
                "INSERT INTO report_cache(name,data_json) VALUES(?,?)
                 ON CONFLICT(name) DO UPDATE SET data_json=excluded.data_json",
            )
            .bind(&name)
            .bind(&*json)
            .execute(&self.pool)
            .await?;
            // One computed meanwhile is still to be written.
            if let Some(report) = self.reports.lock().unwrap().get_mut(&name) {
                report.written = Arc::ptr_eq(&report.json, &json);
            }
        }
        Ok(())
    }
}

/// Parses a report off the async workers: a leaderboard takes tens of
/// milliseconds.
async fn parsed<T: DeserializeOwned + Send + 'static>(json: Arc<str>) -> Result<T> {
    tokio::task::spawn_blocking(move || Ok(serde_json::from_str(&json)?))
        .await
        .map_err(|error| BenchmarkError::new("infrastructure_failure", error.to_string()))?
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn change(store: &Store) {
        let mut tx = store.pool.begin().await.unwrap();
        event(&mut tx, "invented", "invented_changed")
            .await
            .unwrap();
        tx.commit().await.unwrap();
    }
    async fn written(store: &Store, name: &str) -> Option<String> {
        sqlx::query_scalar("SELECT data_json FROM report_cache WHERE name=?")
            .bind(name)
            .fetch_optional(&store.pool)
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn a_report_is_current_until_the_next_change() {
        let directory = crate::test_support::TempRoot::new();
        let store = Store::open(directory.path()).await.unwrap();
        directory.register(&store.pool);
        assert_eq!(store.last_report::<Vec<u32>>("a").await.unwrap(), None);
        let seen = store.newest_event().await.unwrap();
        store.keep_report("a", seen, &vec![1u32]).unwrap();
        assert_eq!(store.current_report("a").await.unwrap(), Some(vec![1u32]));
        assert_eq!(store.current_report::<Vec<u32>>("b").await.unwrap(), None);

        change(&store).await;
        assert_eq!(store.current_report::<Vec<u32>>("a").await.unwrap(), None);
        assert_eq!(store.last_report("a").await.unwrap(), Some(vec![1u32]));

        // A change committed while a report was computed may be missing from
        // it: it is kept as of the event it began after.
        store.keep_report("a", seen, &vec![2u32]).unwrap();
        assert_eq!(store.current_report::<Vec<u32>>("a").await.unwrap(), None);
        assert_eq!(store.last_report("a").await.unwrap(), Some(vec![2u32]));
        directory.close().await;
    }

    #[tokio::test]
    async fn every_report_computed_since_the_last_write_is_written_once() {
        let directory = crate::test_support::TempRoot::new();
        let store = Store::open(directory.path()).await.unwrap();
        directory.register(&store.pool);
        store.keep_report("a", 0, &1u32).unwrap();
        store.keep_report("b", 0, &2u32).unwrap();
        assert_eq!(written(&store, "a").await, None);
        store.write_reports().await.unwrap();
        assert_eq!(written(&store, "a").await.as_deref(), Some("1"));
        assert_eq!(written(&store, "b").await.as_deref(), Some("2"));

        store.keep_report("a", 0, &3u32).unwrap();
        sqlx::query("UPDATE report_cache SET data_json='untouched'")
            .execute(&store.pool)
            .await
            .unwrap();
        store.write_reports().await.unwrap();
        assert_eq!(written(&store, "a").await.as_deref(), Some("3"));
        assert_eq!(written(&store, "b").await.as_deref(), Some("untouched"));
        directory.close().await;
    }

    #[tokio::test]
    async fn a_stored_report_of_another_shape_counts_as_none() {
        let directory = crate::test_support::TempRoot::new();
        let store = Store::open(directory.path()).await.unwrap();
        directory.register(&store.pool);
        store.keep_report("a", 0, &"an earlier shape").unwrap();
        store.write_reports().await.unwrap();
        // The next process reads it from the database.
        let store = Store::open(directory.path()).await.unwrap();
        directory.register(&store.pool);
        assert_eq!(store.last_report::<Vec<u32>>("a").await.unwrap(), None);
        assert_eq!(
            store.last_report::<String>("a").await.unwrap().as_deref(),
            Some("an earlier shape")
        );
        directory.close().await;
    }
}
