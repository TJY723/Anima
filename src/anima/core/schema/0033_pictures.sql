-- Pictures in the built-in chat. "alt" is what a picture shows, in words: seen by the model the owner
-- picked for looking, or written before a companion's picture was drawn.
-- A picture without a line belongs to nothing yet, or no longer, and is swept away.
CREATE TABLE pictures (
    id         TEXT PRIMARY KEY,
    soul_id    TEXT NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
    file_id    TEXT NOT NULL REFERENCES files(id),
    event_id   TEXT REFERENCES raw_events(id) ON DELETE SET NULL,
    made_by    TEXT NOT NULL CHECK (made_by IN ('owner','soul')),
    alt        TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);
CREATE INDEX pictures_event ON pictures(event_id);
CREATE INDEX pictures_file ON pictures(file_id);

-- Whether a companion may draw, how it looks, and which service the owner agreed to.
CREATE TABLE soul_drawing (
    soul_id     TEXT PRIMARY KEY REFERENCES principals(id) ON DELETE CASCADE,
    enabled     INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
    looks       TEXT NOT NULL DEFAULT '',
    style       TEXT NOT NULL DEFAULT '',
    daily       INTEGER NOT NULL DEFAULT 5 CHECK (daily BETWEEN 1 AND 50),
    target_json TEXT,
    revision    INTEGER NOT NULL DEFAULT 1,
    updated_at  TEXT NOT NULL
);
