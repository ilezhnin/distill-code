-- An allocation UUID is also the opaque generation used for replay protection.
-- Never derive a deletion path from a session id. Keep the proof past deletion.
CREATE TABLE managed_scratch (
    generation TEXT PRIMARY KEY NOT NULL,
    session_id TEXT NOT NULL,
    nonce TEXT NOT NULL UNIQUE,
    parent_session_id TEXT,
    conductor_session_id TEXT,
    root_request_id TEXT,
    wave_id TEXT,
    state TEXT NOT NULL CHECK(state IN ('bound','reserved','ready','claimed','retired')),
    folder_id TEXT,
    work_id TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    touched_at INTEGER NOT NULL DEFAULT (unixepoch()),
    deleted_at INTEGER,
    release_key TEXT,
    last_error TEXT,
    CHECK ((conductor_session_id IS NULL AND root_request_id IS NULL AND wave_id IS NULL)
        OR (conductor_session_id IS NOT NULL AND root_request_id IS NOT NULL AND wave_id IS NOT NULL
            AND parent_session_id IS NOT NULL)),
    CHECK ((state IN ('claimed','retired')) = (release_key IS NOT NULL)),
    CHECK ((folder_id IS NULL) = (work_id IS NULL))
);
-- A locked, already claimed generation must not block a reopened chat.
CREATE UNIQUE INDEX scratch_current ON managed_scratch(session_id) WHERE release_key IS NULL;
CREATE INDEX scratch_history ON managed_scratch(session_id, created_at);
CREATE INDEX scratch_request ON managed_scratch(conductor_session_id, root_request_id);
CREATE INDEX scratch_parent ON managed_scratch(parent_session_id);
CREATE INDEX scratch_recovery ON managed_scratch(state, touched_at);
CREATE INDEX scratch_deleted ON managed_scratch(deleted_at) WHERE deleted_at IS NOT NULL;
