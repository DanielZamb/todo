import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { type M63Session, m63Driver } from "../src/m63-driver.ts";
import { withScratch } from "../src/scratch.ts";
import {
  isSnapshotKind,
  rowsOfTask,
  snapshotStep,
} from "../src/snapshot-steps.ts";
import { canLink } from "./support/platform.ts";

// The Task table of each build, cut to what the step relies on. Candidate 15:
// packages/domain/src/store/projection.ts:48-60 at d9a9ef9a. The rewrite:
// packages/store/src/migrations/0002.ts:2-10 (read from the file below).
const candidateTasks = `CREATE TABLE tasks (
  id TEXT NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload) AND id = json_extract(payload, '$.id')),
  profile_id TEXT GENERATED ALWAYS AS (json_extract(payload, '$.profile_id')) STORED,
  PRIMARY KEY(id)
);`;
const rewriteTasks = `CREATE TABLE tasks (
  id TEXT PRIMARY KEY NOT NULL,
  payload TEXT NOT NULL CHECK (json_valid(payload)),
  CHECK (json_extract(payload, '$.id') IS id)
) STRICT;`;

const task = "4e696fe9-dee4-41ba-916d-806a625c8a58";
const other = "9a2f3c1e-0b7d-4c55-8e21-6f0d3a7b1c42";
const ids = {
  daily: "c411d8a6-39e8-4440-a24a-5640e8c19e9f",
  existing: "221793d0-410b-4b41-8f53-716d2820a1ba",
  newer: "eb28ac6c-f621-480b-86ed-c6fa2aeba6b1",
};
const signal = new AbortController().signal;

function copyOf(schema: string, tasks: readonly string[]) {
  const database = new Database(":memory:");
  database.exec(schema);
  for (const id of tasks)
    database
      .query("INSERT INTO tasks (id, payload) VALUES (?, ?)")
      .run(id, JSON.stringify({ id, profile_id: "m63-a" }));
  const bytes = database.serialize();
  database.close();
  return Buffer.from(bytes);
}
const candidateCopy = (tasks: readonly string[]) =>
  copyOf(candidateTasks, tasks);

function put(
  folder: string,
  id: string,
  options: {
    readonly created: string;
    readonly seq: number;
    readonly reason: string;
    readonly tasks: readonly string[];
    readonly sha256?: string;
    readonly size?: number;
    readonly path?: string;
  },
) {
  const copy = candidateCopy(options.tasks);
  writeFileSync(join(folder, `${id}.sqlite`), copy, { mode: 0o600 });
  const manifest = {
    id,
    created_at: options.created,
    schema_version: 7,
    seq: options.seq,
    size: options.size ?? copy.length,
    reason: options.reason,
    sha256: options.sha256 ?? createHash("sha256").update(copy).digest("hex"),
    path: options.path ?? join(realpathSync(folder), `${id}.sqlite`),
    task_counts: [{ profile: "m63-a", name: "m63-a", count: 0 }],
  };
  writeFileSync(
    join(folder, `${id}.json`),
    `${JSON.stringify(manifest, null, 2)}\n`,
    {
      mode: 0o600,
    },
  );
  return manifest;
}

function fixture(folder: string) {
  mkdirSync(folder, { mode: 0o700 });
  put(folder, ids.daily, {
    created: "2026-11-22T04:47:36.207Z",
    seq: 1,
    reason: "daily",
    tasks: [],
  });
  put(folder, ids.existing, {
    created: "2026-11-22T04:47:36.362Z",
    seq: 8,
    reason: "m63-existing",
    tasks: [task, other],
  });
  put(folder, ids.newer, {
    created: "2026-11-22T04:47:36.409Z",
    seq: 9,
    reason: "m63-newer",
    tasks: [other],
  });
  writeFileSync(join(folder, "retention.json"), "{}\n");
}

const listing = (folder: string) => readdirSync(folder).sort();
const bytesOf = (folder: string, name: string) =>
  readFileSync(join(folder, name));

it("recognizes exactly the two Snapshot step kinds", () => {
  expect(isSnapshotKind("snapshot-files")).toBe(true);
  expect(isSnapshotKind("snapshot-manifest")).toBe(true);
  for (const kind of [
    "snapshot",
    "snapshot-",
    "m63-files",
    "request",
    3,
    undefined,
  ])
    expect(isSnapshotKind(kind)).toBe(false);
});

