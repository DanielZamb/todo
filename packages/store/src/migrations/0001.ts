export const initialSchema = `
  CREATE TABLE profiles (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE op_log (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    actor TEXT NOT NULL,
    profile TEXT REFERENCES profiles(id),
    entity_version INTEGER NOT NULL,
    event TEXT NOT NULL CHECK (json_valid(event)),
    from_version INTEGER,
    to_version INTEGER,
    outcome TEXT NOT NULL CHECK (outcome IN ('committed', 'rejected')),
    reason TEXT,
    CHECK ((outcome = 'committed' AND reason IS NULL) OR
           (outcome = 'rejected' AND reason IS NOT NULL AND length(reason) > 0))
  ) STRICT;
  CREATE INDEX op_log_profile_seq ON op_log(profile, seq);
  CREATE TRIGGER op_log_no_update BEFORE UPDATE ON op_log
  BEGIN SELECT RAISE(ABORT, 'op_log is append-only'); END;
  CREATE TRIGGER op_log_no_delete BEFORE DELETE ON op_log
  BEGIN SELECT RAISE(ABORT, 'op_log is append-only'); END;
  CREATE TRIGGER op_log_domain_insert BEFORE INSERT ON op_log
  WHEN domain_write_allowed() != 1
  BEGIN SELECT RAISE(ABORT, 'domain writes only'); END;

  CREATE TABLE store_state (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    generation INTEGER NOT NULL CHECK (generation >= 1)
  ) STRICT;
  INSERT INTO store_state VALUES (1, 1);
  ${["INSERT", "UPDATE", "DELETE"]
    .map(
      (action) => `
    CREATE TRIGGER profiles_domain_${action.toLowerCase()} BEFORE ${action} ON profiles
    WHEN domain_write_allowed() != 1
    BEGIN SELECT RAISE(ABORT, 'domain writes only'); END;
  `,
    )
    .join("")}
`;
