-- Compatibility path for clients submitting a batch to SoulService directly.
-- Record even a neutral observation so replaying it cannot keep triggering assessment.
CREATE TABLE soul_affect_seen (
    soul_id TEXT NOT NULL REFERENCES principals(id),
    event_id TEXT NOT NULL,
    PRIMARY KEY (soul_id, event_id)
) WITHOUT ROWID;

INSERT OR IGNORE INTO soul_affect_seen(soul_id, event_id)
SELECT h.principal_id, j.value FROM soul_affect_history h,
    json_each(CASE WHEN json_valid(h.source_event_ids_json) THEN h.source_event_ids_json ELSE '[]' END) j
WHERE j.type='text' AND length(j.value)>0;
