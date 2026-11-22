import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import {
  closeSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { Instant } from "@todo/domain";
import { Schema } from "effect";
import { migrate, pendingMigration } from "../migrations/migrate.ts";
import { loadPackagedEngine } from "./engine.ts";
import { storageMeasurements } from "./measurements.ts";
import { checksum, copiedFacts, syncFile } from "./owner-snapshot.ts";
import { privateFile, privatePath } from "./paths.ts";
import { configure, requirePragma } from "./pragmas.ts";
import { inTransaction, type WriteLease } from "./transactions.ts";

const manifestName = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.json$/u;
const databaseName = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.sqlite$/u;
const stageName =
  /^(?:[a-f0-9-]{36}\.sqlite\.tmp|\.restore-[a-f0-9-]{36}\.sqlite)(?:-(?:wal|shm|journal))?$/u;
const decodeManifest = Schema.decodeUnknownSync(
  Schema.Struct({
    id: Schema.NonEmptyString,
    created_at: Instant,
    reason: Schema.NonEmptyString,
    path: Schema.NonEmptyString,
    schema_version: Schema.Int,
    seq: Schema.Int,
    size: Schema.Int,
    sha256: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u)),
    task_counts: Schema.Array(
      Schema.Struct({
        profile: Schema.String,
        name: Schema.String,
        count: Schema.Int,
      }),
    ),
  }),
);

function replaceManifest(
  path: string,
  value: ReturnType<typeof decodeManifest>,
) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  const fd = openSync(temporary, "wx", 0o600);
  let published = false;
  try {
    try {
      writeFileSync(fd, JSON.stringify(value, null, 2));
    } finally {
      closeSync(fd);
    }
    syncFile(temporary);
    renameSync(temporary, path);
    published = true;
    syncFile(dirname(path));
  } finally {
    if (!published) unlinkSync(temporary);
  }
}

function loadManifests(directory: string) {
  const names = readdirSync(directory);
  const manifests = names
    .filter((name) => manifestName.test(name))
    .map((name) => {
      const manifest = join(directory, name);
      if (!privateFile(manifest))
        throw new Error("Snapshot manifest disappeared");
      const value = decodeManifest(JSON.parse(readFileSync(manifest, "utf8")));
      if (name !== `${value.id}.json`)
        throw new Error("Snapshot manifest ID does not match");
      return {
        manifest,
        value: {
          ...value,
          path: privatePath(join(directory, `${value.id}.sqlite`)),
        },
      };
    });
  const published = new Set(manifests.map(({ value }) => value.id));
  for (const name of names) {
    const path = join(directory, name);
    if (stageName.test(name) && privateFile(path)) unlinkSync(path);
    if (!databaseName.test(name)) continue;
    const id = name.slice(0, -7);
    if (published.has(id)) continue;
    const file = privateFile(path);
    if (!file) throw new Error("Interrupted Snapshot disappeared");
    const value = {
      id,
      path,
      created_at: Schema.decodeUnknownSync(Instant)(
        new Date(Number(file.mtimeMs)).toISOString(),
      ),
      reason: "interrupted Snapshot",
      ...copiedFacts(path),
      size: Number(file.size),
      sha256: checksum(path),
    };
    const manifest = join(directory, `${id}.json`);
    replaceManifest(manifest, value);
    manifests.push({ manifest, value });
  }
  return manifests.sort(
    ({ value: a }, { value: b }) =>
      b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id),
  );
}

export function redactOwnerSnapshots(
  database: string,
  redact: (writer: WriteLease) => boolean,
) {
  const directory = join(dirname(database), "snapshots");
  privatePath(join(directory, "probe"));
  for (const { manifest, value } of loadManifests(directory)) {
    const { path } = value;
    const file = privateFile(path);
    if (
      !file ||
      Number(file.size) !== value.size ||
      checksum(path) !== value.sha256
    )
      throw new Error("Snapshot checksum or identity mismatch; Purge stopped");
    if (
      ["-wal", "-shm", "-journal"].some((suffix) =>
        lstatSync(path + suffix, { throwIfNoEntry: false }),
      )
    )
      throw new Error("Snapshot has unexpected SQLite sidecars");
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
        body: redact,
      });
      if (changed) copy.exec("VACUUM");
    } finally {
      copy.close(true);
    }
    if (!changed && previous === undefined) continue;
    const facts = copiedFacts(path);
    if (facts.seq !== value.seq)
      throw new Error("Snapshot History cut changed during redaction");
    syncFile(path);
    replaceManifest(manifest, {
      ...value,
      ...facts,
      size: Number(privateFile(path)?.size),
      sha256: checksum(path),
    });
  }
}
