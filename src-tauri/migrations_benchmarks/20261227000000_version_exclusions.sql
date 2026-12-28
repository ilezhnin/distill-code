-- The canonical request binds a retry to the entire reviewed set, including
-- the expected catalog state and, for a lift, the original batch.
CREATE TABLE benchmark_exclusion_batches (
    id TEXT PRIMARY KEY NOT NULL CHECK (length(trim(id)) > 0),
    request_json TEXT NOT NULL,
    recorded_at INTEGER NOT NULL
);

-- An exclusion applies at every analysis cutoff. Lifting it keeps the
-- original evidence and decision, even if the same version is excluded again.
CREATE TABLE benchmark_version_exclusions (
    batch_id TEXT NOT NULL REFERENCES benchmark_exclusion_batches(id),
    version_id TEXT NOT NULL REFERENCES benchmark_versions(id),
    content_hash TEXT NOT NULL CHECK (length(content_hash) = 64 AND content_hash NOT GLOB '*[^0-9a-f]*'),
    reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
    recorded_at INTEGER NOT NULL,
    lift_batch_id TEXT REFERENCES benchmark_exclusion_batches(id),
    lifted_at INTEGER,
    lift_reason TEXT,
    PRIMARY KEY (batch_id, version_id),
    CHECK ((lift_batch_id IS NULL AND lifted_at IS NULL AND lift_reason IS NULL)
        OR (lift_batch_id IS NOT NULL AND lift_batch_id <> batch_id
            AND lifted_at IS NOT NULL AND lifted_at >= recorded_at
            AND lift_reason IS NOT NULL AND length(trim(lift_reason)) > 0))
);
CREATE UNIQUE INDEX one_active_version_exclusion
    ON benchmark_version_exclusions(version_id) WHERE lifted_at IS NULL;

-- Derived dispatch eligibility only. Rebuilt from all remaining exclusions
-- on every change, without editing the sealed artifacts themselves.
CREATE TABLE benchmark_excluded_artifacts (
    artifact_kind TEXT NOT NULL CHECK (artifact_kind IN (
        'selector_fit', 'selector_certification', 'selector_preview', 'workflow_campaign', 'executor_decision'
    )),
    artifact_id TEXT NOT NULL CHECK (length(trim(artifact_id)) > 0),
    reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
    PRIMARY KEY (artifact_kind, artifact_id)
);
