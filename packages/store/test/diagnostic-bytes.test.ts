import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { canLinkFiles, linkFolder } from "../../../scripts/test-files.ts";
import { storageBytesOf, treeBytes } from "../src/diagnostics/bytes.ts";

const bytes = (length: number) => Buffer.alloc(length, 1);

it("adds up a folder, its sub-folders and files, and counts a missing path as nothing", () => {
  const scratch = createScratchDirectory("m68-bytes-");
  try {
    mkdirSync(join(scratch.path, "a", "b"), { recursive: true });
    writeFileSync(join(scratch.path, "one"), bytes(10));
    writeFileSync(join(scratch.path, "a", "two"), bytes(200));
    writeFileSync(join(scratch.path, "a", "b", "three"), bytes(3000));
    expect(treeBytes(scratch.path)).toBe(3210);
    expect(treeBytes(join(scratch.path, "a"))).toBe(3200);
    expect(treeBytes(join(scratch.path, "one"))).toBe(10);
    expect(treeBytes(join(scratch.path, "missing"))).toBe(0);
  } finally {
    scratch.remove();
  }
});

it("does not follow a symbolic link, to a file or to a folder", () => {
  const scratch = createScratchDirectory("m68-bytes-");
  try {
    mkdirSync(join(scratch.path, "outside"));
    writeFileSync(join(scratch.path, "outside", "big"), bytes(5000));
    mkdirSync(join(scratch.path, "tree"));
    writeFileSync(join(scratch.path, "tree", "own"), bytes(7));
    if (canLinkFiles)
      symlinkSync(
        join(scratch.path, "outside", "big"),
        join(scratch.path, "tree", "file-link"),
      );
    linkFolder(
      join(scratch.path, "outside"),
      join(scratch.path, "tree", "folder-link"),
    );
    expect(treeBytes(join(scratch.path, "tree"))).toBe(7);
    expect(treeBytes(join(scratch.path, "tree", "folder-link"))).toBe(0);
  } finally {
    scratch.remove();
  }
});

it("reads the database, its write-ahead log and the Attachment folder, each 0 when absent", () => {
  const scratch = createScratchDirectory("m68-bytes-");
  try {
    const databasePath = join(scratch.path, "todo.db");
    const attachmentRoot = join(scratch.path, "attachments");
    expect(storageBytesOf({ databasePath, attachmentRoot })).toEqual({
      database_bytes: 0,
      wal_bytes: 0,
      attachment_store_bytes: 0,
    });
    writeFileSync(databasePath, bytes(4096));
    writeFileSync(`${databasePath}-wal`, bytes(512));
    mkdirSync(join(attachmentRoot, "work", "t1"), { recursive: true });
    writeFileSync(join(attachmentRoot, "work", "t1", "a.png"), bytes(100));
    writeFileSync(join(attachmentRoot, "work", "t1", "b.png"), bytes(23));
    expect(storageBytesOf({ databasePath, attachmentRoot })).toEqual({
      database_bytes: 4096,
      wal_bytes: 512,
      attachment_store_bytes: 123,
    });
  } finally {
    scratch.remove();
  }
});
