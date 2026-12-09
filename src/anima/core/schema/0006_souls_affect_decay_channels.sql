-- 0006: Independent Multi-Soul profiles (affect, runtime eco/deep mode), cross-platform/group channels, and forgetting/rehearsal lifecycle.

CREATE TABLE soul_profiles (
    principal_id    TEXT PRIMARY KEY REFERENCES principals(id),
    soul_type       TEXT NOT NULL CHECK (soul_type IN ('character','assistant')),
    default_mode    TEXT NOT NULL DEFAULT 'eco' CHECK (default_mode IN ('eco','deep')),
    affect_enabled  INTEGER NOT NULL DEFAULT 1,
    mood            TEXT NOT NULL DEFAULT '平静',
    mood_note       TEXT NOT NULL DEFAULT '',
    warmth          REAL NOT NULL DEFAULT 0.55,
    trust           REAL NOT NULL DEFAULT 0.60,
    impression      TEXT NOT NULL DEFAULT '',
    affect_locked   INTEGER NOT NULL DEFAULT 0,
    updated_at      TEXT NOT NULL
);

CREATE TABLE soul_affect_history (
    id                     TEXT PRIMARY KEY,
    principal_id           TEXT NOT NULL REFERENCES principals(id),
    mood                   TEXT NOT NULL,
    mood_note              TEXT NOT NULL DEFAULT '',
    warmth                 REAL NOT NULL,
    trust                  REAL NOT NULL,
    impression             TEXT NOT NULL DEFAULT '',
    author                 TEXT NOT NULL CHECK (author IN ('user','dreaming','conversation','system')),
    reason                 TEXT NOT NULL DEFAULT '',
    source_event_ids_json  TEXT NOT NULL DEFAULT '[]',
    created_at             TEXT NOT NULL
);
CREATE INDEX soul_affect_hist_principal ON soul_affect_history(principal_id, created_at DESC);

CREATE TABLE soul_channels (
    id              TEXT PRIMARY KEY,
    principal_id    TEXT NOT NULL REFERENCES principals(id),
    platform        TEXT NOT NULL,
    channel_key     TEXT NOT NULL,
    label           TEXT NOT NULL,
    last_active_at  TEXT,
    message_count   INTEGER NOT NULL DEFAULT 0,
    created_at      TEXT NOT NULL,
    UNIQUE (principal_id, platform, channel_key)
);
CREATE INDEX soul_channels_principal ON soul_channels(principal_id);

ALTER TABLE memories ADD COLUMN last_recalled_at TEXT;
ALTER TABLE memories ADD COLUMN recall_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE memories ADD COLUMN emotion_tag TEXT NOT NULL DEFAULT '';
ALTER TABLE memories ADD COLUMN emotion_intensity REAL NOT NULL DEFAULT 0.0;
ALTER TABLE memories ADD COLUMN source_channel TEXT NOT NULL DEFAULT '';

ALTER TABLE sessions ADD COLUMN channel_label TEXT NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN soul_id TEXT REFERENCES principals(id);
CREATE INDEX sessions_soul ON sessions(soul_id);
