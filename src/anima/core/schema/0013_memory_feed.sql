-- One position per memory, never a second copy of its text.
CREATE TABLE memory_feed (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    memory_id TEXT NOT NULL UNIQUE REFERENCES memories(id) ON DELETE CASCADE
);
INSERT INTO memory_feed(memory_id) SELECT id FROM memories WHERE deleted_at IS NULL ORDER BY created_at, id;
INSERT INTO instance_meta(key, value) VALUES ('memory_feed_epoch', '0');

CREATE TRIGGER feed_add AFTER INSERT ON memories BEGIN
    INSERT INTO memory_feed(memory_id) VALUES (NEW.id);
END;

CREATE TRIGGER feed_change AFTER UPDATE OF current_version, deleted_at, locked, activation, recall_count, supersedes_id ON memories BEGIN
    INSERT INTO memory_feed(memory_id) VALUES (NEW.id)
    ON CONFLICT(memory_id) DO UPDATE SET seq=excluded.seq;
END;

-- Hard deletion erases even the identifier. Older clients must discard their cache.
CREATE TRIGGER feed_reset AFTER DELETE ON memories BEGIN
    UPDATE instance_meta SET value=value+1 WHERE key='memory_feed_epoch';
END;

-- Labels come from joins and may change without touching a memory.
CREATE TRIGGER feed_principal_label AFTER UPDATE OF display_name ON principals
WHEN NEW.display_name <> OLD.display_name AND EXISTS (
    SELECT 1 FROM namespaces WHERE owner_principal_id=NEW.id
) BEGIN
    UPDATE instance_meta SET value=value+1 WHERE key='memory_feed_epoch';
END;

CREATE TRIGGER feed_namespace_label AFTER UPDATE OF title, owner_principal_id ON namespaces
WHEN NEW.title <> OLD.title OR NEW.owner_principal_id IS NOT OLD.owner_principal_id BEGIN
    UPDATE instance_meta SET value=value+1 WHERE key='memory_feed_epoch';
END;
