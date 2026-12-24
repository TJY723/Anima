-- An empty marker is deliberate. Older chats and messages received while learning
-- was disabled never become eligible when a model is added or the setting changes.
ALTER TABLE relationship_sources ADD COLUMN interpretation_ms INTEGER;
ALTER TABLE relationship_moments ADD COLUMN change_set_id TEXT REFERENCES change_sets(id) ON DELETE SET NULL;
CREATE INDEX relationship_interpretations ON relationship_moments(change_set_id) WHERE change_set_id IS NOT NULL;
