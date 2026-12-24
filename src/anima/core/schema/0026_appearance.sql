-- How a companion looks in the owner's own window: colour, scenery and an optional small picture.
-- Empty means the look derived from the name, exactly as before.
ALTER TABLE soul_profiles ADD COLUMN appearance_json TEXT NOT NULL DEFAULT '{}';
