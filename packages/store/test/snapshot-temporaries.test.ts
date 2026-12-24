import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { canLinkFiles, linkFolder } from "../../../scripts/test-files.ts";
import { sweepJsonTemporaries, writeJson } from "../src/snapshots/files.ts";

// P2 8b18243a: the staged JSON files that a killed process leaves in the
// snapshots folder. This file needs no Engine, no port and no window: the
// open path that calls the sweep is proven by the packaged cases in
// snapshot-runtime.test.ts.
// U1 to U4 are digits only. U5 to U7 carry hex letters, so a stray proves that
// the rule reads them. UP is only ever planted in capitals: the volume is case
// insensitive, so no name here may equal another one with its case folded.
const [U1, U2, U3, U4, U5, U6, U7, UP] = [
  "11111111-1111-4111-8111-111111111111",
  "22222222-2222-4222-8222-222222222222",
  "33333333-3333-4333-8333-333333333333",
  "44444444-4444-4444-8444-444444444444",
  "abcdef01-2345-4678-89ab-cdef01234567",
  "fedcba98-7654-4321-8abc-def012345678",
  "0123abcd-ef01-4234-9567-89abcdef0123",
  "deadbeef-dead-4bee-8fed-deadbeefdead",
] as const;

// The three kinds, each named after the code that writes it.
const strays = {
  journal: `purged.json.${U5}.tmp`, // writeJson, through writeJournal
  manifest: `${U6}.json.${U5}.tmp`, // writeJson, through replaceManifest
  staged: `${U7}.json.tmp`, // publishOwnerSnapshot's staged manifest
} as const;
const dead = Object.values(strays).sort();

// Look-alikes: each is one edge away from a stray, and each must survive.
const lookalikes = [
  "notes.json.tmp",
  "purged.json.tmp",
  `notes.json.${U5}.tmp`,
  `purged.json.old.${U5}.tmp`,
  `purged.json.${U5}.tmp.bak`,
  `purged.json.${UP.toUpperCase()}.tmp`,
  `${UP.toUpperCase()}.json.tmp`,
  `${UP.toUpperCase()}.json.${U3}.tmp`,
  `${U2}.json.${UP.toUpperCase()}.tmp`,
  `${U6}.sqlite.json.tmp`,
  `${U7}.json.tmp.${U5}`,
  `${U7}.json.tmp.bak`,
  `${U7}.sqlite.tmp`,
  `${U6}.json.${U5}.tmp.json`,
  `x${U7}.json.tmp`,
  `.${U7}.json.tmp`,
  `${U7.slice(1)}.json.tmp`,
  `${U2}.JSON.tmp`,
  "purged.json",
  `${U4}.json`,
].sort();

function inScratch<A>(body: (root: string) => A) {
  const scratch = createScratchDirectory("p2-sweep-");
  try {
    return body(scratch.path);
  } finally {
    scratch.remove();
  }
}

const plant = (folder: string, names: readonly string[]) => {
  for (const name of names)
    writeFileSync(join(folder, name), name === "purged.json" ? "[]" : "{", {
      mode: 0o600,
    });
};

