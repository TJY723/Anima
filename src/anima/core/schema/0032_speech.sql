-- The voice a companion speaks with. "device" is the computer's own and sends nothing anywhere.
-- Sound itself is never stored, neither what was spoken nor what was heard.
CREATE TABLE soul_speech (
    soul_id     TEXT PRIMARY KEY REFERENCES principals(id) ON DELETE CASCADE,
    engine      TEXT NOT NULL CHECK (engine IN ('off','device','cloud')),
    device      TEXT NOT NULL DEFAULT '',
    voice       TEXT NOT NULL DEFAULT '',
    speed       REAL NOT NULL DEFAULT 1 CHECK (speed BETWEEN 0.5 AND 2),
    auto        INTEGER NOT NULL DEFAULT 0 CHECK (auto IN (0,1)),
    moods       INTEGER NOT NULL DEFAULT 1 CHECK (moods IN (0,1)),
    target_json TEXT,
    revision    INTEGER NOT NULL DEFAULT 1,
    updated_at  TEXT NOT NULL
);
