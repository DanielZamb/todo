import type { Database } from "bun:sqlite";
import { initialSchema } from "./0001.ts";

const currentVersion = 1;
const applicationId = 0x544f444f; // TODO

export function needsMigration(writer: Database) {
  const version = writer
    .query<{ user_version: number }, []>("PRAGMA user_version")
    .get()?.user_version;
  if (version !== currentVersion && version !== 0)
    throw new Error(`Unsupported database schema version: ${version}`);
  const id = writer
    .query<{ application_id: number }, []>("PRAGMA application_id")
    .get()?.application_id;
  if (version === currentVersion) {
    if (id !== applicationId) throw new Error("Unrecognized database schema");
    return false;
  }
  if (
    id !== 0 ||
    writer
      .query(
        "SELECT 1 FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' LIMIT 1",
      )
      .get()
  ) {
    throw new Error("Unrecognized database schema");
  }
  return true;
}

export function migrate(writer: Database) {
  writer.exec("BEGIN IMMEDIATE");
  try {
    writer.exec(initialSchema);
    writer.exec(`PRAGMA application_id = ${applicationId}`);
    writer.exec(`PRAGMA user_version = ${currentVersion}`);
    writer.exec("COMMIT");
  } finally {
    if (writer.inTransaction) writer.exec("ROLLBACK");
  }
}
