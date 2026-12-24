-- The owner and several companions at one table. What is said here stays out of `raw_events`, because
-- those lines belong to one companion each, and out of `memories`. Only those who were present heard it.
CREATE TABLE tables_together (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
CREATE TABLE table_seats (
    table_id    TEXT NOT NULL REFERENCES tables_together(id) ON DELETE CASCADE,
    soul_id     TEXT NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
    seat        INTEGER NOT NULL,
    PRIMARY KEY(table_id, soul_id)
);
CREATE INDEX table_seats_by_soul ON table_seats(soul_id);
CREATE TABLE table_lines (
    seq         INTEGER PRIMARY KEY AUTOINCREMENT,
    id          TEXT NOT NULL UNIQUE,
    table_id    TEXT NOT NULL REFERENCES tables_together(id) ON DELETE CASCADE,
    turn        TEXT NOT NULL,
    soul_id     TEXT REFERENCES principals(id) ON DELETE CASCADE,  -- NULL: the owner
    text        TEXT NOT NULL,
    refs_json   TEXT NOT NULL DEFAULT '[]',
    at          TEXT NOT NULL
);
CREATE INDEX table_lines_recent ON table_lines(table_id, seq);
-- Sending a turn again never keeps the same words twice, and nobody speaks twice in one turn.
CREATE UNIQUE INDEX table_lines_once ON table_lines(table_id, turn, COALESCE(soul_id, ''));
CREATE TABLE table_heard (
    line_id     TEXT NOT NULL REFERENCES table_lines(id) ON DELETE CASCADE,
    soul_id     TEXT NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
    PRIMARY KEY(soul_id, line_id)
);
CREATE INDEX table_heard_by_line ON table_heard(line_id);
