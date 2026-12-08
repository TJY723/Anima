-- 0005: Cross-conversation history FTS, vector embeddings store, and knowledge collection metadata.

CREATE VIRTUAL TABLE raw_events_fts USING fts5(content, content='raw_events', content_rowid='rowid', tokenize='trigram');

CREATE TRIGGER raw_events_ai AFTER INSERT ON raw_events BEGIN
    INSERT INTO raw_events_fts(rowid, content) VALUES (new.rowid, new.content);
END;

CREATE TRIGGER raw_events_ad AFTER DELETE ON raw_events BEGIN
    INSERT INTO raw_events_fts(raw_events_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
END;

CREATE TRIGGER raw_events_au AFTER UPDATE OF content ON raw_events BEGIN
    INSERT INTO raw_events_fts(raw_events_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
    INSERT INTO raw_events_fts(rowid, content) VALUES (new.rowid, new.content);
END;

INSERT INTO raw_events_fts(rowid, content) SELECT rowid, content FROM raw_events;

CREATE TABLE embeddings (
    target_kind   TEXT NOT NULL CHECK (target_kind IN ('memory','chunk','event')),
    target_id     TEXT NOT NULL,
    model_key     TEXT NOT NULL,
    dims          INTEGER NOT NULL,
    vector_blob   BLOB NOT NULL,
    content_hash  TEXT NOT NULL,
    updated_at    TEXT NOT NULL,
    PRIMARY KEY (target_kind, target_id, model_key)
);
CREATE INDEX embeddings_kind_model ON embeddings(target_kind, model_key);

ALTER TABLE sessions ADD COLUMN share_cross_chat INTEGER NOT NULL DEFAULT 0;
ALTER TABLE collections ADD COLUMN description TEXT NOT NULL DEFAULT '';
