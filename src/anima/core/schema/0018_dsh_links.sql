-- An authorization starts as a short-lived pairing, then binds to one opaque workspace.
-- Only hashes are persisted. Restoring a backup revokes app_tokens, including DSH grants.
CREATE TABLE dsh_links (
    token_id        TEXT PRIMARY KEY REFERENCES app_tokens(id),
    mode            TEXT NOT NULL CHECK(mode IN ('memory', 'soul')),
    can_write       INTEGER NOT NULL CHECK(can_write IN (0,1)),
    include_global  INTEGER NOT NULL CHECK(include_global IN (0,1)),
    workspace_hash  TEXT,
    last_recall_at  TEXT,
    last_capture_at TEXT
);

-- In memory-only mode no transcript is kept, including for a repeated delivery.
CREATE TABLE dsh_receipts (
    receipt TEXT PRIMARY KEY,
    created_at TEXT NOT NULL
);
