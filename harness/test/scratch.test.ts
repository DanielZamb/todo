import { existsSync, lstatSync } from "node:fs";
import {
  mkdir,
  readFile,
  rename,
  rmdir,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { basename, join } from "node:path";
import { expect, it } from "@effect/vitest";
import { removeBuildTree } from "../src/candidate15-build.ts";
import { withCleanup } from "../src/cleanup-error.mjs";
import {
  type ScratchCleanup,
  ScratchCleanupRefused,
  withScratch,
} from "../src/scratch.ts";
import { canLink, hasPosixTools } from "./support/platform.ts";

it("keeps the owned scratch identity when cleanup refuses after an operation fails", async () => {
  let owned: ScratchCleanup | undefined;
  const operation = new Error("served schema rejected the frame");
  const refusal = new ScratchCleanupRefused("owned group census unavailable");
  const siblingFailure = new Error("sibling close failure");
  let identity: ReturnType<typeof lstatSync> | undefined;
  const check = async () => {
    await expect(
      withScratch("refused-cleanup", async (root, _env, cleanup) => {
        owned = cleanup;
        identity = lstatSync(root);
        await writeFile(join(root, "marker"), "retain this evidence");
        return withCleanup(
          () => {
            throw operation;
          },
          () => {
            throw siblingFailure;
          },
          () => {
            throw refusal;
          },
        );
      }),
    ).rejects.toMatchObject({
      operation,
      cleanup: { errors: [siblingFailure, refusal] },
    });
    if (!owned || !identity) throw new Error("Expected the owned scratch root");
    expect(lstatSync(owned.root)).toMatchObject({
      dev: identity.dev,
      ino: identity.ino,
      birthtimeMs: identity.birthtimeMs,
    });
    expect(await readFile(join(owned.root, "marker"), "utf8")).toBe(
      "retain this evidence",
    );
  };
  await withCleanup(check, () => {
    if (owned && existsSync(owned.root)) owned.removeDirectory();
  });
});

it.runIf(hasPosixTools)(
  "removes an owned build child and temporary, then releases the run root",
  async () => {
    let owned: ScratchCleanup | undefined;
    const check = async () => {
      const root = await withScratch(
        "c15-build-test",
        async (root, _env, cleanup) => {
          owned = cleanup;
          const clone = join(root, "c15");
          const bin = join(root, "bin");
          const temporary = join(bin, ".test.bun-build");
          await mkdir(clone);
          await mkdir(bin);
          await writeFile(join(clone, "content"), "clone");
          await writeFile(temporary, "closed");
          await writeFile(join(bin, "todo"), "binary fixture");

          removeBuildTree(cleanup);

          expect(existsSync(clone)).toBe(false);
          expect(existsSync(temporary)).toBe(false);
          expect(await readFile(join(bin, "todo"), "utf8")).toBe(
            "binary fixture",
          );
          return root;
        },
      );
      expect(existsSync(root)).toBe(false);
    };
    await withCleanup(check, () => {
      if (owned && existsSync(owned.root)) owned.removeDirectory();
    });
  },
);

it("rejects an arbitrary cleanup path and leaves the neighboring scratch tree intact", async () => {
  await withScratch("unrelated-test", async (other) => {
    const marker = join(other, "marker");
    await writeFile(marker, "keep");
    await withScratch("scope-test", async (_root, _env, cleanup) => {
      expect(() => cleanup.removeDirectory(other)).toThrow(
        "expected one scratch child name",
      );
      expect(() => cleanup.removeDirectory(`../${basename(other)}`)).toThrow(
        "expected one scratch child name",
      );
      expect(await readFile(marker, "utf8")).toBe("keep");
    });
  });
});

it.runIf(canLink)(
  "refuses a symlink in place of the build clone and preserves its target",
  async () => {
    await withScratch("c15-build-test", async (root, _env, cleanup) => {
      const other = join(root, "unrelated");
      const clone = join(root, "c15");
      const marker = join(other, "marker");
      await mkdir(other);
      await writeFile(marker, "keep clone sibling");
      await symlink(other, clone);

      expect(() => removeBuildTree(cleanup)).toThrow(
        "expected an owned child directory",
      );
      expect(lstatSync(clone).isSymbolicLink()).toBe(true);
      expect(await readFile(marker, "utf8")).toBe("keep clone sibling");
    });
  },
);

it.runIf(canLink)(
  "refuses a symlink in place of the build bin directory",
  async () => {
    await withScratch("c15-build-test", async (root, _env, cleanup) => {
      const other = join(root, "unrelated");
      const bin = join(root, "bin");
      const marker = join(other, ".test.bun-build");
      await mkdir(other);
      await writeFile(marker, "keep bin sibling");
      await symlink(other, bin);

      expect(() => removeBuildTree(cleanup)).toThrow(
        "expected an owned child directory",
      );
      expect(lstatSync(bin).isSymbolicLink()).toBe(true);
      expect(await readFile(marker, "utf8")).toBe("keep bin sibling");
    });
  },
);

it.runIf(canLink)(
  "leaves a symlink dressed as a Bun temporary and its target intact",
  async () => {
    await withScratch("c15-build-test", async (root, _env, cleanup) => {
      const bin = join(root, "bin");
      await mkdir(bin);
      const marker = join(root, "marker");
      const temporary = join(bin, ".test.bun-build");
      await writeFile(marker, "keep temporary target");
      await symlink(marker, temporary);

      expect(() => removeBuildTree(cleanup)).toThrow(
        "expected a regular Bun temporary",
      );
      expect(lstatSync(temporary).isSymbolicLink()).toBe(true);
      expect(await readFile(marker, "utf8")).toBe("keep temporary target");
    });
  },
);

it.runIf(canLink)(
  "keeps a replacement symlink in place when the allocated root changes",
  async () => {
    await withScratch("neighbor-test", async (other) => {
      const shadow = join(other, "original");
      const marker = join(other, "marker");
      await writeFile(marker, "keep root sibling");
      let owned: ScratchCleanup | undefined;
      const check = async () => {
        await expect(
          withScratch("root-link-test", async (root, _env, cleanup) => {
            owned = cleanup;
            await rename(root, shadow);
            await symlink(other, root);
          }),
        ).rejects.toThrow("run root no longer matches the allocated directory");
        expect(lstatSync(owned?.root ?? "").isSymbolicLink()).toBe(true);
        expect(await readFile(marker, "utf8")).toBe("keep root sibling");
      };
      await withCleanup(check, async () => {
        if (owned && existsSync(shadow)) {
          if (
            lstatSync(owned.root, { throwIfNoEntry: false })?.isSymbolicLink()
          )
            await unlink(owned.root);
          await rename(shadow, owned.root);
          owned.removeDirectory();
        }
      });
    });
  },
);

it("preserves a different directory at the allocated root path", async () => {
  await withScratch("neighbor-test", async (other) => {
    const shadow = join(other, "original");
    let owned: ScratchCleanup | undefined;
    const operation = new Error("operation failed after the directory changed");
    const check = async () => {
      await expect(
        withScratch("root-replacement-test", async (root, _env, cleanup) => {
          owned = cleanup;
          await rename(root, shadow);
          await mkdir(root);
          await writeFile(join(root, "marker"), "keep replacement");
          throw operation;
        }),
      ).rejects.toMatchObject({
        operation,
        cleanup: expect.objectContaining({
          message: expect.stringContaining(
            "run root no longer matches the allocated directory",
          ),
        }),
      });
      expect(await readFile(join(owned?.root ?? "", "marker"), "utf8")).toBe(
        "keep replacement",
      );
    };
    await withCleanup(check, async () => {
      if (owned && existsSync(shadow)) {
        const marker = join(owned.root, "marker");
        if (existsSync(marker)) await unlink(marker);
        if (existsSync(owned.root)) await rmdir(owned.root);
        await rename(shadow, owned.root);
        owned.removeDirectory();
      }
    });
  });
});

it("refuses a label that cannot identify the run's purpose", async () => {
  await expect(withScratch("UPPER", async () => "allocated")).rejects.toThrow(
    'Invalid scratch label: "UPPER"',
  );
});
