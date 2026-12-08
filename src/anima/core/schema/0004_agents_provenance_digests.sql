-- 0004: First-class agents/plugins, platform provenance on memories, auto-digests, and server-ready API tokens.

CREATE TABLE agents (
    id             TEXT PRIMARY KEY REFERENCES principals(id),
    slug           TEXT NOT NULL UNIQUE,
    platform       TEXT NOT NULL,
    category       TEXT NOT NULL DEFAULT 'agent' CHECK (category IN ('agent','plugin','app')),
    description    TEXT NOT NULL DEFAULT '',
    namespace_id   TEXT NOT NULL REFERENCES namespaces(id),
    auto_created   INTEGER NOT NULL DEFAULT 0,
    last_seen_at   TEXT,
    settings_json  TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE app_tokens (
    id            TEXT PRIMARY KEY,
    principal_id  TEXT NOT NULL REFERENCES principals(id),
    token_hash    TEXT NOT NULL UNIQUE,
    token_prefix  TEXT NOT NULL,
    label         TEXT NOT NULL DEFAULT '',
    created_at    TEXT NOT NULL,
    last_used_at  TEXT,
    revoked_at    TEXT
);
CREATE INDEX app_tokens_principal ON app_tokens(principal_id) WHERE revoked_at IS NULL;

ALTER TABLE memories ADD COLUMN source_platform TEXT NOT NULL DEFAULT '';
ALTER TABLE memories ADD COLUMN source_agent_id TEXT REFERENCES principals(id);
CREATE INDEX memories_platform ON memories(source_platform) WHERE deleted_at IS NULL;

CREATE TABLE digests (
    scope_id         TEXT PRIMARY KEY,
    scope_kind       TEXT NOT NULL CHECK (scope_kind IN ('global','character','agent')),
    summary          TEXT NOT NULL,
    highlights_json  TEXT NOT NULL DEFAULT '[]',
    memory_count     INTEGER NOT NULL DEFAULT 0,
    source_hash      TEXT NOT NULL DEFAULT '',
    generated_by     TEXT NOT NULL DEFAULT 'local' CHECK (generated_by IN ('local','llm')),
    updated_at       TEXT NOT NULL
);
