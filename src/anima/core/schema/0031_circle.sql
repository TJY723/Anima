-- Other people a companion knows. What it keeps about them never enters `memories`, so no search
-- for the owner's own memories can bring it up, and no other person can be told about it.
CREATE TABLE person_ties (
    soul_id     TEXT NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
    person_id   TEXT NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
    weight      TEXT CHECK (weight IN ('nod','known','dear')),
    intro       TEXT NOT NULL DEFAULT '',
    listen      INTEGER NOT NULL DEFAULT 0 CHECK (listen IN (0,1)),
    target_json TEXT,
    read_upto   INTEGER NOT NULL DEFAULT 0,
    tried_on    TEXT NOT NULL DEFAULT '',
    tries       INTEGER NOT NULL DEFAULT 0,
    revision    INTEGER NOT NULL DEFAULT 1,
    updated_at  TEXT NOT NULL,
    PRIMARY KEY(soul_id, person_id)
);
CREATE TABLE person_notes (
    id          TEXT PRIMARY KEY,
    soul_id     TEXT NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
    person_id   TEXT NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
    content     TEXT NOT NULL,
    origin      TEXT NOT NULL CHECK (origin IN ('you','heard')),
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
CREATE INDEX person_notes_pair ON person_notes(soul_id, person_id, updated_at);
CREATE TABLE person_note_sources (
    note_id     TEXT NOT NULL REFERENCES person_notes(id) ON DELETE CASCADE,
    event_id    TEXT NOT NULL,
    PRIMARY KEY(event_id, note_id)
);
CREATE INDEX person_note_sources_by_note ON person_note_sources(note_id);

-- Taking back a line, or asking not to learn from it, takes the note along.
CREATE TRIGGER circle_event_gone AFTER DELETE ON raw_events BEGIN
    DELETE FROM person_notes WHERE origin='heard' AND id IN (SELECT note_id FROM person_note_sources WHERE event_id=OLD.id);
END;
CREATE TRIGGER circle_source_ignored AFTER UPDATE OF excluded ON relationship_sources WHEN NEW.excluded=1 BEGIN
    DELETE FROM person_notes WHERE origin='heard' AND id IN (SELECT note_id FROM person_note_sources WHERE event_id=NEW.event_id);
END;

-- A first word may travel to the owner's own chat, only where they said so. It is handed out once.
ALTER TABLE astrbot_links ADD COLUMN deliver INTEGER NOT NULL DEFAULT 0;
ALTER TABLE astrbot_links ADD COLUMN deliver_note TEXT NOT NULL DEFAULT '';
CREATE TABLE care_deliveries (
    note_id     TEXT PRIMARY KEY REFERENCES care_notes(id) ON DELETE CASCADE,
    token_id    TEXT NOT NULL,
    text        TEXT NOT NULL,
    handed_at   TEXT NOT NULL,
    arrived_at  TEXT
);
