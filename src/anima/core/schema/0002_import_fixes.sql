-- 0002: content-based dedupe applies only to events without a platform message id.
-- Two identical short messages ("嗯") in one conversation are different events when the
-- source gives them distinct ids; before this change the second one was silently dropped.
DROP INDEX raw_events_content;
CREATE UNIQUE INDEX raw_events_content ON raw_events(session_id, content_hash, occurred_at) WHERE external_event_id IS NULL;

-- The source file had no timestamp for this event; occurred_at holds the import time instead.
ALTER TABLE raw_events ADD COLUMN time_estimated INTEGER NOT NULL DEFAULT 0;
-- Keep conversation order even when every event shares the same estimated time.
ALTER TABLE raw_events ADD COLUMN seq INTEGER;
CREATE INDEX raw_events_session ON raw_events(session_id, occurred_at, seq);

ALTER TABLE sessions ADD COLUMN title TEXT NOT NULL DEFAULT '';
