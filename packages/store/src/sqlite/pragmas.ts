import type { Database } from "bun:sqlite";

export function requirePragma(
  db: Database,
  name: string,
  expected: string | number,
  assignment?: string | number,
) {
  const rows = db
    .query<unknown, []>(
      `PRAGMA ${name}${assignment === undefined ? "" : ` = ${assignment}`}`,
    )
    .values();
  const value = rows[0]?.[0];
  if (value !== expected) {
    throw new Error(
      `SQLite PRAGMA ${name} is ${String(value)}; expected ${expected}`,
    );
  }
}

export function configure(
  db: Database,
  kind: "writer" | "reader" | "maintenance" | "dependency_preview",
) {
  db.exec(`
    PRAGMA busy_timeout = 50;
    PRAGMA synchronous = FULL;
    PRAGMA foreign_keys = ON;
    PRAGMA wal_autocheckpoint = 1000;
    PRAGMA recursive_triggers = ON;
    PRAGMA secure_delete = ON;
    PRAGMA query_only = ${kind === "reader" ? 1 : 0};
  `);
  requirePragma(db, "busy_timeout", 50);
  requirePragma(db, "synchronous", 2);
  requirePragma(db, "foreign_keys", 1);
  requirePragma(db, "wal_autocheckpoint", 1000);
  if (kind !== "dependency_preview") requirePragma(db, "mmap_size", 0, 0);
  requirePragma(db, "recursive_triggers", 1);
  requirePragma(db, "secure_delete", 1);
  requirePragma(db, "query_only", kind === "reader" ? 1 : 0);
}

export function requireWal(db: Database, enable = false) {
  requirePragma(db, "journal_mode", "wal", enable ? "WAL" : undefined);
}
