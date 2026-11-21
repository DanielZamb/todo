function definitionGuard(table: "projects" | "tags") {
  return ["INSERT", "UPDATE", "DELETE"]
    .map(
      (action) => `
    CREATE TRIGGER ${table}_domain_${action.toLowerCase()} BEFORE ${action} ON ${table}
    WHEN domain_write_allowed() != 1
    BEGIN SELECT RAISE(ABORT, 'domain writes only'); END;
  `,
    )
    .join("");
}

export const taskMetadataSchema = `
  CREATE TABLE projects (
    id TEXT PRIMARY KEY NOT NULL,
    profile_id TEXT NOT NULL REFERENCES profiles(id),
    name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (profile_id, name)
  ) STRICT;
  CREATE TABLE tags (
    id TEXT PRIMARY KEY NOT NULL,
    profile_id TEXT NOT NULL REFERENCES profiles(id),
    name TEXT NOT NULL,
    UNIQUE (profile_id, name)
  ) STRICT;
  ${definitionGuard("projects")}
  ${definitionGuard("tags")}
  CREATE UNIQUE INDEX tasks_external_id
    ON tasks(profile_id, json_extract(payload, '$.external_id'))
    WHERE json_extract(payload, '$.external_id') IS NOT NULL;
`;
