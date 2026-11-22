export const purgeSchema = `
  DROP TRIGGER op_log_no_update;
  CREATE TRIGGER op_log_no_update BEFORE UPDATE ON op_log
  WHEN purge_history_allowed() != 1
    OR NEW.seq IS NOT OLD.seq OR NEW.actor IS NOT OLD.actor
    OR NEW.profile IS NOT OLD.profile OR NEW.outcome IS NOT OLD.outcome
    OR NEW.reason IS NOT OLD.reason OR NEW.from_version IS NOT OLD.from_version
    OR NEW.to_version IS NOT OLD.to_version OR NEW.entity_version IS NOT 1
    OR json_extract(NEW.event, '$.kind') IS NOT 'TaskHistoryRedacted'
    OR json_extract(NEW.event, '$.occurred_at') IS NOT json_extract(OLD.event, '$.occurred_at')
    OR json_extract(NEW.event, '$.original_kind') IS NOT
      CASE WHEN json_extract(OLD.event, '$.kind') = 'TaskHistoryRedacted'
        THEN json_extract(OLD.event, '$.original_kind') ELSE json_extract(OLD.event, '$.kind') END
  BEGIN SELECT RAISE(ABORT, 'op_log is append-only'); END;
  CREATE TABLE purged_tasks (id TEXT PRIMARY KEY NOT NULL) STRICT;
  INSERT OR IGNORE INTO purged_tasks SELECT json_extract(event, '$.task_id')
    FROM op_log WHERE outcome = 'committed' AND json_extract(event, '$.kind') = 'TaskPurged';
  INSERT OR IGNORE INTO purged_tasks SELECT ids.value FROM op_log, json_each(op_log.event, '$.task_ids') AS ids
    WHERE outcome = 'committed' AND json_extract(event, '$.kind') = 'TaskHistoryRedacted'
      AND json_extract(event, '$.original_kind') = 'TaskPurged';
  CREATE TABLE attachment_cleanup (
    profile_key TEXT NOT NULL,
    task_key TEXT NOT NULL,
    PRIMARY KEY(profile_key, task_key)
  ) STRICT, WITHOUT ROWID;
  ${["purged_tasks", "attachment_cleanup"]
    .flatMap((table) =>
      ["INSERT", "UPDATE", "DELETE"].map(
        (action) => `
    CREATE TRIGGER ${table}_domain_${action.toLowerCase()} BEFORE ${action} ON ${table}
    WHEN domain_write_allowed() != 1
    BEGIN SELECT RAISE(ABORT, 'domain writes only'); END;
  `,
      ),
    )
    .join("")}
`;
