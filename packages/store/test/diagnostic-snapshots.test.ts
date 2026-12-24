import {
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { canLinkFiles } from "../../../scripts/test-files.ts";
import { readSnapshotFacts } from "../src/diagnostics/snapshots.ts";

const id = (digit: string) =>
  `${digit.repeat(8)}-1111-4111-8111-${digit.repeat(12)}`;
const manifest = (
  snapshot: string,
  created_at: string,
  extra: Record<string, unknown> = {},
) => ({
  id: snapshot,
  created_at,
  schema_version: 3,
  seq: 7,
  size: 1000,
  reason: "daily",
  sha256: "a".repeat(64),
  path: `/never/read/${snapshot}.sqlite`,
  task_counts: [],
  ...extra,
});

function withFolder(
  run: (context: { database: string; folder: string }) => void,
) {
  const scratch = createScratchDirectory("m68-snapshots-");
  try {
    const folder = join(scratch.path, "snapshots");
    mkdirSync(folder);
    run({ database: join(scratch.path, "todo.db"), folder });
  } finally {
    scratch.remove();
  }
}
const write = (folder: string, name: string, value: unknown) =>
  writeFileSync(
    join(folder, name),
    typeof value === "string" ? value : JSON.stringify(value),
  );
const listing = (folder: string) =>
  readdirSync(folder)
    .sort()
    .map((name) => [name, statSync(join(folder, name)).mtimeMs]);

it("has no Snapshots when there is no folder", () => {
  const scratch = createScratchDirectory("m68-snapshots-");
  try {
    expect(readSnapshotFacts(join(scratch.path, "todo.db"))).toEqual([]);
  } finally {
    scratch.remove();
  }
});

it("lists the Snapshots newest first, with the facts Diagnostics shows and no more", () => {
  withFolder(({ database, folder }) => {
    write(
      folder,
      `${id("a")}.json`,
      manifest(id("a"), "2026-11-20T10:00:00.000Z", { size: 10, seq: 1 }),
    );
    write(
      folder,
      `${id("c")}.json`,
      manifest(id("c"), "2026-11-22T10:00:00.000Z", { size: 30, seq: 3 }),
    );
    write(
      folder,
      `${id("b")}.json`,
      manifest(id("b"), "2026-11-21T10:00:00.000Z", { size: 20, seq: 2 }),
    );
    expect(readSnapshotFacts(database)).toEqual([
      {
        id: id("c"),
        created_at: "2026-11-22T10:00:00.000Z",
        seq: 3,
        size: 30,
        schema_version: 3,
      },
      {
        id: id("b"),
        created_at: "2026-11-21T10:00:00.000Z",
        seq: 2,
        size: 20,
        schema_version: 3,
      },
      {
        id: id("a"),
        created_at: "2026-11-20T10:00:00.000Z",
        seq: 1,
        size: 10,
        schema_version: 3,
      },
    ]);
  });
});

it("breaks a tie in time by id, the larger first, as the Snapshot list does", () => {
  withFolder(({ database, folder }) => {
    for (const digit of ["1", "2"])
      write(
        folder,
        `${id(digit)}.json`,
        manifest(id(digit), "2026-11-21T10:00:00.000Z"),
      );
    expect(readSnapshotFacts(database).map((row) => row.id)).toEqual([
      id("2"),
      id("1"),
    ]);
  });
});

it("changes no file: it sweeps no staged file and adopts no database copy", () => {
  withFolder(({ database, folder }) => {
    write(
      folder,
      `${id("a")}.json`,
      manifest(id("a"), "2026-11-20T10:00:00.000Z"),
    );
    write(folder, `${id("b")}.sqlite.tmp`, "staged");
    write(folder, `purged.json.${id("c")}.tmp`, "{}");
    write(folder, `${id("d")}.sqlite`, "a copy with no manifest");
    const before = listing(folder);
    const contents = before.map(([name]) =>
      readFileSync(join(folder, String(name)), "utf8"),
    );
    expect(readSnapshotFacts(database).map((row) => row.id)).toEqual([id("a")]);
    expect(listing(folder)).toEqual(before);
    expect(
      before.map(([name]) => readFileSync(join(folder, String(name)), "utf8")),
    ).toEqual(contents);
  });
});

it("leaves out a manifest that cannot be read, is not its own id, or is not a file, and keeps the others", () => {
  withFolder(({ database, folder }) => {
    write(
      folder,
      `${id("a")}.json`,
      manifest(id("a"), "2026-11-20T10:00:00.000Z"),
    );
    write(folder, `${id("b")}.json`, "{ not json");
    write(
      folder,
      `${id("c")}.json`,
      manifest(id("a"), "2026-11-23T10:00:00.000Z"),
    );
    write(folder, `${id("d")}.json`, manifest(id("d"), "yesterday"));
    write(folder, `${id("e")}.json`, { id: id("e") });
    mkdirSync(join(folder, `${id("f")}.json`));
    write(folder, "notes.json", manifest(id("a"), "2026-11-24T10:00:00.000Z"));
    write(folder, `${id("9")}.txt`, "text");
    if (canLinkFiles)
      symlinkSync(
        join(folder, `${id("a")}.json`),
        join(folder, `${id("7")}.json`),
      );
    expect(readSnapshotFacts(database).map((row) => row.id)).toEqual([id("a")]);
  });
});

it.skipIf(!canLinkFiles)(
  "does not follow a symbolic link, even one named as a manifest",
  () => {
    withFolder(({ database, folder }) => {
      write(
        folder,
        `${id("a")}.json`,
        manifest(id("a"), "2026-11-20T10:00:00.000Z"),
      );
      const outside = join(folder, "..", "elsewhere.json");
      writeFileSync(
        outside,
        JSON.stringify(manifest(id("b"), "2026-11-25T10:00:00.000Z")),
      );
      symlinkSync(outside, join(folder, `${id("b")}.json`));
      expect(readSnapshotFacts(database).map((row) => row.id)).toEqual([
        id("a"),
      ]);
    });
  },
);
