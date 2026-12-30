-- Words that bring a memory to mind, one per line. A single * keeps it in mind all the time.
ALTER TABLE memories ADD COLUMN cues TEXT NOT NULL DEFAULT '';
CREATE INDEX memories_cued ON memories(namespace_id) WHERE cues<>'' AND deleted_at IS NULL;

-- What to leave out of the answers of one model, whoever speaks through it. "app:astrbot" and the like stand
-- for apps that use a model of their own.
CREATE TABLE model_habits (
    model       TEXT PRIMARY KEY,
    habits_json TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
