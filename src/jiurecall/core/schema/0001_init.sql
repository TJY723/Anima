-- JiuRecall schema v1. See docs/architecture/overview.md §3.
-- Source-of-truth tables only; FTS tables are derived and can be rebuilt.

CREATE TABLE principals (
    id            TEXT PRIMARY KEY,
    kind          TEXT NOT NULL CHECK (kind IN ('user','character','app','agent')),
    display_name  TEXT NOT NULL,
    created_at    TEXT NOT NULL,
    archived_at   TEXT
);

CREATE TABLE external_identities (
    id            TEXT PRIMARY KEY,
    platform      TEXT NOT NULL,
    external_id   TEXT NOT NULL,
    principal_id  TEXT NOT NULL REFERENCES principals(id),
    confirmed     INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT NOT NULL,
    UNIQUE (platform, external_id)
);

CREATE TABLE namespaces (
    id                  TEXT PRIMARY KEY,
    kind                TEXT NOT NULL CHECK (kind IN ('global','character','character_self','project','session')),
    owner_principal_id  TEXT REFERENCES principals(id),
    title               TEXT NOT NULL,
    created_at          TEXT NOT NULL
);

CREATE TABLE grants (
    id            TEXT PRIMARY KEY,
    principal_id  TEXT NOT NULL REFERENCES principals(id),
    target_kind   TEXT NOT NULL CHECK (target_kind IN ('namespace','collection')),
    target_id     TEXT NOT NULL,
    can_read      INTEGER NOT NULL DEFAULT 0,
    can_propose   INTEGER NOT NULL DEFAULT 0,
    can_write     INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT NOT NULL,
    revoked_at    TEXT
);
CREATE INDEX grants_active ON grants(principal_id, target_kind, target_id) WHERE revoked_at IS NULL;

