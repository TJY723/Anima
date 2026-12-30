-- The page inside AstrBot. Off for every connection made before, because it can read and change what TA remembers.
ALTER TABLE astrbot_links ADD COLUMN room INTEGER NOT NULL DEFAULT 0;
