import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import {
  canLinkFiles,
  linkFolder,
  refuseFileRemoval,
  refuseRemoval,
} from "../../../scripts/test-files.ts";
import {
  loadManifests,
  sweepJsonTemporaries,
  sweepStagedCopies,
} from "../src/snapshots/files.ts";

// P3 128d243b: the staged Snapshot copies that a killed process leaves in the
// snapshots folder, and a stray that cannot be removed. This file needs no
// Engine, no port and no window; the open path that calls the sweeps is proven
// by the packaged cases in snapshot-runtime.test.ts.
// U1, U2 and U4 are digits only. U5 to U7 carry hex letters, so a stray proves
// that the rule reads them. UP is only ever planted in capitals: the volume is
// case insensitive, so no name here may equal another one with its case folded.
const [U1, U2, U4, U5, U6, U7, UP] = [
  "11111111-1111-4111-8111-111111111111",
  "22222222-2222-4222-8222-222222222222",
  "44444444-4444-4444-8444-444444444444",
  "abcdef01-2345-4678-89ab-cdef01234567",
  "fedcba98-7654-4321-8abc-def012345678",
  "0123abcd-ef01-4234-9567-89abcdef0123",
  "deadbeef-dead-4bee-8fed-deadbeefdead",
] as const;

// The two stage names, each with the files SQLite keeps beside a database.
const suffixes = ["", "-wal", "-shm", "-journal"] as const;
const staged = [`${U5}.sqlite.tmp`, `.restore-${U6}.sqlite`]
  .flatMap((name) => suffixes.map((suffix) => `${name}${suffix}`))
  .sort();

// The names the JSON sweep owns (P2 8b18243a): this sweep must not touch them.
const jsonStrays = [
  `purged.json.${U5}.tmp`,
  `${U6}.json.${U5}.tmp`,
  `${U7}.json.tmp`,
].sort();

// Look-alikes: each is one edge away from a stage name, and each must survive.
const lookalikes = [
  `${U7}.sqlite`,
  `${U5}.sqlite-wal`,
  `${U5}.sqlite-shm`,
  `${U5}.sqlite.tmp.bak`,
  `${U5}.sqlite.tmp-other`,
  `${U5}.sqlite.tmp-wal.bak`,
  `${U5}0.sqlite.tmp`,
  `${U7.slice(1)}.sqlite.tmp`,
  `${UP.toUpperCase()}.sqlite.tmp`,
  `.restore-${UP.toUpperCase()}.sqlite`,
  `.restore-${U6}.sqlite.bak`,
  `.restore-${U6}.sqlite-lock`,
  `.restore-${U6}.tmp`,
  `.restore-${U6.slice(1)}.sqlite`,
  `restore-${U6}.sqlite`,
  `x.restore-${U6}.sqlite`,
  "purged.json",
  `${U4}.json`,
].sort();

type Traps = {
  /** Makes one file impossible to unlink. */
  readonly immutable: (path: string) => void;
  /** Makes a folder's files impossible to remove, until the returned function runs. */
  readonly seal: (folder: string) => () => void;
};

// Everything a trap undoes is undone before the scratch folder is removed.
function inScratch<A>(body: (root: string, traps: Traps) => A) {
  const scratch = createScratchDirectory("p3-sweep-");
  const undo: Array<() => void> = [];
  try {
    return body(scratch.path, {
      immutable(path) {
        undo.push(refuseFileRemoval(dirname(path), basename(path)));
      },
      seal(folder) {
        const unseal = refuseRemoval(folder);
        undo.push(unseal);
        return unseal;
      },
    });
  } finally {
    for (const restore of undo.reverse()) restore();
    scratch.remove();
  }
}

