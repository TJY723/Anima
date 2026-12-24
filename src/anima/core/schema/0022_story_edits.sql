-- Store only local overrides. The original source remains the authority for visibility.
CREATE TABLE story_edits (
    event_id TEXT UNIQUE REFERENCES relationship_sources(event_id) ON DELETE CASCADE,
    memory_id TEXT UNIQUE REFERENCES memories(id) ON DELETE CASCADE,
    basis TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    wording TEXT,
    topic TEXT,
    hidden INTEGER NOT NULL DEFAULT 0 CHECK(hidden IN (0,1)),
    updated_at TEXT NOT NULL,
    CHECK((event_id IS NULL) <> (memory_id IS NULL))
);
CREATE INDEX IF NOT EXISTS story_event_links ON memory_sources(source_id, memory_id) WHERE source_kind='event';
