-- Only newly observed, attributed private turns can establish an emotional event.
-- No second conversation transcript and no inferred feelings from old imports.
CREATE TABLE relationship_moments (
    event_id TEXT PRIMARY KEY REFERENCES relationship_sources(event_id) ON DELETE CASCADE,
    person_id TEXT NOT NULL,
    soul_id TEXT NOT NULL,
    spoken_ms INTEGER NOT NULL,
    kind TEXT NOT NULL,
    topic TEXT NOT NULL,
    due_ms INTEGER,
    origin TEXT NOT NULL CHECK (origin IN ('local', 'model', 'manual')),
    correction TEXT,
    FOREIGN KEY (person_id,soul_id) REFERENCES relationship_settings(person_id,soul_id)
);
CREATE INDEX relationship_mood_order ON relationship_moments(person_id,soul_id,spoken_ms DESC);
ALTER TABLE relationship_settings ADD COLUMN disposition TEXT NOT NULL DEFAULT 'auto';
-- An explicit calibration establishes a new baseline only for the primary user's pair.
ALTER TABLE soul_profiles ADD COLUMN affect_from_seq INTEGER NOT NULL DEFAULT 0;
