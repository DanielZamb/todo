// Operation log rows record who acted, when they were written: the kind of the
// actor and, for a Token, its name. A Token renamed or deleted later keeps the
// name it had. A row written before this migration has no recorded kind, and
// reads as `unknown`: the DEFAULT is the whole backfill, so no row is rewritten.
export const actorKindSchema = `
  ALTER TABLE op_log ADD COLUMN actor_kind TEXT NOT NULL DEFAULT 'unknown'
    CHECK (actor_kind IN ('session', 'token', 'owner', 'scheduler', 'anonymous', 'unknown'));
  ALTER TABLE op_log ADD COLUMN actor_label TEXT
    CHECK ((actor_kind = 'token') = (actor_label IS NOT NULL) AND (actor_label IS NULL OR length(actor_label) > 0));

  DROP TRIGGER op_log_no_update;
  CREATE TRIGGER op_log_no_update BEFORE UPDATE ON op_log
  WHEN purge_history_allowed() != 1
    OR NEW.seq IS NOT OLD.seq OR NEW.actor IS NOT OLD.actor
    OR NEW.actor_kind IS NOT OLD.actor_kind OR NEW.actor_label IS NOT OLD.actor_label
    OR NEW.profile IS NOT OLD.profile OR NEW.outcome IS NOT OLD.outcome
    OR NEW.reason IS NOT OLD.reason OR NEW.from_version IS NOT OLD.from_version
    OR NEW.to_version IS NOT OLD.to_version OR NEW.entity_version IS NOT 1
    OR json_extract(NEW.event, '$.kind') IS NOT 'TaskHistoryRedacted'
    OR json_extract(NEW.event, '$.occurred_at') IS NOT json_extract(OLD.event, '$.occurred_at')
    OR json_extract(NEW.event, '$.original_kind') IS NOT
      CASE WHEN json_extract(OLD.event, '$.kind') = 'TaskHistoryRedacted'
        THEN json_extract(OLD.event, '$.original_kind') ELSE json_extract(OLD.event, '$.kind') END
  BEGIN SELECT RAISE(ABORT, 'op_log is append-only'); END;
`;
