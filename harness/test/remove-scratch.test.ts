import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "@effect/vitest";
import { withScratch } from "../src/scratch.ts";
import { canLink, hasDarwinTemp } from "./support/platform.ts";

// scripts/remove-scratch.sh (P2 8e5e19ca): it deletes a folder that is a direct child of the user temp folder, or of the .scratch of
// the checkout the script belongs to, whose name starts with the given prefix, and nothing else. Each case builds real folders in
// a fake checkout under the user temp folder (the real script copied to <checkout>/scripts/) and runs the script on them; the
// folders it accepts are removed by the script itself.
const script = fileURLToPath(
  new URL("../../scripts/remove-scratch.sh", import.meta.url),
);

const run = (
  args: readonly string[],
  where: { cwd?: string; script?: string } = {},
) => {
  const result = spawnSync("sh", [where.script ?? script, ...args], {
    encoding: "utf8",
    timeout: 10_000,
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin" },
    ...(where.cwd ? { cwd: where.cwd } : {}),
  });
  return { status: result.status, stderr: result.stderr };
};

/** A fake checkout: the real script in `scripts/`, an empty `.scratch/`, and a decoy that must never be touched. */
function checkout(parent: string, name: string) {
  const root = join(parent, name);
  mkdirSync(join(root, "scripts"), { recursive: true });
  mkdirSync(join(root, ".scratch"));
  copyFileSync(script, join(root, "scripts", "remove-scratch.sh"));
  return {
    root,
    scratch: join(root, ".scratch"),
    script: join(root, "scripts", "remove-scratch.sh"),
  };
}

/** A folder with a file in it and a folder in that, so that a deletion is the whole tree. */
function folder(path: string) {
  mkdirSync(join(path, "inner", "deeper"), { recursive: true });
  writeFileSync(join(path, "inner", "deeper", "file.txt"), "x");
  return path;
}

it.runIf(hasDarwinTemp)(
  "deletes a direct child of the user temp folder that carries the prefix, with everything in it",
  async () => {
    await withScratch("remove-scratch-temp", async (root) => {
      const temp = realpathSync(join(root, ".."));
      const target = folder(mkdtempSync(join(temp, "todo-rs-temp-")));
      try {
        expect(run([target, "todo-rs-temp-"])).toEqual({
          status: 0,
          stderr: "",
        });
        expect(existsSync(target)).toBe(false);
      } finally {
        run([target, "todo-rs-temp-"]);
      }
    });
  },
);

it("deletes a direct child of the checkout's own .scratch, from the checkout and from anywhere else", async () => {
  await withScratch("remove-scratch-own", async (root) => {
    const own = checkout(root, "own");
    const elsewhere = join(root, "elsewhere");
    mkdirSync(elsewhere);
    // From the checkout, with the relative script path an agent types.
    const near = folder(join(own.scratch, "p9-near"));
    expect(
      run([".scratch/p9-near", "p9-"], {
        cwd: own.root,
        script: "scripts/remove-scratch.sh",
      }),
    ).toEqual({ status: 0, stderr: "" });
    expect(existsSync(near)).toBe(false);
    // From another folder, with absolute paths: the checkout is the script's, not the working directory's.
    const far = folder(join(own.scratch, "p9-far"));
    expect(run([far, "p9-"], { cwd: elsewhere, script: own.script })).toEqual({
      status: 0,
      stderr: "",
    });
    expect(existsSync(far)).toBe(false);
    // From a subfolder of the checkout, with a script path relative to it.
    const sub = join(own.root, "harness");
    mkdirSync(sub);
    const deep = folder(join(own.scratch, "p9-deep"));
    expect(
      run(["../.scratch/p9-deep", "p9-"], {
        cwd: sub,
        script: "../scripts/remove-scratch.sh",
      }),
    ).toEqual({ status: 0, stderr: "" });
    expect(existsSync(deep)).toBe(false);
    expect(existsSync(own.scratch)).toBe(true);
  });
});

it("says nothing and succeeds when the folder is already gone", async () => {
  await withScratch("remove-scratch-gone", async (root) => {
    const own = checkout(root, "own");
    const runOwn = (args: readonly string[]) =>
      run(args, { script: own.script });
    expect(runOwn([join(own.scratch, "p9-gone"), "p9-"])).toEqual({
      status: 0,
      stderr: "",
    });
  });
});

