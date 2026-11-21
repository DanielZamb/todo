export const authoritySchema = `
  ALTER TABLE store_state ADD COLUMN public_generation TEXT NOT NULL
    DEFAULT 'initial' CHECK (length(public_generation) > 0);

  CREATE TABLE owner (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    passphrase_hash TEXT NOT NULL CHECK (passphrase_hash LIKE '$argon2id$%')
  ) STRICT;

  CREATE TABLE credentials (
    id TEXT PRIMARY KEY NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('session', 'token')),
    secret_hash TEXT NOT NULL UNIQUE CHECK (
      length(secret_hash) = 64 AND secret_hash NOT GLOB '*[^0-9a-f]*'
    ),
    name TEXT UNIQUE,
    profile TEXT REFERENCES profiles(id),
    scope TEXT NOT NULL CHECK (scope IN ('read-only', 'read-write')),
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    revoked_at TEXT,
    CHECK (
      (kind = 'session' AND name IS NULL AND profile IS NULL AND scope = 'read-write')
      OR (kind = 'token' AND name IS NOT NULL AND length(name) > 0)
    )
  ) STRICT;

  CREATE INDEX op_log_auth_refusal ON op_log (
    profile, actor, json_extract(event, '$.action'),
    json_extract(event, '$.detail'), json_extract(event, '$.occurred_at')
  ) WHERE outcome = 'rejected' AND reason = 'auth';

  ${["owner", "credentials"]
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
