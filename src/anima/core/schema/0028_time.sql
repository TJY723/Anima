-- How firmly a memory is kept. NULL follows the rules in services/tiers.py; a value is the owner's own
-- choice. The top tier has no value here because it already exists: it is a pinned memory.
ALTER TABLE memories ADD COLUMN tier TEXT CHECK (tier IN ('milestone','habit','daily'));

-- Some of these faded before the rule existed. From now on they do not, so bring them back once.
UPDATE memories SET activation=1.0 WHERE activation<1.0 AND (pinned=1 OR (
    epistemic IN ('user_confirmed','user_stated') AND (
        kind IN ('address','profile','agreement','plan','relationship')
        OR (kind='event' AND emotion_intensity>=0.6))));

-- Days worth keeping, always for one companion.
CREATE TABLE soul_dates (
    id          TEXT PRIMARY KEY,
    soul_id     TEXT NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
    title       TEXT NOT NULL,
    month       INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
    day         INTEGER NOT NULL CHECK (day BETWEEN 1 AND 31),
    year        INTEGER,
    yearly      INTEGER NOT NULL DEFAULT 1 CHECK (yearly IN (0,1)),
    lead_days   INTEGER NOT NULL DEFAULT 7 CHECK (lead_days BETWEEN 0 AND 60),
    memory_id   TEXT REFERENCES memories(id) ON DELETE SET NULL,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    CHECK (yearly=1 OR year IS NOT NULL)
);
CREATE INDEX soul_dates_by_soul ON soul_dates(soul_id, month, day);
CREATE INDEX soul_dates_by_memory ON soul_dates(memory_id) WHERE memory_id IS NOT NULL;
