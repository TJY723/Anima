-- How a companion talks, wherever they talk. Tone and initiative towards one person stay in relationship_settings.
CREATE TABLE soul_manner (
    soul_id     TEXT PRIMARY KEY REFERENCES principals(id) ON DELETE CASCADE,
    manner_json TEXT NOT NULL,
    revision    INTEGER NOT NULL DEFAULT 1,
    updated_at  TEXT NOT NULL
);

-- What the owner asks of one model, whoever speaks through it.
CREATE TABLE model_notes (
    model       TEXT PRIMARY KEY,
    note        TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);

-- The last things a companion said, to keep a favourite phrase from coming up every time.
CREATE INDEX raw_events_speaker ON raw_events(sender_principal_id, occurred_at);
