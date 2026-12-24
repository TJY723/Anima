-- User-controlled response preferences are independent for every person and soul.
ALTER TABLE relationship_settings ADD COLUMN voice_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE relationship_settings ADD COLUMN muted_json TEXT NOT NULL DEFAULT '[]';

-- Keep late imports in spoken-time order without sorting an entire history on every recall.
ALTER TABLE relationship_sources ADD COLUMN spoken_at REAL;
UPDATE relationship_sources SET spoken_at=(
    SELECT COALESCE(julianday(e.occurred_at), julianday(e.ingested_at)) FROM raw_events e
    WHERE e.id=relationship_sources.event_id
);
CREATE INDEX relationship_recent ON relationship_sources(person_id,soul_id,excluded,spoken_at DESC,seq DESC);
