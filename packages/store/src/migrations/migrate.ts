import type { Database } from "bun:sqlite";
import { initialSchema } from "./0001.ts";
import { taskProjectionSchema } from "./0002.ts";
import { dependencyProjectionSchema } from "./0003.ts";
import { taskMetadataSchema } from "./0004.ts";
import { taskHistorySchema } from "./0005.ts";
import { authoritySchema } from "./0006.ts";
import { profileDeletionIndex } from "./0007.ts";
import { migrateSeries } from "./0008.ts";
import { purgeSchema } from "./0009.ts";
import { actorKindSchema } from "./0010.ts";

export const currentVersion = 10;
const applicationId = 0x544f444f; // TODO

export function pendingMigration(
  writer: Database,
): 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | undefined {
  const version = writer
    .query<{ user_version: number }, []>("PRAGMA user_version")
    .get()?.user_version;
  if (
    version !== currentVersion &&
    version !== 9 &&
    version !== 8 &&
    version !== 7 &&
    version !== 6 &&
    version !== 5 &&
    version !== 4 &&
    version !== 3 &&
    version !== 2 &&
    version !== 1 &&
    version !== 0
  )
    throw new Error(`Unsupported database schema version: ${version}`);
  const id = writer
    .query<{ application_id: number }, []>("PRAGMA application_id")
    .get()?.application_id;
  if (version !== 0) {
    if (id !== applicationId) throw new Error("Unrecognized database schema");
    return version === currentVersion ? undefined : version;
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
  return 0;
}

export function migrate(
  writer: Database,
  previous: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9,
) {
  writer.exec("BEGIN IMMEDIATE");
  try {
    if (previous === 0) {
      writer.exec(initialSchema);
      writer.exec(`PRAGMA application_id = ${applicationId}`);
    }
    if (previous < 2) writer.exec(taskProjectionSchema);
    if (previous < 3) writer.exec(dependencyProjectionSchema);
    if (previous < 4) writer.exec(taskMetadataSchema);
    if (previous < 5) writer.exec(taskHistorySchema);
    if (previous < 6) writer.exec(authoritySchema);
    if (previous < 7) writer.exec(profileDeletionIndex);
    if (previous < 8) migrateSeries(writer);
    if (previous < 9) writer.exec(purgeSchema);
    if (previous < 10) writer.exec(actorKindSchema);
    writer.exec(`PRAGMA user_version = ${currentVersion}`);
    writer.exec("COMMIT");
  } finally {
    if (writer.inTransaction) writer.exec("ROLLBACK");
  }
}
