-- No backfill: old raw events have no reliable audience label.
CREATE TABLE relationship_settings (
    person_id TEXT NOT NULL REFERENCES principals(id),
    soul_id TEXT NOT NULL REFERENCES principals(id),
    revision INTEGER NOT NULL DEFAULT 0,
    impression TEXT,
    attitude TEXT,
    paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0,1)),
    PRIMARY KEY (person_id, soul_id)
);

-- References only. Keep a single copy of the original conversation.
CREATE TABLE relationship_sources (
    seq INTEGER PRIMARY KEY,
    event_id TEXT NOT NULL UNIQUE REFERENCES raw_events(id) ON DELETE CASCADE,
    person_id TEXT NOT NULL,
    soul_id TEXT NOT NULL,
    excluded INTEGER NOT NULL DEFAULT 0 CHECK (excluded IN (0,1)),
    FOREIGN KEY (person_id,soul_id) REFERENCES relationship_settings(person_id,soul_id)
);
CREATE INDEX relationship_window ON relationship_sources(person_id,soul_id,excluded,seq DESC);

CREATE TABLE project_plan_versions (
    project_id TEXT NOT NULL REFERENCES namespaces(id),
    revision INTEGER NOT NULL CHECK (revision >= 1),
    steps_json TEXT NOT NULL,
    current INTEGER NOT NULL CHECK (current >= 0),
    author_id TEXT NOT NULL REFERENCES principals(id),
    updated_at TEXT NOT NULL,
    PRIMARY KEY (project_id,revision)
);
