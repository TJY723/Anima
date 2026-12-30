-- What the owner asked to be reminded of. Kept on their own word, with or without a model.
-- ``place`` is where it was asked: empty for Anima itself, otherwise 'platform:adapter' of a bot,
-- so that pairing the same bot again does not lose it. ``due_at`` is empty while TA still has to ask when.
CREATE TABLE reminders (
    id          TEXT PRIMARY KEY,
    soul_id     TEXT NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
    what        TEXT NOT NULL DEFAULT '',
    due_at      TEXT,
    repeat_json TEXT,
    place       TEXT NOT NULL DEFAULT '',
    source_key  TEXT NOT NULL DEFAULT '',
    words       TEXT NOT NULL DEFAULT '',
    words_for   TEXT NOT NULL DEFAULT '',
    tries       INTEGER NOT NULL DEFAULT 0,
    state       TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('asking','waiting','off','done')),
    revision    INTEGER NOT NULL DEFAULT 1,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    CHECK (state NOT IN ('waiting') OR due_at IS NOT NULL)
);
CREATE INDEX reminders_due ON reminders(due_at) WHERE state='waiting';
CREATE INDEX reminders_by_soul ON reminders(soul_id, state);
CREATE INDEX reminders_by_source ON reminders(source_key) WHERE source_key!='';
-- One row for every time a reminder was really said. It is handed to a bot once, never twice.
CREATE TABLE reminder_calls (
    id          TEXT PRIMARY KEY,
    reminder_id TEXT NOT NULL REFERENCES reminders(id) ON DELETE CASCADE,
    soul_id     TEXT NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
    what        TEXT NOT NULL,
    text        TEXT NOT NULL,
    place       TEXT NOT NULL,
    due_at      TEXT NOT NULL,
    said_at     TEXT NOT NULL,
    state       TEXT NOT NULL DEFAULT 'new' CHECK (state IN ('new','seen','missed')),
    popped      INTEGER NOT NULL DEFAULT 0 CHECK (popped IN (0,1)),
    token_id    TEXT,
    handed_at   TEXT,
    arrived_at  TEXT
);
CREATE INDEX reminder_calls_new ON reminder_calls(said_at) WHERE state='new';
CREATE INDEX reminder_calls_by_soul ON reminder_calls(soul_id, said_at);
CREATE TABLE reminder_rules (
    soul_id     TEXT PRIMARY KEY REFERENCES principals(id) ON DELETE CASCADE,
    own_words   INTEGER NOT NULL DEFAULT 1 CHECK (own_words IN (0,1))
);