it("refuses everything that is not a direct child of one of the two folders, and leaves it where it is", async () => {
  await withScratch("remove-scratch-refused", async (root) => {
    const own = checkout(root, "own");
    const runOwn = (args: readonly string[]) =>
      run(args, { script: own.script });
    const sibling = checkout(root, "sibling");
    const cases: [string, string, string][] = [
      [".scratch itself", own.scratch, "x"],
      ["a grandchild of .scratch", join(own.scratch, "p9-a", "p9-b"), "p9-"],
      [
        "a folder in the checkout, outside .scratch",
        join(own.root, "p9-x"),
        "p9-",
      ],
      [
        "a child of another folder named .scratch",
        join(root, "other", ".scratch", "p9-x"),
        "p9-",
      ],
      [
        "a child of a sibling checkout's .scratch",
        join(sibling.scratch, "p9-x"),
        "p9-",
      ],
      [
        "a child of the sandbox, not of the temp folder",
        join(root, "p9-x"),
        "p9-",
      ],
    ];
    for (const [, path] of cases) folder(path);
    for (const [name, path, prefix] of cases) {
      const result = runOwn([path, prefix]);
      expect(result.status, name).toBe(4);
      expect(result.stderr, name).toContain("refused");
      expect(result.stderr, name).toContain("not directly inside");
      expect(existsSync(join(path, "inner", "deeper", "file.txt")), name).toBe(
        true,
      );
    }
  });
});

it("refuses a path that only lands outside once its .. are resolved", async () => {
  await withScratch("remove-scratch-dots", async (root) => {
    const own = checkout(root, "own");
    const runOwn = (args: readonly string[]) =>
      run(args, { script: own.script });
    const target = folder(join(own.root, "p9-x"));
    expect(runOwn([join(own.scratch, "..", "p9-x"), "p9-"])).toMatchObject({
      status: 4,
    });
    expect(
      runOwn([join(own.scratch, "p9-a", "..", "..", "p9-x"), "p9-"]),
    ).toMatchObject({ status: 4 });
    expect(existsSync(join(target, "inner"))).toBe(true);
  });
});

it("refuses a name without the prefix", async () => {
  await withScratch("remove-scratch-prefix", async (root) => {
    const own = checkout(root, "own");
    const runOwn = (args: readonly string[]) =>
      run(args, { script: own.script });
    const target = folder(join(own.scratch, "q-x"));
    const result = runOwn([target, "p9-"]);
    expect(result.status).toBe(4);
    expect(result.stderr).toContain("name lacks prefix p9-");
    expect(existsSync(join(target, "inner"))).toBe(true);
    // The prefix is the start of the name, not a part of it.
    const inside = folder(join(own.scratch, "q-p9-x"));
    expect(runOwn([inside, "p9-"])).toMatchObject({ status: 4 });
    expect(existsSync(join(inside, "inner"))).toBe(true);
  });
});

it("refuses an empty prefix, a prefix with a slash and a prefix with a leading dot", async () => {
  await withScratch("remove-scratch-bad-prefix", async (root) => {
    const own = checkout(root, "own");
    const runOwn = (args: readonly string[]) =>
      run(args, { script: own.script });
    const target = folder(join(own.scratch, "p9-x"));
    const dotted = folder(join(own.scratch, ".p9-x"));
    expect(runOwn([target, ""]).status).not.toBe(0);
    expect(runOwn([target, "p9-/x"])).toMatchObject({ status: 4 });
    expect(runOwn([target, "../p9-"])).toMatchObject({ status: 4 });
    expect(runOwn([dotted, ".p9-"])).toMatchObject({ status: 4 });
    expect(runOwn([dotted, "."])).toMatchObject({ status: 4 });
    expect(existsSync(join(target, "inner"))).toBe(true);
    expect(existsSync(join(dotted, "inner"))).toBe(true);
  });
});

