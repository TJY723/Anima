-- Beside every ready-made choice, the owner's own words. An empty text keeps the choice as it was.
ALTER TABLE person_ties ADD COLUMN how TEXT NOT NULL DEFAULT '';
ALTER TABLE soul_profiles ADD COLUMN will_note TEXT NOT NULL DEFAULT '';
-- Things the owner asked to be reminded of: [{"id","text","days":[0-6, Monday first; empty is every day],"hour"}]
ALTER TABLE soul_life ADD COLUMN asks_json TEXT NOT NULL DEFAULT '[]';
-- A new private line from the owner waits to be felt. Whether it may be read is decided when its turn comes.
CREATE TRIGGER mood_waits AFTER INSERT ON relationship_sources
WHEN NEW.excluded=0 AND EXISTS (
    SELECT 1 FROM raw_events e JOIN instance_meta m ON m.key='owner_id' AND m.value=NEW.person_id
    WHERE e.id=NEW.event_id AND e.role='user' AND e.sender_principal_id=NEW.person_id AND e.import_batch_id IS NULL)
BEGIN
    INSERT INTO mood_due(soul_id,event_id) VALUES (NEW.soul_id,NEW.event_id)
        ON CONFLICT(soul_id) DO UPDATE SET event_id=excluded.event_id;
END;
