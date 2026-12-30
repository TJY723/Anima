-- What a companion felt after reading a whole exchange, in its own words. An empty mood means it looked and
-- nothing had changed. Trust and promises stay with relationship_moments, which only fixed rules may write.
CREATE TABLE soul_moods (
    event_id    TEXT PRIMARY KEY REFERENCES relationship_sources(event_id) ON DELETE CASCADE,
    person_id   TEXT NOT NULL,
    soul_id     TEXT NOT NULL,
    at_ms       INTEGER NOT NULL,
    mood        TEXT NOT NULL,
    why         TEXT NOT NULL,
    strength    REAL NOT NULL CHECK (strength BETWEEN 0 AND 1),
    hours       INTEGER NOT NULL CHECK (hours BETWEEN 1 AND 72),
    tint        TEXT NOT NULL,
    model       TEXT NOT NULL,
    FOREIGN KEY (person_id,soul_id) REFERENCES relationship_settings(person_id,soul_id) ON DELETE CASCADE
);
CREATE INDEX soul_moods_recent ON soul_moods(person_id,soul_id,at_ms DESC);
-- The newest private line that has not been felt yet. One row for each companion, never a backlog.
CREATE TABLE mood_due (
    soul_id     TEXT PRIMARY KEY REFERENCES principals(id) ON DELETE CASCADE,
    event_id    TEXT NOT NULL REFERENCES raw_events(id) ON DELETE CASCADE
);
