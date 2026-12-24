import { Database } from "bun:sqlite";
import { Schema } from "effect";
import sqlite from "../../../../vendor/sqlite/manifest.json";
import {
  EngineIdentity,
  requireEngineIdentity,
} from "../../src/sqlite/engine-identity.ts";

// Opens a copy of the committed schema-8 database through the packaged Engine
// sidecar and prints what it holds. No Store code runs, so nothing migrates.
const [library, database] = process.argv.slice(2);
if (!library || !database)
  throw new Error("Expected the Engine sidecar and a database copy");
// Windows has only Bun's own SQLite, and Bun says so with false; the identity check below still holds it to the pin.
if (!Database.setCustomSQLite(library) && process.platform !== "win32")
  throw new Error(`Could not select SQLite Engine sidecar: ${library}`);

const db = new Database(database, { readwrite: true, strict: true });
try {
  const engine = requireEngineIdentity(
    Schema.decodeUnknownSync(EngineIdentity)(
      db
        .query(
          "SELECT sqlite_version() AS version, sqlite_source_id() AS sourceId",
        )
        .get(),
    ),
    sqlite,
  );
  const tables = db
    .query<{ name: string }, []>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all();
  const counts = Object.fromEntries(
    tables.map(({ name }) => [
      name,
      db.query<{ n: number }, []>(`SELECT count(*) AS n FROM "${name}"`).get()
        ?.n,
    ]),
  );
  const userVersion = db.query("PRAGMA user_version").values()[0]?.[0];
  const integrity = db.query("PRAGMA integrity_check").values()[0]?.[0];
  console.log(JSON.stringify({ engine, userVersion, integrity, counts }));
} finally {
  db.close(true);
}
