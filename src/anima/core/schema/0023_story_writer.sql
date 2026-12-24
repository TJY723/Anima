ALTER TABLE story_edits ADD COLUMN phrase TEXT;
ALTER TABLE story_edits ADD COLUMN interpretation TEXT;

-- An authorization pins a single soul, topic, style, model and endpoint.
CREATE TABLE story_grants (
    soul_id TEXT NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
    topic TEXT NOT NULL,
    role TEXT NOT NULL,
    binding TEXT NOT NULL,
    grant_id TEXT NOT NULL,
    last_basis TEXT NOT NULL,
    check_after INTEGER NOT NULL,
    notice TEXT NOT NULL DEFAULT '',
    PRIMARY KEY(soul_id,topic)
);
CREATE TABLE story_drafts (
    id TEXT PRIMARY KEY,
    soul_id TEXT NOT NULL REFERENCES principals(id) ON DELETE CASCADE,
    topic TEXT NOT NULL,
    position INTEGER NOT NULL,
    basis TEXT NOT NULL,
    model TEXT NOT NULL,
    written_at TEXT NOT NULL,
    body TEXT NOT NULL,
    UNIQUE(soul_id,topic,position)
);
-- Hold local source IDs only. An edit or withdrawal invalidates the whole derived text.
CREATE TABLE story_links (
    draft_id TEXT NOT NULL REFERENCES story_drafts(id) ON DELETE CASCADE,
    source_id TEXT NOT NULL,
    PRIMARY KEY(source_id,draft_id)
);
CREATE INDEX story_links_by_draft ON story_links(draft_id);
CREATE TRIGGER story_story_edits_insert AFTER INSERT ON story_edits BEGIN
    DELETE FROM story_drafts WHERE id IN (
        SELECT draft_id FROM story_links WHERE source_id=COALESCE(NEW.event_id,NEW.memory_id)
    );
END;
CREATE TRIGGER story_story_edits_update AFTER UPDATE ON story_edits BEGIN
    DELETE FROM story_drafts WHERE id IN (
        SELECT draft_id FROM story_links WHERE source_id=COALESCE(NEW.event_id,NEW.memory_id)
    );
END;
CREATE TRIGGER story_relationship_sources_update AFTER UPDATE OF excluded ON relationship_sources BEGIN
    DELETE FROM story_drafts WHERE id IN (
        SELECT draft_id FROM story_links WHERE source_id=NEW.event_id
    );
END;
CREATE TRIGGER story_relationship_sources_delete AFTER DELETE ON relationship_sources BEGIN
    DELETE FROM story_drafts WHERE id IN (
        SELECT draft_id FROM story_links WHERE source_id=OLD.event_id
    );
END;
CREATE TRIGGER story_relationship_moments_update AFTER UPDATE OF correction ON relationship_moments BEGIN
    DELETE FROM story_drafts WHERE id IN (
        SELECT draft_id FROM story_links WHERE source_id=NEW.event_id
    );
END;
CREATE TRIGGER story_insight_revisions_insert AFTER INSERT ON insight_revisions BEGIN
    DELETE FROM story_drafts WHERE id IN (
        SELECT draft_id FROM story_links WHERE source_id=NEW.event_id
    );
END;
CREATE TRIGGER story_memories_update AFTER UPDATE OF deleted_at, temporal, current_version ON memories BEGIN
    DELETE FROM story_drafts WHERE id IN (
        SELECT draft_id FROM story_links WHERE source_id=NEW.id
    );
END;
CREATE TRIGGER story_memories_delete AFTER DELETE ON memories BEGIN
    DELETE FROM story_drafts WHERE id IN (
        SELECT draft_id FROM story_links WHERE source_id=OLD.id
    );
END;
