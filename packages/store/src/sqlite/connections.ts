import { Database } from "bun:sqlite";
import { migrate, pendingMigration } from "../migrations/migrate.ts";
import { loadPackagedEngine } from "./engine.ts";
import { claimDatabase } from "./ownership.ts";
import { checkSidecars, ensurePrivateFile, privatePath } from "./paths.ts";
import { configure, requireWal } from "./pragmas.ts";

export function openMaintenance(path: string) {
  const db = new Database(path, { readonly: true, strict: true });
  try {
    configure(db, "maintenance");
    requireWal(db);
    return db;
  } catch (error) {
    db.close(true);
    throw error;
  }
}

export function connect(
  databasePath: string,
  domainWriteAllowed: () => boolean,
) {
  const engine = loadPackagedEngine();
  const path = privatePath(databasePath, true);
  const owner = claimDatabase(path);
  let writer: Database | undefined;
  let reader: Database | undefined;

  function close() {
    try {
      reader?.close(true);
    } finally {
      try {
        writer?.close(true);
      } finally {
        owner.close();
      }
    }
  }

  try {
    const checkFile = ensurePrivateFile(path);
    const check = () => {
      owner.check();
      checkFile();
      checkSidecars(path);
    };
    check();
    writer = new Database(path, { readwrite: true, strict: true });
    configure(writer, "writer");
    const pending = pendingMigration(writer);
    requireWal(writer, true);
    if (!("function" in writer) || typeof writer.function !== "function") {
      throw new Error("Bun SQLite cannot register the domain write guard");
    }
    let migrating = pending !== undefined;
    writer.function("domain_write_allowed", () =>
      Number(migrating || domainWriteAllowed()),
    );
    try {
      if (pending !== undefined) migrate(writer, pending);
    } finally {
      migrating = false;
    }

    reader = new Database(path, { readonly: true, strict: true });
    configure(reader, "reader");
    requireWal(reader);
    check();
    return { engine, path, writer, reader, check, close };
  } catch (error) {
    close();
    throw error;
  }
}
