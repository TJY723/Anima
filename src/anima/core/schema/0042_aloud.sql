-- When a companion speaks in QQ instead of typing, and with whose voice. No sound is stored, and no words of one.
-- "quiet" counts the answers since the last one spoken. "planned_at" allows one recording for one answer.
CREATE TABLE soul_aloud (
    soul_id     TEXT PRIMARY KEY REFERENCES principals(id) ON DELETE CASCADE,
    often       TEXT NOT NULL DEFAULT 'asked' CHECK (often IN ('off','asked','some','always')),
    source      TEXT NOT NULL DEFAULT 'own' CHECK (source IN ('own','bot')),
    quiet       INTEGER NOT NULL DEFAULT 99,
    planned_at  TEXT,
    planned_as  TEXT NOT NULL DEFAULT '',
    said_at     TEXT,
    hushed_at   TEXT,
    trouble     TEXT NOT NULL DEFAULT '',
    revision    INTEGER NOT NULL DEFAULT 0,
    updated_at  TEXT NOT NULL
);
-- What the plugin on the other side can do: nothing known, send a recording, has a voice of its own, or already reads everything aloud.
ALTER TABLE astrbot_links ADD COLUMN voice TEXT NOT NULL DEFAULT '' CHECK (voice IN ('','own','bot','host'));
