-- 0003: ModelGateway, outbound transparency, candidate review queue, and reversible dream change sets.

CREATE TABLE model_providers (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    kind        TEXT NOT NULL CHECK (kind IN ('openai_compatible','ollama')),
    base_url    TEXT NOT NULL,
    key_hint    TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);

CREATE TABLE settings (
    key         TEXT PRIMARY KEY,
    value_json  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);

ALTER TABLE egress_log ADD COLUMN status TEXT NOT NULL DEFAULT 'ok';
ALTER TABLE egress_log ADD COLUMN duration_ms INTEGER;
ALTER TABLE egress_log ADD COLUMN error TEXT;
CREATE INDEX egress_log_at ON egress_log(at DESC);

ALTER TABLE watermarks ADD COLUMN last_rowid INTEGER NOT NULL DEFAULT 0;
ALTER TABLE watermarks ADD COLUMN updated_at TEXT;

ALTER TABLE change_sets ADD COLUMN kind TEXT NOT NULL DEFAULT 'dream';
ALTER TABLE change_sets ADD COLUMN character_id TEXT REFERENCES characters(id);
ALTER TABLE change_sets ADD COLUMN stats_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE change_sets ADD COLUMN watermarks_before_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE change_sets ADD COLUMN completed_at TEXT;

CREATE TABLE change_set_items (
    id                  TEXT PRIMARY KEY,
    change_set_id       TEXT NOT NULL REFERENCES change_sets(id),
    action              TEXT NOT NULL CHECK (action IN ('create_memory','merge_memory','propose_candidate','expire_memory')),
    target_id           TEXT NOT NULL,
    before_version      INTEGER,
    after_version       INTEGER,
    added_sources_json  TEXT NOT NULL DEFAULT '[]',
    detail_json         TEXT NOT NULL DEFAULT '{}',
    created_at          TEXT NOT NULL
);
CREATE INDEX change_set_items_chg ON change_set_items(change_set_id);

CREATE TABLE memory_candidates (
    id                     TEXT PRIMARY KEY,
    change_set_id          TEXT REFERENCES change_sets(id),
    namespace_id           TEXT NOT NULL REFERENCES namespaces(id),
    character_id           TEXT REFERENCES characters(id),
    kind                   TEXT NOT NULL,
    content                TEXT NOT NULL,
    realm                  TEXT NOT NULL,
    epistemic              TEXT NOT NULL CHECK (epistemic IN ('user_confirmed','user_stated','ai_inferred','speculative')),
    temporal               TEXT NOT NULL CHECK (temporal IN ('timeless','planned','ongoing','completed','expired')),
    importance             REAL NOT NULL DEFAULT 0.5,
    occurred_at            TEXT,
    confidence             REAL NOT NULL DEFAULT 0.5,
    rationale              TEXT NOT NULL DEFAULT '',
    conflict_memory_id     TEXT REFERENCES memories(id),
    source_event_ids_json  TEXT NOT NULL DEFAULT '[]',
    fingerprint            TEXT NOT NULL,
    status                 TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected','reverted')),
    resolved_memory_id     TEXT REFERENCES memories(id),
    created_at             TEXT NOT NULL,
    resolved_at            TEXT
);
CREATE INDEX memory_candidates_status ON memory_candidates(status, created_at DESC);
CREATE INDEX memory_candidates_fp ON memory_candidates(fingerprint);
