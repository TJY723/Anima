-- What it is like outside. A city is only ever chosen by the owner, and all that is sent to ask about it is
-- a position rounded to about ten kilometres. The owner's own city is kept once, under settings 'outside.place'.
-- mode: in the same city as the owner, in one of its own, or not looking out at all.
CREATE TABLE soul_outside (
    soul_id     TEXT PRIMARY KEY REFERENCES principals(id) ON DELETE CASCADE,
    mode        TEXT NOT NULL DEFAULT 'same' CHECK (mode IN ('same','own','off')),
    place_json  TEXT,
    updated_at  TEXT NOT NULL,
    CHECK (mode!='own' OR place_json IS NOT NULL)
);
-- The last forecast for a position. Shared by everyone who lives there, and dropped when nobody does.
CREATE TABLE weather (
    spot        TEXT PRIMARY KEY,
    sky_json    TEXT NOT NULL,
    fetched_at  TEXT NOT NULL
);
