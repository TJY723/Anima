-- A tall picture of a companion, kept in the file vault so backups carry it.
-- Removing a companion or a file leaves an empty place, never a broken link.
ALTER TABLE soul_profiles ADD COLUMN portrait_file_id TEXT REFERENCES files(id) ON DELETE SET NULL;
