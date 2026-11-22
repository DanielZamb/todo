import { Database } from "bun:sqlite";
import type { SnapshotManifest } from "@todo/domain";
import { currentVersion } from "../migrations/migrate.ts";
import { checksum } from "../sqlite/owner-snapshot.ts";
import { SnapshotRefusal } from "./refusal.ts";

const damaged = (cause: unknown) =>
  cause instanceof Error &&
  "code" in cause &&
  (cause.code === "SQLITE_NOTADB" || cause.code === "SQLITE_CORRUPT");

/**
 * Everything a Restore can refuse about a Snapshot, before it writes anything:
 * its checksum, that SQLite opens it, its integrity, its version against the
 * manifest, and that the Todo server is not older than its schema.
 */
export function verifySnapshot(source: SnapshotManifest) {
  if (checksum(source.path) !== source.sha256)
    throw new SnapshotRefusal(
      "invalid_snapshot",
      "Snapshot checksum mismatch; choose another Snapshot",
    );
  let original: Database | undefined;
  try {
    original = new Database(source.path, { readonly: true, strict: true });
    const [check] = original.query("PRAGMA integrity_check").values()[0] ?? [];
    if (check !== "ok")
      throw new SnapshotRefusal(
        "invalid_snapshot",
        "Snapshot integrity_check failed",
      );
    const [version] = original.query("PRAGMA user_version").values()[0] ?? [];
    if (version !== source.schema_version)
      throw new SnapshotRefusal(
        "invalid_snapshot",
        "Snapshot schema version does not match its manifest",
      );
    if (Number(version) > currentVersion)
      throw new SnapshotRefusal(
        "newer_schema",
        "Snapshot uses a newer schema; upgrade Todo before restoring",
      );
  } catch (cause) {
    if (damaged(cause))
      throw new SnapshotRefusal(
        "invalid_snapshot",
        "Snapshot is not a valid SQLite database; choose another Snapshot",
      );
    throw cause;
  } finally {
    original?.close(true);
  }
}
