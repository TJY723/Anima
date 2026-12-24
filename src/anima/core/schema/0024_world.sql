-- What companions do among themselves. This is a separate world: nothing here is a
-- fact about the owner, so none of it is stored in memories, digests or relationships.
CREATE TABLE world_scenes (
    id          TEXT PRIMARY KEY,
    topic       TEXT NOT NULL DEFAULT '',
    title       TEXT NOT NULL DEFAULT '',
    origin      TEXT NOT NULL CHECK(origin IN ('auto','manual')),
    state       TEXT NOT NULL CHECK(state IN ('live','done','cut')),
    model       TEXT NOT NULL,
    started_at  TEXT NOT NULL,
    ended_at    TEXT
);
CREATE INDEX world_scenes_recent ON world_scenes(started_at);
CREATE TABLE world_cast (
    scene_id    TEXT NOT NULL REFERENCES world_scenes(id) ON DELETE CASCADE,
    soul_id     TEXT NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
    seat        INTEGER NOT NULL,
    PRIMARY KEY(scene_id, soul_id)
);
CREATE INDEX world_cast_by_soul ON world_cast(soul_id, scene_id);
CREATE TABLE world_lines (
    scene_id    TEXT NOT NULL REFERENCES world_scenes(id) ON DELETE CASCADE,
    seq         INTEGER NOT NULL,
    soul_id     TEXT NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
    text        TEXT NOT NULL,
    at          TEXT NOT NULL,
    PRIMARY KEY(scene_id, seq)
);
-- Each companion keeps its own account of a conversation. Deleting the conversation
-- also removes what everyone took away from it.
CREATE TABLE world_memories (
    id          TEXT PRIMARY KEY,
    scene_id    TEXT NOT NULL REFERENCES world_scenes(id) ON DELETE CASCADE,
    soul_id     TEXT NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
    text        TEXT NOT NULL,
    at          TEXT NOT NULL
);
CREATE INDEX world_memories_by_soul ON world_memories(soul_id, at);
CREATE TABLE world_views (
    scene_id    TEXT NOT NULL REFERENCES world_scenes(id) ON DELETE CASCADE,
    soul_id     TEXT NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
    other_id    TEXT NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
    text        TEXT NOT NULL,
    at          TEXT NOT NULL,
    PRIMARY KEY(scene_id, soul_id, other_id)
);
CREATE INDEX world_views_latest ON world_views(soul_id, other_id, at);
