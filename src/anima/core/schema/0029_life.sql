-- A companion's own time. Everything is off until the owner turns it on for one companion and
-- approves the model that will write.
CREATE TABLE soul_life (
    soul_id     TEXT PRIMARY KEY REFERENCES principals(id) ON DELETE CASCADE,
    day_on      INTEGER NOT NULL DEFAULT 0 CHECK (day_on IN (0,1)),
    journal_on  INTEGER NOT NULL DEFAULT 0 CHECK (journal_on IN (0,1)),
    care_on     INTEGER NOT NULL DEFAULT 0 CHECK (care_on IN (0,1)),
    weekly      INTEGER NOT NULL DEFAULT 2 CHECK (weekly BETWEEN 1 AND 7),
    quiet_from  INTEGER NOT NULL DEFAULT 22 CHECK (quiet_from BETWEEN 0 AND 23),
    quiet_to    INTEGER NOT NULL DEFAULT 8 CHECK (quiet_to BETWEEN 0 AND 23),
    topics_json TEXT NOT NULL,
    tz          INTEGER,
    target_json TEXT,
    since       TEXT,
    tried_on    TEXT NOT NULL DEFAULT '',
    tries       INTEGER NOT NULL DEFAULT 0,
    notice      TEXT NOT NULL DEFAULT '',
    updated_at  TEXT NOT NULL
);

-- An imagined day. It is never a memory, never evidence, and only the last few are kept.
CREATE TABLE soul_days (
    soul_id     TEXT NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
    day         TEXT NOT NULL,
    hours_json  TEXT NOT NULL,
    topic       TEXT NOT NULL DEFAULT '',
    model       TEXT NOT NULL,
    written_at  TEXT NOT NULL,
    PRIMARY KEY(soul_id, day)
);
-- Replies given while the imagined day was in mind. Nothing may be learned from them.
CREATE TABLE soul_day_lines (
    event_id    TEXT PRIMARY KEY REFERENCES raw_events(id) ON DELETE CASCADE
);

-- Diaries tell what was really said on a day, reviews tell what the diaries of a month tell.
-- A removed entry leaves an empty row, so the same day is not written again on its own.
CREATE TABLE soul_journal (
    id          TEXT PRIMARY KEY,
    soul_id     TEXT NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
    kind        TEXT NOT NULL CHECK (kind IN ('day','review')),
    first_day   TEXT NOT NULL,
    last_day    TEXT NOT NULL,
    title       TEXT NOT NULL DEFAULT '',
    body        TEXT NOT NULL DEFAULT '',
    mood        TEXT NOT NULL DEFAULT '',
    model       TEXT NOT NULL,
    written_at  TEXT NOT NULL,
    edited_at   TEXT,
    removed     INTEGER NOT NULL DEFAULT 0 CHECK (removed IN (0,1)),
    UNIQUE(soul_id, kind, first_day)
);
CREATE TABLE journal_sources (
    entry_id    TEXT NOT NULL REFERENCES soul_journal(id) ON DELETE CASCADE,
    source_id   TEXT NOT NULL,
    cited       INTEGER NOT NULL DEFAULT 0 CHECK (cited IN (0,1)),
    PRIMARY KEY(source_id, entry_id)
);
CREATE INDEX journal_sources_by_entry ON journal_sources(entry_id);

-- Something a companion would like to say first, always with the reason for it.
CREATE TABLE care_notes (
    id          TEXT PRIMARY KEY,
    soul_id     TEXT NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
    topic       TEXT NOT NULL CHECK (topic IN ('dates','plans','worries','silence')),
    cause       TEXT NOT NULL,
    reason      TEXT NOT NULL,
    text        TEXT NOT NULL,
    source_id   TEXT,
    model       TEXT NOT NULL,
    written_at  TEXT NOT NULL,
    until       TEXT NOT NULL,
    state       TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting','answered','dismissed')),
    UNIQUE(soul_id, cause)
);
CREATE INDEX care_notes_recent ON care_notes(soul_id, written_at);
CREATE INDEX care_notes_by_source ON care_notes(source_id) WHERE source_id IS NOT NULL;

-- Taking back a line takes back whatever was written from it.
CREATE TRIGGER life_event_gone AFTER DELETE ON raw_events BEGIN
    DELETE FROM soul_journal WHERE id IN (SELECT entry_id FROM journal_sources WHERE source_id=OLD.id);
    DELETE FROM care_notes WHERE source_id=OLD.id;
END;
CREATE TRIGGER life_source_ignored AFTER UPDATE OF excluded ON relationship_sources WHEN NEW.excluded=1 BEGIN
    DELETE FROM soul_journal WHERE id IN (SELECT entry_id FROM journal_sources WHERE source_id=NEW.event_id);
    DELETE FROM care_notes WHERE source_id=NEW.event_id;
END;
CREATE TRIGGER life_reading_corrected AFTER UPDATE OF correction ON relationship_moments BEGIN
    DELETE FROM care_notes WHERE source_id=NEW.event_id AND state='waiting';
END;
CREATE TRIGGER life_date_gone AFTER DELETE ON soul_dates BEGIN
    DELETE FROM care_notes WHERE source_id=OLD.id AND state='waiting';
END;
CREATE TRIGGER life_entry_gone AFTER DELETE ON soul_journal BEGIN
    DELETE FROM soul_journal WHERE id IN (SELECT entry_id FROM journal_sources WHERE source_id=OLD.id);
END;
CREATE TRIGGER life_entry_changed AFTER UPDATE OF body ON soul_journal WHEN NEW.kind='day' BEGIN
    DELETE FROM soul_journal WHERE id IN (SELECT entry_id FROM journal_sources WHERE source_id=NEW.id);
END;
