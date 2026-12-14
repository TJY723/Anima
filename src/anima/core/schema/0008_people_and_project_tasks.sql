-- Account links and people already live in external_identities and principals.
CREATE INDEX identities_by_person ON external_identities(principal_id, confirmed);
CREATE TABLE person_addresses (
    person_id TEXT NOT NULL REFERENCES principals(id),
    soul_id TEXT NOT NULL REFERENCES principals(id),
    dm TEXT NOT NULL DEFAULT '',
    "group" TEXT NOT NULL DEFAULT '',
    public TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (person_id, soul_id)
);

-- A multi-person feed cannot be interpreted as the owner's personal chat.
ALTER TABLE sessions ADD COLUMN separate_senders INTEGER NOT NULL DEFAULT 0;

-- A version is a complete snapshot. The most recent revision is the current task.
CREATE TABLE project_task_versions (
    project_id TEXT NOT NULL REFERENCES namespaces(id),
    task_id TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision >= 1),
    title TEXT NOT NULL,
    stage TEXT NOT NULL,
    requirements TEXT NOT NULL,
    handoff TEXT NOT NULL,
    next_step TEXT NOT NULL,
    progress INTEGER NOT NULL CHECK (progress BETWEEN 0 AND 100),
    start_on TEXT,
    due_on TEXT,
    completed_at TEXT,
    author_id TEXT NOT NULL REFERENCES principals(id),
    updated_at TEXT NOT NULL,
    PRIMARY KEY (project_id, task_id, revision)
);
