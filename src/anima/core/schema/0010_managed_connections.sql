-- Only the digest of our own configuration block is kept. Client credentials
-- remain revocable separately from tokens issued manually for the same agent.
CREATE TABLE managed_connections (
    client_id TEXT PRIMARY KEY,
    token_id TEXT REFERENCES app_tokens(id),
    entry_hash TEXT NOT NULL
);
