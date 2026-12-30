-- Where the owner and one companion stand. The stage itself is worked out from what really happened between them;
-- only what the owner chose or rewrote, and the one sentence TA says about them, is kept here.
CREATE TABLE soul_bonds (
    soul_id    TEXT PRIMARY KEY REFERENCES principals(id) ON DELETE CASCADE,
    stage      INTEGER CHECK (stage BETWEEN 1 AND 5),
    since_ms   INTEGER,
    held       INTEGER NOT NULL DEFAULT 0 CHECK (held IN (0,1)),
    words_json TEXT NOT NULL DEFAULT '{}',
    view       TEXT NOT NULL DEFAULT '',
    view_by    TEXT NOT NULL DEFAULT '' CHECK (view_by IN ('','ta','owner')),
    view_at    TEXT,
    view_stage INTEGER,
    tried_on   TEXT NOT NULL DEFAULT '',
    revision   INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    CHECK (stage IS NOT NULL OR held = 0)
);

-- Which lines TA's sentence rests on. Taking one of them back takes the sentence back too.
CREATE TABLE bond_sources (
    soul_id   TEXT NOT NULL REFERENCES soul_bonds(soul_id) ON DELETE CASCADE,
    source_id TEXT NOT NULL,
    PRIMARY KEY (soul_id, source_id)
) WITHOUT ROWID;
CREATE INDEX bond_source ON bond_sources(source_id);
CREATE TRIGGER bond_event_gone AFTER DELETE ON raw_events BEGIN
    UPDATE soul_bonds SET view='',view_by='',view_at=NULL,view_stage=NULL
        WHERE view_by='ta' AND soul_id IN (SELECT soul_id FROM bond_sources WHERE source_id=OLD.id);
END;
CREATE TRIGGER bond_source_ignored AFTER UPDATE OF excluded ON relationship_sources WHEN NEW.excluded=1 BEGIN
    UPDATE soul_bonds SET view='',view_by='',view_at=NULL,view_stage=NULL
        WHERE view_by='ta' AND soul_id IN (SELECT soul_id FROM bond_sources WHERE source_id=NEW.event_id);
END;
CREATE TRIGGER bond_memory_gone AFTER UPDATE OF deleted_at ON memories WHEN NEW.deleted_at IS NOT NULL BEGIN
    UPDATE soul_bonds SET view='',view_by='',view_at=NULL,view_stage=NULL
        WHERE view_by='ta' AND soul_id IN (SELECT soul_id FROM bond_sources WHERE source_id=NEW.id);
END;
