import { Database } from "bun:sqlite";
import { lstatSync } from "node:fs";
import type { SnapshotManifest } from "@todo/domain";
import { currentVersion } from "../migrations/migrate.ts";
import {
  type CopiedFacts,
  checksum,
  readCopiedFacts,
} from "../sqlite/owner-snapshot.ts";
import { privateFile, privatePath } from "../sqlite/paths.ts";
import { assertNoSnapshotSidecars } from "./files.ts";
import { SnapshotRefusal } from "./refusal.ts";

const damaged = (cause: unknown) =>
  cause instanceof Error &&
  "code" in cause &&
  (cause.code === "SQLITE_NOTADB" || cause.code === "SQLITE_CORRUPT");

export interface VerifiedSnapshot {
  readonly version: number;
  readonly journalMode: string;
  readonly cleanupCount: number | null;
  readonly facts: CopiedFacts | null;
}

/**
 * Everything a Restore can refuse about a Snapshot, before it writes anything:
 * its checksum, that SQLite opens it, its integrity, its version against the
 * manifest, and that the Todo server is not older than its schema. Also inspects
 * journal mode, pending cleanup count, and Snapshot facts on the same open so
 * clean current-schema Restores can skip staging copies.
 */
export function verifySnapshot(source: SnapshotManifest): VerifiedSnapshot {
  const path = privatePath(source.path);
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (!entry) throw new Error("Snapshot database file is missing");
  if (!entry.isFile() || entry.isSymbolicLink())
    throw new SnapshotRefusal(
      "invalid_snapshot",
      "Snapshot must be a regular file",
    );
  if (!privateFile(path)) throw new Error("Snapshot database file is missing");
  assertNoSnapshotSidecars(path);
  if (checksum(path) !== source.sha256)
    throw new SnapshotRefusal(
      "invalid_snapshot",
      "Snapshot checksum mismatch; choose another Snapshot",
    );
  let original: Database | undefined;
  try {
    original = new Database(path, { readonly: true, strict: true });
    const [check] = original.query("PRAGMA integrity_check").values()[0] ?? [];
    if (check !== "ok")
      throw new SnapshotRefusal(
        "invalid_snapshot",
        "Snapshot integrity_check failed",
      );
    const [rawVersion] =
      original.query("PRAGMA user_version").values()[0] ?? [];
    if (rawVersion !== source.schema_version)
      throw new SnapshotRefusal(
        "invalid_snapshot",
        "Snapshot schema version does not match its manifest",
      );
    const version = Number(rawVersion);
    if (version > currentVersion)
      throw new SnapshotRefusal(
        "newer_schema",
        "Snapshot uses a newer schema; upgrade Todo before restoring",
      );
    const journalMode = String(
      original.query("PRAGMA journal_mode").values()[0]?.[0] ?? "",
    ).toLowerCase();
    let cleanupCount: number | null = null;
    let facts: CopiedFacts | null = null;
    if (version === currentVersion) {
      const present = original
        .query<{ name: string }, []>(
          "SELECT name FROM sqlite_schema WHERE type = 'table' AND name IN ('op_log', 'profiles', 'attachment_cleanup')",
        )
        .all();
      if (present.length === 3) {
        cleanupCount = Number(
          original
            .query("SELECT count(*) FROM attachment_cleanup")
            .values()[0]?.[0] ?? 0,
        );
        facts = readCopiedFacts(original);
      }
    }
    return { version, journalMode, cleanupCount, facts };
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