it("counts a Task's rows in each copy, newest first, and says what each manifest holds against its copy", () =>
  withScratch("snapshot-steps", async (root) => {
    const folder = join(root, "snapshots");
    fixture(folder);
    const before = listing(folder);
    const manifests = before
      .filter((name) => name.endsWith(".json"))
      .map((name) => bytesOf(folder, name));
    expect(snapshotStep(folder, { kind: "snapshot-files", task })).toEqual({
      files: 7,
      snapshots: [
        {
          id: ids.newer,
          created_at: "2026-11-22T04:47:36.409Z",
          schema_version: 7,
          seq: 9,
          reason: "m63-newer",
          rows: 0,
          checksumMatches: true,
          sizeMatches: true,
          pathMatches: true,
        },
        {
          id: ids.existing,
          created_at: "2026-11-22T04:47:36.362Z",
          schema_version: 7,
          seq: 8,
          reason: "m63-existing",
          rows: 1,
          checksumMatches: true,
          sizeMatches: true,
          pathMatches: true,
        },
        {
          id: ids.daily,
          created_at: "2026-11-22T04:47:36.207Z",
          schema_version: 7,
          seq: 1,
          reason: "daily",
          rows: 0,
          checksumMatches: true,
          sizeMatches: true,
          pathMatches: true,
        },
      ],
    });
    // Reading opened no database by path: no file appeared, none changed.
    expect(listing(folder)).toEqual(before);
    expect(
      before
        .filter((name) => name.endsWith(".json"))
        .map((name) => bytesOf(folder, name)),
    ).toEqual(manifests);
    // Without a Task the rows are not counted at all.
    const bare = snapshotStep(folder, { kind: "snapshot-files" }) as {
      snapshots: object[];
    };
    expect(bare.snapshots.every((entry) => !("rows" in entry))).toBe(true);
  }));

it("reports a checksum, a size and a path that the manifest has wrong", () =>
  withScratch("snapshot-steps", async (root) => {
    const folder = join(root, "snapshots");
    mkdirSync(folder, { mode: 0o700 });
    put(folder, ids.daily, {
      created: "2026-11-22T04:47:36.207Z",
      seq: 1,
      reason: "wrong",
      tasks: [],
      sha256: "f".repeat(64),
      size: 1,
      path: "/elsewhere/x.sqlite",
    });
    const [only] = (
      snapshotStep(folder, { kind: "snapshot-files" }) as {
        snapshots: {
          checksumMatches: boolean;
          sizeMatches: boolean;
          pathMatches: boolean;
        }[];
      }
    ).snapshots;
    expect(only).toMatchObject({
      checksumMatches: false,
      sizeMatches: false,
      pathMatches: false,
    });
  }));

it("counts by the Task table's own id on both builds, and refuses any other table or key", () => {
  for (const schema of [candidateTasks, rewriteTasks]) {
    expect(rowsOfTask(copyOf(schema, [task, other]), task)).toBe(1);
    expect(rowsOfTask(copyOf(schema, [other]), task)).toBe(0);
    expect(rowsOfTask(copyOf(schema, []), task)).toBe(0);
  }
  const refused = (sql: string) => {
    const database = new Database(":memory:");
    database.exec(sql);
    const bytes = database.serialize();
    database.close();
    return () => rowsOfTask(bytes, task);
  };
  expect(refused("CREATE TABLE tasks (id TEXT, payload TEXT)")).toThrow(
    "keyed by id",
  );
  expect(
    refused("CREATE TABLE tasks (task_id TEXT PRIMARY KEY, payload TEXT)"),
  ).toThrow("keyed by id");
  expect(
    refused("CREATE TABLE tasks (a TEXT, id TEXT, PRIMARY KEY(a, id))"),
  ).toThrow("keyed by id");
  expect(refused("CREATE TABLE task_rows (id TEXT PRIMARY KEY)")).toThrow(
    "keyed by id",
  );
});

it("keeps the rewrite's Task table keyed by id, as the step counts it", () => {
  const migration = readFileSync(
    new URL("../../packages/store/src/migrations/0002.ts", import.meta.url),
    "utf8",
  );
  expect(migration).toContain(
    "CREATE TABLE tasks (\n    id TEXT PRIMARY KEY NOT NULL,",
  );
  expect(migration).toContain("CHECK (json_extract(payload, '$.id') IS id)");
});