it.runIf(canLink)(
  "refuses a symlink, even one to a folder it would accept",
  async () => {
    await withScratch("remove-scratch-link", async (root) => {
      const own = checkout(root, "own");
      const runOwn = (args: readonly string[]) =>
        run(args, { script: own.script });
      const real = folder(join(own.scratch, "p9-real"));
      const link = join(own.scratch, "p9-link");
      symlinkSync(real, link);
      const result = runOwn([link, "p9-"]);
      expect(result.status).toBe(4);
      expect(result.stderr).toContain("refused symlink");
      expect(existsSync(join(real, "inner"))).toBe(true);
      expect(lstatSync(link).isSymbolicLink()).toBe(true);
      // A dangling link is a symlink too.
      const dangling = join(own.scratch, "p9-dangling");
      symlinkSync(join(own.scratch, "p9-nowhere"), dangling);
      expect(runOwn([dangling, "p9-"])).toMatchObject({ status: 4 });
      expect(lstatSync(dangling).isSymbolicLink()).toBe(true);
    });
  },
);

it.runIf(canLink)("refuses a symlink in the user temp folder too", async () => {
  await withScratch("remove-scratch-temp-link", async (root) => {
    const temp = realpathSync(join(root, ".."));
    const real = folder(mkdtempSync(join(temp, "todo-rs-real-")));
    const link = join(temp, `todo-rs-link-${process.pid}`);
    symlinkSync(real, link);
    try {
      expect(run([link, "todo-rs-"])).toMatchObject({ status: 4 });
      expect(run([`${link}/`, "todo-rs-"])).toMatchObject({ status: 4 });
      expect(existsSync(join(real, "inner"))).toBe(true);
    } finally {
      run([real, "todo-rs-real-"]);
      unlinkSync(link);
    }
  });
});

it.runIf(canLink)(
  "refuses a .scratch that is itself a symlink to somewhere else, and a file",
  async () => {
    await withScratch("remove-scratch-linked-scratch", async (root) => {
      const own = checkout(root, "own");
      const runOwn = (args: readonly string[]) =>
        run(args, { script: own.script });
      // A checkout whose .scratch is a link to a folder that is not under it.
      const linkedRoot = join(root, "linked");
      mkdirSync(join(linkedRoot, "scripts"), { recursive: true });
      copyFileSync(script, join(linkedRoot, "scripts", "remove-scratch.sh"));
      const elsewhere = join(root, "elsewhere-scratch");
      mkdirSync(elsewhere);
      symlinkSync(elsewhere, join(linkedRoot, ".scratch"));
      const target = folder(join(elsewhere, "p9-x"));
      expect(
        run([join(linkedRoot, ".scratch", "p9-x"), "p9-"], {
          script: join(linkedRoot, "scripts", "remove-scratch.sh"),
        }),
      ).toMatchObject({ status: 4 });
      expect(existsSync(join(target, "inner"))).toBe(true);
      const file = join(own.scratch, "p9-file");
      writeFileSync(file, "x");
      expect(runOwn([file, "p9-"])).toMatchObject({ status: 4 });
      expect(existsSync(file)).toBe(true);
    });
  },
);

it("takes the checkout from the script, so a decoy checkout in the working directory does not pass", async () => {
  await withScratch("remove-scratch-decoy", async (root) => {
    const real = checkout(root, "real");
    const decoy = checkout(root, "decoy");
    const target = folder(join(decoy.scratch, "p9-x"));
    // The real script, run from inside the decoy, on a path the decoy's own script would accept.
    expect(
      run([".scratch/p9-x", "p9-"], {
        cwd: decoy.root,
        script: real.script,
      }),
    ).toMatchObject({ status: 4 });
    expect(existsSync(join(target, "inner"))).toBe(true);
    // The decoy's own script does delete it.
    expect(run([target, "p9-"], { script: decoy.script })).toEqual({
      status: 0,
      stderr: "",
    });
    expect(existsSync(target)).toBe(false);
  });
});

it("names both folders it accepts when it refuses", async () => {
  await withScratch("remove-scratch-message", async (root) => {
    const own = checkout(root, "own");
    const target = folder(join(root, "p9-x"));
    const result = run([target, "p9-"], { script: own.script });
    expect(result.status).toBe(4);
    // The script prints paths as its shell does, which on Windows is Git Bash.
    expect(result.stderr).toContain(
      canLink ? join(own.root, ".scratch") : "/own/.scratch",
    );
    expect(result.stderr).toContain("not directly inside");
  });
});
