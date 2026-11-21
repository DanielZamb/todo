export const taskProjectionSchema = `
  CREATE TABLE tasks (
    id TEXT PRIMARY KEY NOT NULL,
    profile_id TEXT NOT NULL REFERENCES profiles(id),
    payload TEXT NOT NULL CHECK (json_valid(payload)),
    version INTEGER GENERATED ALWAYS AS (json_extract(payload, '$.version')) VIRTUAL NOT NULL,
    CHECK (version >= 1 AND json_type(payload, '$.version') = 'integer'),
    CHECK (json_extract(payload, '$.id') IS id),
    CHECK (json_extract(payload, '$.profile_id') IS profile_id)
  ) STRICT;
  CREATE INDEX tasks_profile_id ON tasks(profile_id, id);
  ${["INSERT", "UPDATE", "DELETE"]
    .map(
      (action) => `
    CREATE TRIGGER tasks_domain_${action.toLowerCase()} BEFORE ${action} ON tasks
    WHEN domain_write_allowed() != 1
    BEGIN SELECT RAISE(ABORT, 'domain writes only'); END;
  `,
    )
    .join("")}
`;