// What the sweep wrote to stderr and to stdout while `body` ran.
function recording<A>(body: () => A) {
  const stderr: string[] = [];
  const stdout: string[] = [];
  const writeError = process.stderr.write.bind(process.stderr);
  const writeOut = process.stdout.write.bind(process.stdout);
  process.stderr.write = ((chunk: string | Uint8Array) => {
    stderr.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  process.stdout.write = ((chunk: string | Uint8Array) => {
    stdout.push(String(chunk));
    return true;
  }) as typeof process.stdout.write;
  try {
    const value = body();
    return { value, stderr, stdout };
  } finally {
    process.stderr.write = writeError;
    process.stdout.write = writeOut;
  }
}

function removalError(path: string) {
  try {
    rmSync(path, { force: true });
  } catch (error) {
    return (error as { code?: string }).code ?? "";
  }
  return "";
}

const warning = (name: string, code: string) =>
  `todo-store: warning: could not remove stray ${name} from the snapshots folder (${code}); it stays and the next open tries again\n`;

const plant = (folder: string, names: readonly string[]) => {
  for (const name of names)
    writeFileSync(join(folder, name), name === "purged.json" ? "[]" : "x", {
      mode: 0o600,
    });
};

const folderIn = (root: string) => {
  const folder = join(root, "snapshots");
  mkdirSync(folder, { mode: 0o700 });
  return folder;
};

describe("sweepStagedCopies", () => {
  it("removes the staged copies a dead process leaves, with their SQLite files, and nothing else", () => {
    inScratch((root) => {
      const folder = folderIn(root);
      mkdirSync(join(root, "elsewhere"));
      writeFileSync(join(root, "elsewhere", "keep.txt"), "kept", {
        mode: 0o600,
      });
      plant(folder, [...staged, ...lookalikes, ...jsonStrays]);
      const link = canLinkFiles ? symlinkSync : linkFolder;
      // A symlink and a dangling symlink named like a stage name: only the link
      // goes, never what it points at.
      link(
        join(root, "elsewhere", "keep.txt"),
        join(folder, `.restore-${U1}.sqlite`),
      );
      link("nowhere", join(folder, `${U2}.sqlite.tmp-journal`));
      // The sweep is not recursive, and it stays inside the folder.
      mkdirSync(join(folder, "nested"));
      plant(join(folder, "nested"), staged);
      plant(root, staged);

      const { value, stderr, stdout } = recording(() =>
        sweepStagedCopies(folder),
      );

      expect(value).toEqual(
        [...staged, `.restore-${U1}.sqlite`, `${U2}.sqlite.tmp-journal`].sort(),
      );
      expect(readdirSync(folder).sort()).toEqual(
        [...lookalikes, ...jsonStrays, "nested"].sort(),
      );
      expect(readdirSync(join(folder, "nested")).sort()).toEqual(staged);
      expect(readFileSync(join(root, "elsewhere", "keep.txt"), "utf8")).toBe(
        "kept",
      );
      expect(readFileSync(join(folder, "purged.json"), "utf8")).toBe("[]");
      for (const name of staged)
        expect(existsSync(join(root, name))).toBe(true);
      expect(stderr).toEqual([]);
      expect(stdout).toEqual([]);
    });
  });

  it("removes nothing the second time", () => {
    inScratch((root) => {
      const folder = folderIn(root);
      plant(folder, staged);
      expect(sweepStagedCopies(folder)).toEqual(staged);
      expect(sweepStagedCopies(folder)).toEqual([]);
      expect(readdirSync(folder)).toEqual([]);
    });
  });

  it("neither creates a missing folder nor follows a symlinked or plain-file one", () => {
    inScratch((root) => {
      const folder = join(root, "snapshots");
      expect(sweepStagedCopies(folder)).toEqual([]);
      expect(existsSync(folder)).toBe(false);

      const elsewhere = join(root, "elsewhere");
      mkdirSync(elsewhere);
      plant(elsewhere, staged);
      linkFolder(elsewhere, folder);
      expect(sweepStagedCopies(folder)).toEqual([]);
      expect(lstatSync(folder).isSymbolicLink()).toBe(true);
      expect(readdirSync(elsewhere).sort()).toEqual(staged);

      const file = join(root, "plain");
      writeFileSync(file, "not a folder", { mode: 0o600 });
      expect(sweepStagedCopies(file)).toEqual([]);
      expect(readFileSync(file, "utf8")).toBe("not a folder");
    });
  });

  it("and the staged JSON sweep leave each other's names alone", () => {
    inScratch((root) => {
      const folder = folderIn(root);
      plant(folder, [...staged, ...jsonStrays, ...lookalikes]);
      expect(sweepJsonTemporaries(folder)).toEqual(jsonStrays);
      expect(readdirSync(folder).sort()).toEqual(
        [...staged, ...lookalikes].sort(),
      );
      expect(sweepStagedCopies(folder)).toEqual(staged);
      expect(readdirSync(folder).sort()).toEqual(lookalikes);
    });
  });
});

describe("a stray that cannot be removed", () => {
  it("is recorded once and stays, and the staged copies around it go", () => {
    inScratch((root) => {
      const folder = folderIn(root);
      // rmSync without recursive cannot remove a directory, however it is named.
      const stuck = `${U5}.sqlite.tmp`;
      mkdirSync(join(folder, stuck));
      writeFileSync(join(folder, stuck, "inner"), "inner", { mode: 0o600 });
      plant(folder, [`.restore-${U6}.sqlite`, `.restore-${U6}.sqlite-wal`]);
      plant(folder, [`${U7}.sqlite`]);

      const first = recording(() => sweepStagedCopies(folder));
      expect(first.value).toEqual(
        [`.restore-${U6}.sqlite`, `.restore-${U6}.sqlite-wal`].sort(),
      );
      expect(first.stderr).toEqual([warning(stuck, "ERR_FS_EISDIR")]);
      expect(first.stdout).toEqual([]);
      expect(readdirSync(folder).sort()).toEqual(
        [`${U7}.sqlite`, stuck].sort(),
      );
      expect(readdirSync(join(folder, stuck))).toEqual(["inner"]);

      // The same stray is not said again; a different one still is.
      const other = `${U6}.sqlite.tmp-shm`;
      mkdirSync(join(folder, other));
      const second = recording(() => sweepStagedCopies(folder));
      expect(second.value).toEqual([]);
      expect(second.stderr).toEqual([warning(other, "ERR_FS_EISDIR")]);
      const third = recording(() => sweepStagedCopies(folder));
      expect(third.value).toEqual([]);
      expect(third.stderr).toEqual([]);
      expect(readdirSync(folder).sort()).toEqual(
        [`${U7}.sqlite`, other, stuck].sort(),
      );
    });
  });

  it("is recorded when it is a staged JSON file, which stays while the others go", () => {
    inScratch((root, traps) => {
      const folder = folderIn(root);
      const stuck = `purged.json.${U5}.tmp`;
      plant(folder, [stuck, `${U6}.json.tmp`, `${U6}.json.${U5}.tmp`]);
      traps.immutable(join(folder, stuck));
      // The code is whatever the runtime says for a file its owner cannot unlink.
      const probe = join(root, "probe");
      plant(root, ["probe"]);
      traps.immutable(probe);
      const code = removalError(probe);
      expect(code).toMatch(/^E[A-Z]+$/u);

      const swept = recording(() => sweepJsonTemporaries(folder));
      expect(swept.value).toEqual(
        [`${U6}.json.tmp`, `${U6}.json.${U5}.tmp`].sort(),
      );
      expect(swept.stderr).toEqual([warning(stuck, code)]);
      expect(swept.stdout).toEqual([]);
      expect(readdirSync(folder)).toEqual([stuck]);
      expect(readFileSync(join(folder, stuck), "utf8")).toBe("x");

      const again = recording(() => sweepJsonTemporaries(folder));
      expect(again.value).toEqual([]);
      expect(again.stderr).toEqual([]);
    });
  });

  it("is recorded for every file of a folder that is read-only, and the next sweep removes them", () => {
    inScratch((root, traps) => {
      const folder = folderIn(root);
      plant(folder, [`${U6}.json.tmp`, `.restore-${U5}.sqlite`]);
      const unseal = traps.seal(folder);
      // Bun names the same Windows refusal in more than one way.
      const refused =
        process.platform === "win32"
          ? removalError(join(folder, `${U6}.json.tmp`))
          : "EACCES";

      const json = recording(() => sweepJsonTemporaries(folder));
      const stage = recording(() => sweepStagedCopies(folder));
      expect(json.value).toEqual([]);
      expect(json.stderr).toEqual([warning(`${U6}.json.tmp`, refused)]);
      expect(stage.value).toEqual([]);
      expect(stage.stderr).toEqual([warning(`.restore-${U5}.sqlite`, refused)]);
      expect(readdirSync(folder).sort()).toEqual(
        [`${U6}.json.tmp`, `.restore-${U5}.sqlite`].sort(),
      );

      unseal();
      const later = recording(() => [
        ...sweepJsonTemporaries(folder),
        ...sweepStagedCopies(folder),
      ]);
      expect(later.value).toEqual([`${U6}.json.tmp`, `.restore-${U5}.sqlite`]);
      expect(later.stderr).toEqual([]);
      expect(readdirSync(folder)).toEqual([]);
    });
  });
});

describe("loadManifests", () => {
  it("still sweeps the staged copies it finds while serving, and goes on past one it cannot remove", () => {
    inScratch((root) => {
      const folder = folderIn(root);
      const stuck = `.restore-${U5}.sqlite`;
      mkdirSync(join(folder, stuck));
      // A manifest or a database copy is read, not skipped: leave those two out.
      const inert = lookalikes.filter(
        (name) => name !== `${U7}.sqlite` && name !== `${U4}.json`,
      );
      plant(folder, [`${U6}.sqlite.tmp`, `${U6}.sqlite.tmp-wal`, ...inert]);

      const listed = recording(() => loadManifests(folder));
      expect(listed.value).toEqual([]);
      expect(listed.stderr).toEqual([warning(stuck, "ERR_FS_EISDIR")]);
      expect(listed.stdout).toEqual([]);
      expect(readdirSync(folder).sort()).toEqual([...inert, stuck].sort());

      // A second list neither fails nor says it again.
      const again = recording(() => loadManifests(folder));
      expect(again.value).toEqual([]);
      expect(again.stderr).toEqual([]);
    });
  });
});