it("refuses a malformed Snapshot files step before it reads anything", () =>
  withScratch("snapshot-steps", async (root) => {
    const folder = join(root, "snapshots");
    fixture(folder);
    for (const input of [
      { kind: "snapshot-files", task: "not-a-uuid" },
      { kind: "snapshot-files", task: task.toUpperCase() },
      { kind: "snapshot-files", task, extra: true },
      { kind: "snapshot-files", path: folder },
      { kind: "snapshot-files", task: 3 },
    ])
      expect(() => snapshotStep(folder, input)).toThrow();
  }));

it.runIf(canLink)(
  "refuses a Snapshot folder that is a link, a manifest that lies, and a copy that is a link",
  () =>
    withScratch("snapshot-steps", async (root) => {
      const folder = join(root, "snapshots");
      fixture(folder);
      const link = join(root, "linked");
      symlinkSync(folder, link);
      expect(() => snapshotStep(link, { kind: "snapshot-files" })).toThrow(
        "plain directory",
      );
      expect(() =>
        snapshotStep(link, {
          kind: "snapshot-manifest",
          snapshot: ids.newer,
          mode: "corrupt",
        }),
      ).toThrow("plain directory");
      // A manifest that names another id than its own file.
      const lie = JSON.parse(
        readFileSync(join(folder, `${ids.newer}.json`), "utf8"),
      );
      writeFileSync(
        join(folder, `${ids.newer}.json`),
        JSON.stringify({ ...lie, id: ids.daily }),
      );
      expect(() => snapshotStep(folder, { kind: "snapshot-files" })).toThrow(
        "own file's id",
      );
      writeFileSync(join(folder, `${ids.newer}.json`), JSON.stringify(lie));
      // A copy that is a link to another file.
      const real = join(root, "elsewhere.sqlite");
      writeFileSync(real, bytesOf(folder, `${ids.newer}.sqlite`));
      mkdirSync(join(root, "second"), { mode: 0o700 });
      symlinkSync(real, join(root, "second", `${ids.newer}.sqlite`));
      writeFileSync(
        join(root, "second", `${ids.newer}.json`),
        JSON.stringify(lie),
      );
      expect(() =>
        snapshotStep(join(root, "second"), { kind: "snapshot-files" }),
      ).toThrow("regular file");
    }),
);

it("replaces one sha256 by zeros, keeps every other byte, and puts the manifest back exactly", () =>
  withScratch("snapshot-steps", async (root) => {
    const folder = join(root, "snapshots");
    fixture(folder);
    const name = `${ids.existing}.json`;
    const original = bytesOf(folder, name);
    const before = listing(folder);
    expect(
      snapshotStep(folder, {
        kind: "snapshot-manifest",
        snapshot: ids.existing,
        mode: "corrupt",
      }),
    ).toEqual({ mode: "corrupt", changed: true });
    const changed = bytesOf(folder, name).toString("utf8");
    expect(changed).toBe(
      original
        .toString("utf8")
        .replace(/"sha256": "[0-9a-f]{64}"/u, `"sha256": "${"0".repeat(64)}"`),
    );
    expect(changed).toContain(`"sha256": "${"0".repeat(64)}"`);
    expect(listing(folder)).toEqual(before);
    const seen = snapshotStep(folder, { kind: "snapshot-files", task }) as {
      snapshots: { id: string; checksumMatches: boolean }[];
    };
    expect(
      seen.snapshots.map((entry) => [entry.id, entry.checksumMatches]),
    ).toEqual([
      [ids.newer, true],
      [ids.existing, false],
      [ids.daily, true],
    ]);
    expect(
      snapshotStep(folder, {
        kind: "snapshot-manifest",
        snapshot: ids.existing,
        mode: "restore",
      }),
    ).toEqual({ mode: "restore", restored: true });
    expect(bytesOf(folder, name).equals(original)).toBe(true);
    expect(listing(folder)).toEqual(before);
  }));

