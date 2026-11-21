export const dependencyProjectionSchema = `
  CREATE UNIQUE INDEX tasks_id_profile ON tasks(id, profile_id);
  CREATE TABLE task_dependencies (
    profile_id TEXT NOT NULL,
    dependent_id TEXT NOT NULL,
    blocker_id TEXT NOT NULL,
    PRIMARY KEY (profile_id, dependent_id, blocker_id),
    CHECK (dependent_id <> blocker_id),
    FOREIGN KEY (dependent_id, profile_id) REFERENCES tasks(id, profile_id),
    FOREIGN KEY (blocker_id, profile_id) REFERENCES tasks(id, profile_id)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX task_dependencies_blocker
    ON task_dependencies(profile_id, blocker_id, dependent_id);
  ${["INSERT", "UPDATE", "DELETE"]
    .map(
      (action) => `
    CREATE TRIGGER task_dependencies_domain_${action.toLowerCase()} BEFORE ${action} ON task_dependencies
    WHEN domain_write_allowed() != 1
    BEGIN SELECT RAISE(ABORT, 'domain writes only'); END;
  `,
    )
    .join("")}
`;