CREATE TABLE characters (
    id                        TEXT PRIMARY KEY REFERENCES principals(id),
    current_persona_version   INTEGER NOT NULL DEFAULT 1,
    character_namespace_id    TEXT NOT NULL REFERENCES namespaces(id),
    self_namespace_id         TEXT NOT NULL REFERENCES namespaces(id),
    avatar_file_id            TEXT,
    settings_json             TEXT NOT NULL DEFAULT '{}',
    card_extensions_json      TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE persona_versions (
    id                  TEXT PRIMARY KEY,
    character_id        TEXT NOT NULL REFERENCES characters(id),
    version             INTEGER NOT NULL,
    fields_json         TEXT NOT NULL,
    locked_fields_json  TEXT NOT NULL DEFAULT '[]',
    reason              TEXT NOT NULL DEFAULT '',
    author              TEXT NOT NULL CHECK (author IN ('user','dreaming','import')),
    created_at          TEXT NOT NULL,
    UNIQUE (character_id, version)
);

CREATE TABLE sessions (
    id                   TEXT PRIMARY KEY,
    namespace_id         TEXT REFERENCES namespaces(id),
    platform             TEXT NOT NULL,
    external_session_id  TEXT,
    character_id         TEXT REFERENCES characters(id),
    started_at           TEXT NOT NULL,
    UNIQUE (platform, external_session_id)
);

CREATE TABLE import_batches (
    id           TEXT PRIMARY KEY,
    kind         TEXT NOT NULL,
    source_name  TEXT NOT NULL,
    stats_json   TEXT NOT NULL DEFAULT '{}',
    created_at   TEXT NOT NULL,
    reverted_at  TEXT
);

CREATE TABLE raw_events (
    id                   TEXT PRIMARY KEY,
    session_id           TEXT NOT NULL REFERENCES sessions(id),
    platform             TEXT NOT NULL,
    external_event_id    TEXT,
    sender_principal_id  TEXT REFERENCES principals(id),
    role                 TEXT NOT NULL CHECK (role IN ('user','assistant','system','tool')),
    content              TEXT NOT NULL,
    occurred_at          TEXT NOT NULL,
    ingested_at          TEXT NOT NULL,
    content_hash         TEXT NOT NULL,
    import_batch_id      TEXT REFERENCES import_batches(id)
);
-- Idempotency: the same platform message, or the same content at the same time in the same session, is stored once.
CREATE UNIQUE INDEX raw_events_external ON raw_events(platform, external_event_id) WHERE external_event_id IS NOT NULL;
CREATE UNIQUE INDEX raw_events_content ON raw_events(session_id, content_hash, occurred_at);

CREATE TABLE change_sets (
    id           TEXT PRIMARY KEY,
    job_id       TEXT,
    summary      TEXT NOT NULL DEFAULT '',
    created_at   TEXT NOT NULL,
    reverted_at  TEXT
);

CREATE TABLE memories (
    id               TEXT PRIMARY KEY,
    namespace_id     TEXT NOT NULL REFERENCES namespaces(id),
    kind             TEXT NOT NULL,
    content          TEXT NOT NULL,
    realm            TEXT NOT NULL,           -- reality | character_self | fiction:<world>
    epistemic        TEXT NOT NULL CHECK (epistemic IN ('user_confirmed','user_stated','ai_inferred','speculative')),
    temporal         TEXT NOT NULL CHECK (temporal IN ('timeless','planned','ongoing','completed','expired')),
    valid_from       TEXT,
    valid_to         TEXT,
    occurred_at      TEXT,
    importance       REAL NOT NULL DEFAULT 0.5,
    stability        REAL NOT NULL DEFAULT 0.5,
    activation       REAL NOT NULL DEFAULT 1.0,
    pinned           INTEGER NOT NULL DEFAULT 0,
    locked           INTEGER NOT NULL DEFAULT 0,
    visibility       TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private','shareable','public')),
    supersedes_id    TEXT REFERENCES memories(id),
    current_version  INTEGER NOT NULL DEFAULT 1,
    created_at       TEXT NOT NULL,
    updated_at       TEXT NOT NULL,
    deleted_at       TEXT
);
CREATE INDEX memories_ns ON memories(namespace_id) WHERE deleted_at IS NULL;

CREATE TABLE memory_versions (
    id             TEXT PRIMARY KEY,
    memory_id      TEXT NOT NULL REFERENCES memories(id),
    version        INTEGER NOT NULL,
    snapshot_json  TEXT NOT NULL,
    author_kind    TEXT NOT NULL,
    author_id      TEXT,
    change_set_id  TEXT REFERENCES change_sets(id),
    reason         TEXT NOT NULL DEFAULT '',
    created_at     TEXT NOT NULL,
    UNIQUE (memory_id, version)
);

CREATE TABLE memory_sources (
    memory_id    TEXT NOT NULL REFERENCES memories(id),
    source_kind  TEXT NOT NULL CHECK (source_kind IN ('event','document_chunk','memory','manual')),
    source_id    TEXT NOT NULL,
    PRIMARY KEY (memory_id, source_kind, source_id)
);

-- Derived index (rebuildable). Trigram tokenizer works for CJK text without a word segmenter.
CREATE VIRTUAL TABLE memories_fts USING fts5(content, content='memories', content_rowid='rowid', tokenize='trigram');
CREATE TRIGGER memories_ai AFTER INSERT ON memories BEGIN
    INSERT INTO memories_fts(rowid, content) VALUES (new.rowid, new.content);
END;
CREATE TRIGGER memories_ad AFTER DELETE ON memories BEGIN
    INSERT INTO memories_fts(memories_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
END;
CREATE TRIGGER memories_au AFTER UPDATE OF content ON memories BEGIN
    INSERT INTO memories_fts(memories_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
    INSERT INTO memories_fts(rowid, content) VALUES (new.rowid, new.content);
END;

CREATE TABLE files (
    id           TEXT PRIMARY KEY,
    sha256       TEXT NOT NULL UNIQUE,
    size         INTEGER NOT NULL,
    mime         TEXT NOT NULL,
    stored_path  TEXT NOT NULL,
    created_at   TEXT NOT NULL
);

CREATE TABLE documents (
    id               TEXT PRIMARY KEY,
    title            TEXT NOT NULL,
    source_kind      TEXT NOT NULL CHECK (source_kind IN ('upload','folder','external')),
    source_uri       TEXT,
    current_version  INTEGER NOT NULL DEFAULT 1,
    created_at       TEXT NOT NULL,
    deleted_at       TEXT
);

CREATE TABLE document_versions (
    id           TEXT PRIMARY KEY,
    document_id  TEXT NOT NULL REFERENCES documents(id),
    version      INTEGER NOT NULL,
    file_id      TEXT NOT NULL REFERENCES files(id),
    parsed_at    TEXT,
    index_state  TEXT NOT NULL DEFAULT 'pending',
    UNIQUE (document_id, version)
);

CREATE TABLE collections (
    id                  TEXT PRIMARY KEY,
    kind                TEXT NOT NULL,
    title               TEXT NOT NULL,
    owner_principal_id  TEXT REFERENCES principals(id),
    created_at          TEXT NOT NULL
);

CREATE TABLE collection_documents (
    collection_id  TEXT NOT NULL REFERENCES collections(id),
    document_id    TEXT NOT NULL REFERENCES documents(id),
    PRIMARY KEY (collection_id, document_id)
);

CREATE TABLE chunks (
    id                   TEXT PRIMARY KEY,
    document_version_id  TEXT NOT NULL REFERENCES document_versions(id),
    ordinal              INTEGER NOT NULL,
    content              TEXT NOT NULL,
    token_count          INTEGER NOT NULL DEFAULT 0
);
CREATE VIRTUAL TABLE chunks_fts USING fts5(content, content='chunks', content_rowid='rowid', tokenize='trigram');
CREATE TRIGGER chunks_ai AFTER INSERT ON chunks BEGIN
    INSERT INTO chunks_fts(rowid, content) VALUES (new.rowid, new.content);
END;
CREATE TRIGGER chunks_ad AFTER DELETE ON chunks BEGIN
    INSERT INTO chunks_fts(chunks_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
END;

CREATE TABLE jobs (
    id            TEXT PRIMARY KEY,
    kind          TEXT NOT NULL,
    payload_json  TEXT NOT NULL DEFAULT '{}',
    dedupe_key    TEXT UNIQUE,
    state         TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','done','failed','paused')),
    attempts      INTEGER NOT NULL DEFAULT 0,
    lease_owner   TEXT,
    lease_until   TEXT,
    run_after     TEXT,
    created_at    TEXT NOT NULL,
    finished_at   TEXT,
    error         TEXT
);

CREATE TABLE watermarks (
    job_kind       TEXT NOT NULL,
    scope_id       TEXT NOT NULL,
    last_event_id  TEXT NOT NULL,
    PRIMARY KEY (job_kind, scope_id)
);

CREATE TABLE access_log (
    id            TEXT PRIMARY KEY,
    principal_id  TEXT NOT NULL,
    action        TEXT NOT NULL,
    target_kind   TEXT NOT NULL,
    target_id     TEXT NOT NULL,
    at            TEXT NOT NULL
);

CREATE TABLE egress_log (
    id              TEXT PRIMARY KEY,
    provider        TEXT NOT NULL,
    model           TEXT NOT NULL,
    purpose         TEXT NOT NULL,
    item_refs_json  TEXT NOT NULL DEFAULT '[]',
    tokens_in       INTEGER,
    tokens_out      INTEGER,
    at              TEXT NOT NULL
);

CREATE TABLE instance_meta (
    key    TEXT PRIMARY KEY,
    value  TEXT NOT NULL
);