it.runIf(canLink)(
  "refuses to corrupt twice, to restore nothing, and to touch a manifest that is not one plain file with one sha256",
  () =>
    withScratch("snapshot-steps", async (root) => {
      const folder = join(root, "snapshots");
      fixture(folder);
      const step = (snapshot: string, mode: string) => () =>
        snapshotStep(folder, { kind: "snapshot-manifest", snapshot, mode });
      // Nothing kept: a restore before any corruption, and a second restore.
      expect(step(ids.newer, "restore")).toThrow("No manifest was kept");
      step(ids.newer, "corrupt")();
      expect(step(ids.newer, "corrupt")).toThrow("already corrupted");
      step(ids.newer, "restore")();
      expect(step(ids.newer, "restore")).toThrow("No manifest was kept");
      // Not exactly one sha256.
      const none = join(folder, `${ids.daily}.json`);
      const noneBytes = bytesOf(folder, `${ids.daily}.json`);
      writeFileSync(
        none,
        noneBytes.toString("utf8").replace(/"sha256"/u, '"digest"'),
      );
      expect(step(ids.daily, "corrupt")).toThrow("exactly one sha256");
      expect(bytesOf(folder, `${ids.daily}.json`).toString("utf8")).toBe(
        noneBytes.toString("utf8").replace(/"sha256"/u, '"digest"'),
      );
      const two = `${noneBytes.toString("utf8").replace(/\n\}\n$/u, "")},\n  "also": {"sha256": "${"a".repeat(64)}"}\n}\n`;
      writeFileSync(none, two);
      expect(step(ids.daily, "corrupt")).toThrow("exactly one sha256");
      expect(bytesOf(folder, `${ids.daily}.json`).toString("utf8")).toBe(two);
      // A manifest that is a link, and one that does not exist.
      const target = join(root, "target.json");
      writeFileSync(target, bytesOf(folder, `${ids.existing}.json`));
      const linked = "11111111-2222-4333-8444-555555555555";
      symlinkSync(target, join(folder, `${linked}.json`));
      expect(step(linked, "corrupt")).toThrow("regular file");
      expect(bytesOf(root, "target.json").toString("utf8")).toContain(
        ids.existing,
      );
      expect(step("66666666-7777-4888-8999-aaaaaaaaaaaa", "corrupt")).toThrow();
    }),
);

it("accepts only a UUID as the manifest to change, so no path can leave the folder", () =>
  withScratch("snapshot-steps", async (root) => {
    const folder = join(root, "snapshots");
    fixture(folder);
    const outside = join(root, "outside.json");
    writeFileSync(outside, `{"sha256": "${"a".repeat(64)}"}\n`);
    for (const snapshot of [
      "../outside",
      `../${"x".repeat(32)}`,
      outside,
      "",
      ids.existing.toUpperCase(),
      `${ids.existing}.json`,
      `${ids.existing}/`,
    ])
      expect(() =>
        snapshotStep(folder, {
          kind: "snapshot-manifest",
          snapshot,
          mode: "corrupt",
        }),
      ).toThrow();
    expect(readFileSync(outside, "utf8")).toBe(
      `{"sha256": "${"a".repeat(64)}"}\n`,
    );
    for (const input of [
      { kind: "snapshot-manifest", snapshot: ids.existing },
      { kind: "snapshot-manifest", snapshot: ids.existing, mode: "erase" },
      {
        kind: "snapshot-manifest",
        snapshot: ids.existing,
        mode: "corrupt",
        extra: 1,
      },
      { kind: "snapshot-manifest", mode: "corrupt" },
    ])
      expect(() => snapshotStep(folder, input)).toThrow();
  }));

it("runs through the M6-3 driver on the session's own Snapshot folder and on no other", () =>
  withScratch("snapshot-steps", async (root) => {
    const folder = join(root, "snapshots");
    fixture(folder);
    const session = {
      async cliBytes() {
        throw new Error("no CLI here");
      },
      async request() {
        throw new Error("no HTTP here");
      },
      m63: {
        root,
        snapshots: folder,
        credentials: new Map(),
        async purge() {
          throw new Error("no Purge here");
        },
      },
    } as unknown as M63Session;
    const run = (input: unknown) =>
      m63Driver()({ session, input: input as never, signal });
    const files = (await run({ kind: "snapshot-files", task })) as {
      files: number;
    };
    expect(files.files).toBe(7);
    expect(
      await run({
        kind: "snapshot-manifest",
        snapshot: ids.newer,
        mode: "corrupt",
      }),
    ).toEqual({
      mode: "corrupt",
      changed: true,
    });
    expect(
      await run({
        kind: "snapshot-manifest",
        snapshot: ids.newer,
        mode: "restore",
      }),
    ).toEqual({
      mode: "restore",
      restored: true,
    });
  }));

it("opens a database only from bytes it has read, never from a path", () => {
  const source = readFileSync(
    new URL("../src/snapshot-steps.ts", import.meta.url),
    "utf8",
  );
  expect(source.match(/Database\.deserialize\(/gu)).toHaveLength(1);
  expect(source).not.toMatch(/new Database\(/u);
  expect(source).not.toMatch(/Database\.open|\.sqlite3?\(/u);
});
