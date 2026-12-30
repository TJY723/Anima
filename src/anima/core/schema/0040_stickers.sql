-- Stickers the owner gave a companion. "says" is what one means and when it fits, in words: read off the
-- picture by the model for looking, taken from the name of the file, or written by the owner.
CREATE TABLE stickers (
    id         TEXT PRIMARY KEY,
    soul_id    TEXT NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
    file_id    TEXT NOT NULL REFERENCES files(id),
    says       TEXT NOT NULL DEFAULT '',
    kind       TEXT NOT NULL DEFAULT '',
    told_by    TEXT NOT NULL DEFAULT '' CHECK (told_by IN ('','name','model','owner')),
    resting    INTEGER NOT NULL DEFAULT 0 CHECK (resting IN (0,1)),
    revision   INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    UNIQUE (soul_id, file_id)
);
CREATE INDEX stickers_file ON stickers(file_id);

-- "quiet" counts the answers since the last one, so that they never come one after another.
CREATE TABLE soul_stickers (
    soul_id    TEXT PRIMARY KEY REFERENCES principals(id) ON DELETE CASCADE,
    enabled    INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
    often      TEXT NOT NULL DEFAULT 'some' CHECK (often IN ('rare','some','often')),
    quiet      INTEGER NOT NULL DEFAULT 99,
    revision   INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);

-- Which one went out, behind which line. Taking the line back takes this with it.
CREATE TABLE sticker_lines (
    id         TEXT PRIMARY KEY,
    sticker_id TEXT NOT NULL REFERENCES stickers(id) ON DELETE CASCADE,
    soul_id    TEXT NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
    event_id   TEXT REFERENCES raw_events(id) ON DELETE CASCADE,
    place      TEXT NOT NULL,
    sent_at    TEXT NOT NULL
);
CREATE INDEX sticker_lines_event ON sticker_lines(event_id);
CREATE INDEX sticker_lines_soul ON sticker_lines(soul_id, sent_at);
