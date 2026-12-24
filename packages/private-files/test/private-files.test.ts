import { execFileSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import {
  hasPrivateMode,
  makeDirectoryPrivate,
  makePrivateDirectory,
  makePrivateFile,
  onWindows,
  replaceFile,
  syncFile,
  tryLock,
} from "../src/index.ts";

let scratch: ReturnType<typeof createScratchDirectory>;
beforeEach(() => {
  scratch = createScratchDirectory("todo-private-files-");
});
afterEach(() => scratch.remove());

const isPrivate = (path: string, mode: number) =>
  hasPrivateMode(path, statSync(path), mode);
const grant = (path: string, rights: string) =>
  execFileSync("icacls", [path, "/grant", `*S-1-1-0:${rights}`], {
    stdio: "ignore",
  });

describe("private files on this platform", () => {
  it("makes folders and the files in them private", () => {
    const deep = join(scratch.path, "a", "b");
    makePrivateDirectory(deep, { recursive: true });
    makePrivateDirectory(deep, { recursive: true });
    expect(isPrivate(join(scratch.path, "a"), 0o700)).toBe(true);
    expect(isPrivate(deep, 0o700)).toBe(true);
    const file = join(deep, "file");
    writeFileSync(file, "x", { mode: 0o600 });
    expect(isPrivate(file, 0o600)).toBe(true);
  });

  it("reports an existing folder and a missing parent as mkdir does", () => {
    const path = join(scratch.path, "once");
    makePrivateDirectory(path);
    expect(() => makePrivateDirectory(path)).toThrow(
      expect.objectContaining({ code: "EEXIST" }),
    );
    expect(() =>
      makePrivateDirectory(join(scratch.path, "none", "child")),
    ).toThrow(expect.objectContaining({ code: "ENOENT" }));
    const file = join(scratch.path, "file");
    writeFileSync(file, "x");
    expect(() => makePrivateDirectory(file, { recursive: true })).toThrow(
      expect.objectContaining({ code: "EEXIST" }),
    );
  });

  it("flushes a file and a folder", () => {
    const file = join(scratch.path, "file");
    writeFileSync(file, "x");
    syncFile(file);
    syncFile(scratch.path);
    expect(() => syncFile(join(scratch.path, "none"))).toThrow(
      expect.objectContaining({ code: "ENOENT" }),
    );
  });

  it("replaces an existing file", () => {
    const [from, to] = [join(scratch.path, "from"), join(scratch.path, "to")];
    writeFileSync(from, "new");
    writeFileSync(to, "old");
    replaceFile(from, to);
    expect(readFileSync(to, "utf8")).toBe("new");
    expect(existsSync(from)).toBe(false);
  });
});

describe.runIf(onWindows)("private files on Windows", () => {
  it("does not take a folder that others can reach for private, and can close it", () => {
    const open = join(scratch.path, "open");
    mkdirSync(open);
    grant(open, "(OI)(CI)(M)");
    const file = join(open, "file");
    writeFileSync(file, "x", { mode: 0o600 });
    expect(isPrivate(open, 0o700)).toBe(false);
    expect(isPrivate(file, 0o600)).toBe(false);
    // A folder made inside it is private from the start: it inherits nothing.
    const inner = join(open, "inner");
    makePrivateDirectory(inner);
    expect(isPrivate(inner, 0o700)).toBe(true);
    makeDirectoryPrivate(open);
    expect(isPrivate(open, 0o700)).toBe(true);
    expect(isPrivate(file, 0o600)).toBe(true);
  });

  it("closes one file in a folder that stays open", () => {
    const open = join(scratch.path, "open");
    mkdirSync(open);
    grant(open, "(OI)(CI)(R)");
    const file = join(open, "file");
    writeFileSync(file, "x");
    makePrivateFile(file);
    expect(isPrivate(file, 0o600)).toBe(true);
    expect(isPrivate(open, 0o700)).toBe(false);
    expect(readFileSync(file, "utf8")).toBe("x");
  });

  it("handles a path longer than MAX_PATH", () => {
    const deep = join(
      scratch.path,
      ..."abcdef".split("").map((letter) => letter.repeat(60)),
    );
    makePrivateDirectory(deep, { recursive: true });
    expect(deep.length).toBeGreaterThan(300);
    expect(lstatSync(deep).isDirectory()).toBe(true);
    expect(isPrivate(deep, 0o700)).toBe(true);
  });

  it("names the missing path", () => {
    expect(() =>
      hasPrivateMode(join(scratch.path, "none"), { uid: 0, mode: 0 }, 0o600),
    ).toThrow(expect.objectContaining({ code: "ENOENT" }));
  });

  it("holds one lock at a time, on a new or an existing file, and leaves the bytes readable", () => {
    const file = join(scratch.path, "file");
    writeFileSync(file, "bytes");
    for (const path of [file, join(scratch.path, "new")]) {
      const release = tryLock(path);
      expect(release).toBeDefined();
      expect(tryLock(path)).toBeUndefined();
      expect(readFileSync(file, "utf8")).toBe("bytes");
      release?.();
      release?.();
      const again = tryLock(path);
      expect(again).toBeDefined();
      again?.();
    }
  });

  it("waits out a holder that keeps the target of a rename open for a moment", async () => {
    const [from, to] = [join(scratch.path, "from"), join(scratch.path, "to")];
    writeFileSync(from, "new");
    writeFileSync(to, "old");
    const holder = Bun.spawn(
      [
        process.execPath,
        "-e",
        `const fs=require("node:fs");const fd=fs.openSync(${JSON.stringify(to)},"r");console.log("held");setTimeout(()=>{fs.closeSync(fd);process.exit()},150)`,
      ],
      { stdout: "pipe" },
    );
    await holder.stdout.getReader().read();
    replaceFile(from, to);
    expect(readFileSync(to, "utf8")).toBe("new");
    await holder.exited;
  }, 30_000);

  it("gives up on a target that stays open", () => {
    const [from, to] = [join(scratch.path, "from"), join(scratch.path, "to")];
    writeFileSync(from, "new");
    writeFileSync(to, "old");
    const fd = openSync(to, "r");
    try {
      expect(() => replaceFile(from, to)).toThrow(
        expect.objectContaining({ code: "EPERM" }),
      );
    } finally {
      closeSync(fd);
    }
    expect(readFileSync(to, "utf8")).toBe("old");
  });
});
