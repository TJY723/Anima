-- App token revocation and backup recovery invalidate these links too.
-- Identity IDs are snapshots. Rebinding an account produces a different ID.
CREATE TABLE astrbot_links (
    token_id         TEXT PRIMARY KEY REFERENCES app_tokens(id),
    adapter_id       TEXT NOT NULL,
    platform         TEXT NOT NULL CHECK(platform IN ('qq','wechat')),
    account_ids      TEXT NOT NULL,
    mode             TEXT NOT NULL CHECK(mode IN ('recall','capture','both')),
    last_recall_at   TEXT,
    last_capture_at  TEXT
);
