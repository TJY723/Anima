-- User edits, including lock and recycle-bin changes, are versioned independently of rehearsal.
ALTER TABLE memories ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
CREATE INDEX memories_trash ON memories(deleted_at DESC) WHERE deleted_at IS NOT NULL;

CREATE INDEX access_memory_time ON access_log(target_id, at DESC) WHERE target_kind='memory';
INSERT INTO instance_meta(key, value) VALUES ('memories_version', '0');

CREATE TRIGGER memory_insert_digest AFTER INSERT ON memories BEGIN
    UPDATE instance_meta SET value=value+1 WHERE key='memories_version';
    DELETE FROM digests WHERE scope_id='snapshot' OR scope_id=(
        SELECT CASE WHEN kind='global' THEN 'global' ELSE owner_principal_id END
        FROM namespaces WHERE id=NEW.namespace_id
    );
END;

CREATE TRIGGER memory_edit_digest AFTER UPDATE OF current_version, deleted_at, locked ON memories BEGIN
    UPDATE memories SET revision=OLD.revision+1 WHERE id=NEW.id;
    UPDATE instance_meta SET value=value+1 WHERE key='memories_version';
    DELETE FROM digests WHERE scope_id='snapshot' OR scope_id=(
        SELECT CASE WHEN kind='global' THEN 'global' ELSE owner_principal_id END
        FROM namespaces WHERE id=NEW.namespace_id
    );
    DELETE FROM embeddings WHERE target_kind='memory' AND target_id=NEW.id
        AND (NEW.content<>OLD.content OR NEW.deleted_at IS NOT NULL);
END;

-- The undo record holds identifiers only. Its content comes from the original version.
CREATE TABLE memory_merges (
    memory_id TEXT PRIMARY KEY REFERENCES memories(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    previous_version INTEGER NOT NULL,
    members_json TEXT NOT NULL
);
