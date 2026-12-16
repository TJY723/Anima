-- A null receipt predates counting or has not made a request. Zero is a real miss.
ALTER TABLE dsh_links ADD COLUMN last_recall_count INTEGER CHECK (last_recall_count BETWEEN 0 AND 4);
