-- The agents a chat's agent runs inside its own harness (Claude Code's `Agent`
-- and `Workflow` tools). Each is kept as a chat of its own, read from the
-- record the harness writes on disk while the agent works.
--
-- `root_session_id` is the chat whose agent session they run in;
-- `parent_session_id` is the chat they hang under: the root, or the chat of
-- the agent that started them.
CREATE TABLE harness_agents (
    session_id TEXT PRIMARY KEY NOT NULL,
    root_session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    parent_session_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    kind TEXT,
    -- The call that started the agent, in its parent's transcript.
    tool_call_id TEXT,
    -- A workflow run, and the background task that stops the whole of it.
    run_id TEXT,
    run_name TEXT,
    phase TEXT,
    task_id TEXT,
    state TEXT NOT NULL
        CHECK (state IN ('running', 'completed', 'failed', 'stopped', 'interrupted')),
    -- What the provider answered in place of the agent's last answer.
    failure TEXT,
    record_path TEXT NOT NULL,
    -- How much of the record the chat holds, in bytes.
    record_offset INTEGER NOT NULL DEFAULT 0,
    -- The message the agent answers now, and how that answer stands.
    message_id TEXT,
    outcome TEXT CHECK (outcome IN ('answered', 'failed', 'interrupted')),
    started_at TEXT NOT NULL,
    ended_at TEXT,
    -- The app archived the finished agent once; restoring it stands.
    put_away INTEGER NOT NULL DEFAULT 0,
    -- The operator deleted the chat; the record on disk must not restore it.
    removed INTEGER NOT NULL DEFAULT 0,
    UNIQUE (root_session_id, agent_id)
);
CREATE INDEX harness_agents_parent ON harness_agents(parent_session_id);
CREATE INDEX harness_agents_running ON harness_agents(root_session_id)
    WHERE state = 'running';
