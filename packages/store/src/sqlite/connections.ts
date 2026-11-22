import { Database } from "bun:sqlite";
import { migrate, pendingMigration } from "../migrations/migrate.ts";
import { loadPackagedEngine } from "./engine.ts";
import { claimDatabase } from "./ownership.ts";
import { checkSidecars, ensurePrivateFile, privatePath } from "./paths.ts";
import { configure, requireWal } from "./pragmas.ts";

export function connectStorePreview(
  image: Uint8Array,
  domainWriteAllowed: () => boolean,
) {
  const engine = loadPackagedEngine();
  // A serialized WAL cut becomes a standalone in-memory database.
  image[18] = 1;
  image[19] = 1;
  const db = Database.deserialize(image, { strict: true });
  try {
    configure(db, "dependency_preview");
    if (!("function" in db) || typeof db.function !== "function") {
      throw new Error("Bun SQLite cannot register the domain write guard");
    }
    db.function("domain_write_allowed", () => Number(domainWriteAllowed()));
    db.function("purge_history_allowed", () => 0);
    return {
      engine,
      path: ":memory:",
      writer: db,
      reader: db,
      check() {},
      close: () => db.close(true),
      migrated: false,
    };
  } catch (error) {
    db.close(true);
    throw error;
  }
}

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
  purgeHistoryAllowed: () => boolean = () => false,
  beforeMigration?: (path: string, version: number) => void,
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
    writer.function("purge_history_allowed", () =>
      Number(purgeHistoryAllowed()),
    );
    try {
      // An existing database with an older schema is copied before it changes.
      if (pending !== undefined && pending > 0)
        beforeMigration?.(path, pending);
      if (pending !== undefined) migrate(writer, pending);
    } finally {
      migrating = false;
    }

    reader = new Database(path, { readonly: true, strict: true });
    configure(reader, "reader");
    requireWal(reader);
    check();
    return {
      engine,
      path,
      writer,
      reader,
      check,
      close,
      migrated: pending !== undefined && pending > 0,
    };
  } catch (error) {
    close();
    throw error;
  }
}
