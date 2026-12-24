-- A link reaches group chats and carries the persona only after the owner says so.
-- Existing links keep their private-chat scope.
ALTER TABLE astrbot_links ADD COLUMN persona INTEGER NOT NULL DEFAULT 0;
ALTER TABLE astrbot_links ADD COLUMN group_ids TEXT NOT NULL DEFAULT '[]';
