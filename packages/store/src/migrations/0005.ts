import { insertHistoryKeys } from "../projection/history-relevance.ts";

const triggeringOperation =
  "SELECT NEW.profile AS profile, NEW.event AS event, NEW.seq AS seq";

const rebuildHistory = `
  DELETE FROM task_history;
  ${insertHistoryKeys("SELECT profile, event, seq FROM op_log")}
`;

export const taskHistorySchema = `
  CREATE TABLE IF NOT EXISTS task_history (
    profile TEXT NOT NULL,
    task_id TEXT NOT NULL,
    seq INTEGER NOT NULL REFERENCES op_log(seq),
    PRIMARY KEY (profile, task_id, seq)
  ) STRICT, WITHOUT ROWID;

  CREATE INDEX IF NOT EXISTS task_history_seq ON task_history(seq);

  ${["INSERT", "UPDATE", "DELETE"]
    .map(
      (action) => `
    CREATE TRIGGER IF NOT EXISTS task_history_domain_${action.toLowerCase()}
    BEFORE ${action} ON task_history
    WHEN domain_write_allowed() != 1
    BEGIN SELECT RAISE(ABORT, 'domain writes only'); END;
  `,
    )
    .join("")}

  CREATE TRIGGER IF NOT EXISTS task_history_on_insert AFTER INSERT ON op_log
  BEGIN
    ${insertHistoryKeys(triggeringOperation)}
  END;

  CREATE TRIGGER IF NOT EXISTS task_history_on_update AFTER UPDATE OF event ON op_log
  BEGIN
    DELETE FROM task_history WHERE seq = OLD.seq;
    ${insertHistoryKeys(triggeringOperation)}
  END;

  ${rebuildHistory}
`;
