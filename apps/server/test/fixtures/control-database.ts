import { Database } from "bun:sqlite";
import { loadPackagedEngine } from "@todo/store";

/**
 * Opens a fixture SQLite database with the packaged engine and enables the
 * domain-write guard function so fixture setups can inspect or seed rows.
 */
export function controlDatabase(path: string, run: (db: Database) => void) {
  loadPackagedEngine();
  const db = new Database(path, { readwrite: true, strict: true });
  try {
    if (!("function" in db) || typeof db.function !== "function")
      throw new Error("Expected SQLite to support the Writer guard");
    db.function("domain_write_allowed", () => 1);
    run(db);
  } finally {
    db.close(true);
  }
}
