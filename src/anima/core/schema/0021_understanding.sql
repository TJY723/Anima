-- Only attributed, unpaused, direct messages received after upgrade are indexed.
CREATE TABLE relationship_insights (
    event_id TEXT PRIMARY KEY REFERENCES relationship_sources(event_id) ON DELETE CASCADE,
    category TEXT NOT NULL,
    term TEXT NOT NULL,
    meaning TEXT NOT NULL,
    situation TEXT NOT NULL DEFAULT ''
);
CREATE TABLE insight_revisions (
    event_id TEXT NOT NULL REFERENCES relationship_insights(event_id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    meaning TEXT NOT NULL,
    corrected_at TEXT NOT NULL,
    PRIMARY KEY(event_id,revision)
);
ALTER TABLE dsh_links ADD COLUMN project_id TEXT REFERENCES namespaces(id);
ALTER TABLE dsh_links ADD COLUMN project_write INTEGER NOT NULL DEFAULT 0 CHECK(project_write IN (0,1));

-- Keep the audit trail. Reject historical grants into another companion's private space.
UPDATE grants SET revoked_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE revoked_at IS NULL AND target_kind='namespace' AND EXISTS (
    SELECT 1 FROM namespaces n JOIN principals p ON p.id=n.owner_principal_id
    WHERE n.id=grants.target_id AND p.kind IN ('character','agent','app')
    AND n.kind IN ('character','character_self','project') AND p.id<>grants.principal_id
);
CREATE TABLE insight_mentions (
    event_id TEXT PRIMARY KEY REFERENCES relationship_sources(event_id) ON DELETE CASCADE,
    definition_id TEXT NOT NULL REFERENCES relationship_insights(event_id) ON DELETE CASCADE
);
CREATE INDEX insight_occurrences ON insight_mentions(definition_id);
