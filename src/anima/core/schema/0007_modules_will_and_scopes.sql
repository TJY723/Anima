-- 0007: Modular soul capability switches, Will module (goals/intentions/preferences), 4-tier scope/audience gate, and recall indexes.

ALTER TABLE soul_profiles ADD COLUMN preset TEXT NOT NULL DEFAULT 'full_soul';
ALTER TABLE soul_profiles ADD COLUMN modules_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE soul_profiles ADD COLUMN core_values_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE soul_profiles ADD COLUMN self_narrative TEXT NOT NULL DEFAULT '';
ALTER TABLE soul_profiles ADD COLUMN will_autonomy TEXT NOT NULL DEFAULT 'suggest';

ALTER TABLE soul_channels ADD COLUMN audience TEXT NOT NULL DEFAULT 'dm';

CREATE TABLE soul_goals (
    id              TEXT PRIMARY KEY,
    principal_id    TEXT NOT NULL REFERENCES principals(id),
    kind            TEXT NOT NULL CHECK (kind IN ('goal','intention','preference')),
    title           TEXT NOT NULL,
    detail          TEXT NOT NULL DEFAULT '',
    status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','completed','dismissed')),
    priority        REAL NOT NULL DEFAULT 0.6,
    autonomy_hint   TEXT NOT NULL DEFAULT 'suggest' CHECK (autonomy_hint IN ('passive','suggest','proactive')),
    locked          INTEGER NOT NULL DEFAULT 0,
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);
CREATE INDEX soul_goals_principal ON soul_goals(principal_id, status);

CREATE INDEX memories_ns_hot ON memories(namespace_id, deleted_at, temporal, pinned, activation);
