import { Database } from "bun:sqlite";
import { migrate, pendingMigration } from "../migrations/migrate.ts";
import { loadPackagedEngine } from "./engine.ts";
import { storageMeasurements } from "./measurements.ts";
import { configure, requirePragma } from "./pragmas.ts";
import { inTransaction, type WriteLease } from "./transactions.ts";

/**
 * Opens a private, closed copy of the database (a stored Snapshot or a Restore
 * stage), migrates it forward in place, and runs `body` in one write
 * transaction with the History and domain guards open. A body that returns
 * true changed the copy, which is then compacted so no freed page keeps text.
 */
export function maintainCopy(
  path: string,
  body: (lease: WriteLease) => boolean,
) {
  const engine = loadPackagedEngine();
  const copy = new Database(path, { readwrite: true, strict: true });
  let changed: boolean;
  let previous: ReturnType<typeof pendingMigration>;
  try {
    configure(copy, "writer");
    requirePragma(copy, "journal_mode", "delete");
    if (!("function" in copy) || typeof copy.function !== "function")
      throw new Error("Bun SQLite cannot register the Purge write guard");
    copy.function("domain_write_allowed", () => 1);
    copy.function("purge_history_allowed", () => 1);
    previous = pendingMigration(copy);
    if (previous !== undefined) migrate(copy, previous);
    changed = inTransaction(copy, storageMeasurements(engine), {
      mode: "write",
      body,
    });
    if (changed) copy.exec("VACUUM");
  } finally {
    copy.close(true);
  }
  return { changed, migrated: previous !== undefined };
}
