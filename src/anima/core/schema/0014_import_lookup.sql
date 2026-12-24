-- Repeated imports and batch counts must not scan every earlier conversation.
CREATE INDEX raw_events_batch ON raw_events(import_batch_id, occurred_at)
WHERE import_batch_id IS NOT NULL;