describe("sweepJsonTemporaries", () => {
  it("removes the three kinds of staged JSON file a dead process leaves, and nothing else", () => {
    inScratch((root) => {
      const folder = join(root, "snapshots");
      mkdirSync(folder, { mode: 0o700 });
      mkdirSync(join(root, "elsewhere"));
      writeFileSync(join(root, "elsewhere", "keep.txt"), "kept", {
        mode: 0o600,
      });
      plant(folder, [...dead, ...lookalikes]);
      const link = canLinkFiles ? symlinkSync : linkFolder;
      // A directory, a symlink to a file outside, and a dangling symlink,
      // each named like a stray, are not files the writers ever leave.
      mkdirSync(join(folder, `purged.json.${U3}.tmp`));
      writeFileSync(join(folder, `purged.json.${U3}.tmp`, "inner"), "inner", {
        mode: 0o600,
      });
      link(
        join(root, "elsewhere", "keep.txt"),
        join(folder, `${U3}.json.${U1}.tmp`),
      );
      link("nowhere", join(folder, `${U1}.json.tmp`));
      // The sweep is not recursive, and it stays inside the folder.
      mkdirSync(join(folder, "nested"));
      plant(join(folder, "nested"), dead);
      plant(root, dead);

      expect(sweepJsonTemporaries(folder)).toEqual(dead);

      expect(readdirSync(folder).sort()).toEqual(
        [
          ...lookalikes,
          `purged.json.${U3}.tmp`,
          `${U3}.json.${U1}.tmp`,
          `${U1}.json.tmp`,
          "nested",
        ].sort(),
      );
      expect(readdirSync(join(folder, "nested")).sort()).toEqual(dead);
      expect(readdirSync(join(folder, `purged.json.${U3}.tmp`))).toEqual([
        "inner",
      ]);
      expect(readFileSync(join(root, "elsewhere", "keep.txt"), "utf8")).toBe(
        "kept",
      );
      expect(readFileSync(join(folder, "purged.json"), "utf8")).toBe("[]");
      for (const name of dead) expect(existsSync(join(root, name))).toBe(true);
    });
  });

  it("removes nothing the second time", () => {
    inScratch((root) => {
      const folder = join(root, "snapshots");
      mkdirSync(folder, { mode: 0o700 });
      plant(folder, dead);
      expect(sweepJsonTemporaries(folder)).toEqual(dead);
      expect(sweepJsonTemporaries(folder)).toEqual([]);
      expect(readdirSync(folder)).toEqual([]);
    });
  });

  it("neither creates a missing folder nor follows a symlinked or plain-file one", () => {
    inScratch((root) => {
      const folder = join(root, "snapshots");
      expect(sweepJsonTemporaries(folder)).toEqual([]);
      expect(existsSync(folder)).toBe(false);

      const elsewhere = join(root, "elsewhere");
      mkdirSync(elsewhere);
      plant(elsewhere, dead);
      linkFolder(elsewhere, folder);
      expect(sweepJsonTemporaries(folder)).toEqual([]);
      expect(lstatSync(folder).isSymbolicLink()).toBe(true);
      expect(readdirSync(elsewhere).sort()).toEqual(dead);

      const file = join(root, "plain");
      writeFileSync(file, "not a folder", { mode: 0o600 });
      expect(sweepJsonTemporaries(file)).toEqual([]);
      expect(readFileSync(file, "utf8")).toBe("not a folder");
    });
  });

  // The names above are literals. These two prove they are the names writeJson
  // really stages: the temporary exists while the value is serialized.
  it.each([
    ["purged.json", /^purged\.json\.[0-9a-f-]{36}\.tmp$/u],
    [`${U2}.json`, new RegExp(`^${U2}\\.json\\.[0-9a-f-]{36}\\.tmp$`, "u")],
  ])(
    "removes the very temporary that writeJson stages for %s",
    (target, shape) => {
      inScratch((root) => {
        const folder = join(root, "snapshots");
        mkdirSync(folder, { mode: 0o700 });
        let staged: string[] = [];
        writeJson(join(folder, target), {
          toJSON() {
            staged = readdirSync(folder);
            return [];
          },
        });
        expect(staged).toHaveLength(1);
        const [name = ""] = staged;
        expect(name).toMatch(shape);
        expect(readdirSync(folder)).toEqual([target]);
        // The kill left it behind: the same name, back in the folder.
        writeFileSync(join(folder, name), "{", { mode: 0o600 });
        expect(sweepJsonTemporaries(folder)).toEqual([name]);
        expect(readdirSync(folder)).toEqual([target]);
        expect(readFileSync(join(folder, target), "utf8")).toBe("[]");
      });
    },
  );
});
