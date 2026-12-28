use super::*;
use crate::services::benchmarks::store::Store;
use sqlx::Row;

impl Store {
    /// The code of every refusal a retroactive version exclusion causes here.
    pub(in crate::services::benchmarks) const EXCLUDED_AUTHORITY: &'static str =
        "excluded_authority";

    /// An artifact a retroactive version exclusion invalidated stays readable
    /// as history and grants no new authority. Only the eligibility index is
    /// read: no fit snapshot, label or attempt.
    pub(in crate::services::benchmarks) async fn require_artifact_eligible(
        &self,
        kind: &str,
        id: &str,
    ) -> Result<()> {
        let reason: Option<String> = sqlx::query_scalar(
            "SELECT reason FROM benchmark_excluded_artifacts WHERE artifact_kind=? AND artifact_id=? LIMIT 1",
        )
        .bind(kind)
        .bind(id)
        .fetch_optional(&self.pool)
        .await?;
        match reason {
            None => Ok(()),
            Some(reason) => Err(BenchmarkError::new(
                Self::EXCLUDED_AUTHORITY,
                format!(
                    "A version exclusion invalidated this {} ({id}); it stays history and grants no new authority: {reason}",
                    kind.replace('_', " ")
                ),
            )),
        }
    }

    /// A published version under an active retroactive exclusion backs no new
    /// qualification, campaign or certificate. Only the exclusion journal is
    /// read.
    pub(in crate::services::benchmarks) async fn require_authority_versions_eligible<'a>(
        &self,
        ids: impl IntoIterator<Item = &'a String>,
    ) -> Result<()> {
        let ids: Vec<&String> = ids.into_iter().collect();
        let mut connection = self.pool.acquire().await?;
        Self::require_authority_versions_eligible_in(&mut connection, &ids).await
    }

    /// [`Self::require_authority_versions_eligible`] on the caller's
    /// connection, for a check that must share its transaction.
    pub(in crate::services::benchmarks) async fn require_authority_versions_eligible_in(
        connection: &mut sqlx::SqliteConnection,
        ids: &[&String],
    ) -> Result<()> {
        for id in ids {
            let reason: Option<String> = sqlx::query_scalar(
                "SELECT reason FROM benchmark_version_exclusions WHERE version_id=? AND lifted_at IS NULL LIMIT 1",
            )
            .bind(id.as_str())
            .fetch_optional(&mut *connection)
            .await?;
            if let Some(reason) = reason {
                return Err(BenchmarkError::new(
                    Self::EXCLUDED_AUTHORITY,
                    format!(
                        "Version {id} is excluded at every date and backs no new authority: {reason}"
                    ),
                ));
            }
        }
        Ok(())
    }

    pub async fn save_selector_fit(&self, artifact: &FitArtifact) -> Result<FitSummary> {
        validate_model(&artifact.model)?;
        if artifact.model.snapshot_hash != hash(&artifact.snapshot)? {
            return Err(BenchmarkError::new(
                "invalid_model",
                "Training snapshot hash mismatch",
            ));
        }
        // Saving also reuses a fit the same data already produced; an
        // invalidated one must not come back as the basis of a new look.
        self.require_artifact_eligible("selector_fit", &artifact.model.id)
            .await?;
        // Content-addressed fits are immutable and safe to retry.
        sqlx::query("INSERT OR IGNORE INTO selector_fits(id,created_at,work_class_id,model_json,snapshot_json) VALUES(?,?,?,?,?)")
            .bind(&artifact.model.id).bind(artifact.created_at).bind(&artifact.model.work_class_id)
            .bind(serde_json::to_string(&artifact.model)?).bind(serde_json::to_string(&artifact.snapshot)?)
            .execute(&self.pool).await?;
        Ok(self.selector_fit(&artifact.model.id).await?.summary())
    }

    pub async fn selector_fit(&self, id: &str) -> Result<FitArtifact> {
        let row =
            sqlx::query("SELECT created_at,model_json,snapshot_json FROM selector_fits WHERE id=?")
                .bind(id)
                .fetch_optional(&self.pool)
                .await?
                .ok_or_else(|| {
                    BenchmarkError::new("not_found", "Learned selector fit was not found")
                })?;
        let artifact = FitArtifact {
            created_at: row.try_get("created_at")?,
            model: serde_json::from_str(row.try_get("model_json")?)?,
            snapshot: serde_json::from_str(row.try_get("snapshot_json")?)?,
        };
        validate_model(&artifact.model)?;
        if artifact.model.id != id || artifact.model.snapshot_hash != hash(&artifact.snapshot)? {
            return Err(BenchmarkError::new(
                "invalid_model",
                "Stored fit integrity check failed",
            ));
        }
        Ok(artifact)
    }

    /// Production inference cannot accidentally load labels through this path.
    /// A fit a version exclusion invalidated is refused: this is the model
    /// every new selection, certificate check and dispatch loads.
    pub async fn selector_model(&self, id: &str) -> Result<LearnedModel> {
        self.require_artifact_eligible("selector_fit", id).await?;
        self.selector_model_history(id).await
    }

    /// The stored coefficient model as history, for showing what an earlier
    /// evaluation used. It confers no authority and is never used to select.
    pub(in crate::services::benchmarks) async fn selector_model_history(
        &self,
        id: &str,
    ) -> Result<LearnedModel> {
        let body: String = sqlx::query_scalar("SELECT model_json FROM selector_fits WHERE id=?")
            .bind(id)
            .fetch_optional(&self.pool)
            .await?
            .ok_or_else(|| {
                BenchmarkError::new("not_found", "Learned selector model was not found")
            })?;
        let model: LearnedModel = serde_json::from_str(&body)?;
        validate_model(&model)?;
        if model.id != id {
            return Err(BenchmarkError::new(
                "invalid_model",
                "Stored model identity mismatch",
            ));
        }
        Ok(model)
    }

    pub async fn selector_fits(&self) -> Result<Vec<FitSummary>> {
        let rows = sqlx::query("SELECT id,created_at,model_json FROM selector_fits ORDER BY created_at DESC,id LIMIT 100")
            .fetch_all(&self.pool).await?;
        rows.iter()
            .map(|row| {
                let model: LearnedModel = serde_json::from_str(row.try_get("model_json")?)?;
                validate_model(&model)?;
                if model.id != row.try_get::<String, _>("id")? {
                    return Err(BenchmarkError::new(
                        "invalid_model",
                        "Stored model identity mismatch",
                    ));
                }
                Ok(FitSummary {
                    id: model.id,
                    created_at: row.try_get("created_at")?,
                    work_class_id: model.work_class_id,
                    training_cases: model.training_cases,
                    common_cases: model.common_cases,
                    groups: model.training_groups.len(),
                    candidates: model.candidates.len(),
                    dispatch_allowed: false,
                    status: "research_only".into(),
                })
            })
            .collect()
    }
}
