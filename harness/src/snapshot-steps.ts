import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import {
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { Schema } from "effect";

/**
 * Two Driver step kinds for a Scenario that looks at, or damages, the Snapshot
 * folder of its own session. Both builds keep it at `<database folder>/snapshots`
 * as `<id>.json` (the manifest) beside `<id>.sqlite` (the copy); the session
 * names that folder once and no step names a path.
 *
 * `bun:sqlite` is used here, in the harness, for the first time. It is used only
 * through `Database.deserialize` on bytes already read into memory: no step opens
 * a database file by its path, so a read creates no `-wal`, `-shm` or journal
 * file in the folder and cannot change what it counts.
 *
 * - `snapshot-files`: read-only. The folder's entry count and, for each manifest,
 *   what the manifest says against what the copy is: its checksum, its size, its
 *   path and, when a Task id is named, how many rows of that Task the copy holds.
 * - `snapshot-manifest`: the only write. `corrupt` replaces the one `sha256` value
 *   of one manifest by 64 zeros and keeps the manifest's own bytes in memory;
 *   `restore` puts those exact bytes back.
 */
export const snapshotKinds = ["snapshot-files", "snapshot-manifest"] as const;
export type SnapshotKind = (typeof snapshotKinds)[number];

export const isSnapshotKind = (kind: unknown): kind is SnapshotKind =>
  typeof kind === "string" &&
  (snapshotKinds as readonly string[]).includes(kind);

// A canonical lowercase UUID: a case-insensitive filesystem would otherwise open
// the same manifest under a second spelling.
const id = Schema.String.check(
  Schema.isPattern(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u,
  ),
);
const decodeFiles = Schema.decodeUnknownSync(
  Schema.Struct({
    kind: Schema.Literal("snapshot-files"),
    task: Schema.optionalKey(id),
  }),
  { onExcessProperty: "error" },
);
const decodeManifestStep = Schema.decodeUnknownSync(
  Schema.Struct({
    kind: Schema.Literal("snapshot-manifest"),
    snapshot: id,
    mode: Schema.Literals(["corrupt", "restore"]),
  }),
  { onExcessProperty: "error" },
);
const decodeManifest = Schema.decodeUnknownSync(
  Schema.Struct({
    id,
    created_at: Schema.String,
    schema_version: Schema.Int,
    seq: Schema.Int,
    size: Schema.Int,
    reason: Schema.String,
    sha256: Schema.String,
    path: Schema.String,
  }),
);

const manifestName =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.json$/u;
const hash = /"sha256"\s*:\s*"[0-9a-f]{64}"/gu;
const zeros = `"sha256": "${"0".repeat(64)}"`;

/** The manifests `corrupt` has changed and not yet restored, by their own path. */
const kept = new Map<string, Buffer>();

function folderOf(folder: string) {
  const found = lstatSync(folder);
  if (found.isSymbolicLink() || !found.isDirectory())
    throw new Error("The Snapshot folder is not a plain directory");
  return folder;
}

function plainFile(path: string) {
  const found = lstatSync(path);
  if (found.isSymbolicLink() || !found.isFile())
    throw new Error("A Snapshot file must be a regular file");
  return readFileSync(path);
}

/**
 * Counts the rows of one Task in a Snapshot's copy. Both builds hold the Task as
 * a row of `tasks`, keyed by its own `id`: candidate 15
 * (packages/domain/src/store/projection.ts, `PRIMARY KEY(id)`) and the rewrite
 * (packages/store/src/migrations/0002.ts, `id TEXT PRIMARY KEY`). The step still
 * checks it on every copy before it counts, so a different table or key fails
 * instead of counting zero.
 */
export function rowsOfTask(bytes: Uint8Array, task: string) {
  const database = Database.deserialize(bytes, {
    readonly: true,
    strict: true,
  });
  try {
    const key = database
      .query("SELECT pk FROM pragma_table_info('tasks') WHERE name = 'id'")
      .get() as { readonly pk: number } | null;
    if (key?.pk !== 1)
      throw new Error("A Snapshot's tasks table is not keyed by id");
    const counted = database
      .query("SELECT count(*) AS n FROM tasks WHERE id = ?")
      .get(task) as { readonly n: number };
    return counted.n;
  } finally {
    database.close();
  }
}

function files(folder: string, task: string | undefined) {
  const names = readdirSync(folderOf(folder));
  const snapshots = names.flatMap((name) => {
    const named = manifestName.exec(name);
    if (!named) return [];
    const manifest = decodeManifest(
      JSON.parse(plainFile(join(folder, name)).toString("utf8")),
    );
    if (manifest.id !== named[1])
      throw new Error("A manifest does not carry its own file's id");
    const copy = plainFile(join(folder, `${manifest.id}.sqlite`));
    return [
      {
        id: manifest.id,
        created_at: manifest.created_at,
        schema_version: manifest.schema_version,
        seq: manifest.seq,
        reason: manifest.reason,
        ...(task !== undefined && { rows: rowsOfTask(copy, task) }),
        checksumMatches:
          createHash("sha256").update(copy).digest("hex") === manifest.sha256,
        sizeMatches: copy.length === manifest.size,
        pathMatches:
          manifest.path === join(realpathSync(folder), `${manifest.id}.sqlite`),
      },
    ];
  });
  // Newest first, as both builds list them.
  snapshots.sort(
    (a, b) =>
      b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id),
  );
  return { files: names.length, snapshots };
}

function manifest(folder: string, snapshot: string, mode: string) {
  const path = join(folderOf(folder), `${snapshot}.json`);
  const original = plainFile(path);
  if (mode === "restore") {
    const bytes = kept.get(path);
    if (bytes === undefined) throw new Error("No manifest was kept to restore");
    writeFileSync(path, bytes);
    kept.delete(path);
    return { mode, restored: true };
  }
  if (kept.has(path)) throw new Error("This manifest is already corrupted");
  const text = original.toString("utf8");
  if ((text.match(hash) ?? []).length !== 1)
    throw new Error("A manifest must hold exactly one sha256");
  kept.set(path, original);
  writeFileSync(path, text.replace(hash, zeros));
  return { mode, changed: true };
}

/** Runs one Snapshot step on the session's own Snapshot folder. */
export function snapshotStep(
  folder: string,
  input: unknown,
): { readonly [key: string]: Schema.Json } {
  const kind = (input as { readonly kind?: unknown } | null)?.kind;
  if (kind === "snapshot-files") {
    const step = decodeFiles(input);
    return files(folder, step.task) as unknown as {
      readonly [key: string]: Schema.Json;
    };
  }
  const step = decodeManifestStep(input);
  return manifest(folder, step.snapshot, step.mode);
}
