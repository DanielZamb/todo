import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { canLinkFiles } from "../../../scripts/test-files.ts";
import {
  engineSidecarName,
  engineSidecarPath,
  resolveExecutableDir,
} from "../src/sqlite/engine.ts";
import { requireEngineIdentity } from "../src/sqlite/engine-identity.ts";

const sourceId = "fixture source ID";

describe("SQLite Engine identity", () => {
  it("accepts the inclusive 3.51.3 floor", () => {
    const found = { version: "3.51.3", sourceId };
    expect(requireEngineIdentity(found, found)).toEqual({
      version: "3.51.3",
      sourceId: "fixture source ID",
    });
  });

  it("refuses a matching Engine one patch below the floor", () => {
    const found = { version: "3.51.2", sourceId };
    expect(() => requireEngineIdentity(found, found)).toThrow(
      "Found SQLite Engine 3.51.2 (fixture source ID). Minimum is 3.51.3.",
    );
  });

  it("compares version components numerically", () => {
    const found = { version: "3.9.99", sourceId };
    expect(() => requireEngineIdentity(found, found)).toThrow(
      "Found SQLite Engine 3.9.99 (fixture source ID). Minimum is 3.51.3.",
    );
  });

  it("refuses a noncanonical version even when it matches the pin", () => {
    const found = { version: "3.54.01", sourceId };
    expect(() => requireEngineIdentity(found, found)).toThrow(
      'Invalid SQLite Engine version "3.54.01"',
    );
  });

  it("refuses a different source ID at the pinned version", () => {
    const expected = { version: "3.54.1", sourceId };
    expect(() =>
      requireEngineIdentity(
        { version: "3.54.1", sourceId: "other source ID" },
        expected,
      ),
    ).toThrow(
      "Found SQLite Engine 3.54.1 (other source ID). Expected packaged SQLite Engine 3.54.1 (fixture source ID).",
    );
  });

  it("refuses a different version above the floor at the pinned source ID", () => {
    const expected = { version: "3.54.1", sourceId };
    expect(() =>
      requireEngineIdentity({ version: "3.54.0", sourceId }, expected),
    ).toThrow(
      "Found SQLite Engine 3.54.0 (fixture source ID). Expected packaged SQLite Engine 3.54.1 (fixture source ID).",
    );
  });
});

describe("packaged SQLite Engine sidecar resolution", () => {
  it.skipIf(!canLinkFiles)(
    "resolves symlinked server executables to the canonical bundle folder",
    () => {
      const scratch = createScratchDirectory("store-engine-link-");
      try {
        const realBin = join(scratch.path, "bundle", "bin");
        const aliasDir = join(scratch.path, "alias");
        mkdirSync(realBin, { recursive: true, mode: 0o755 });
        mkdirSync(aliasDir, { recursive: true, mode: 0o755 });

        const realServer = join(realBin, "todo-server");
        const realDylib = join(realBin, engineSidecarName);
        writeFileSync(realServer, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
        writeFileSync(realDylib, "stub-dylib", { mode: 0o644 });

        const link = join(aliasDir, "todo-server");
        symlinkSync(realServer, link);

        const canonicalDir = realpathSync(realBin);
        expect(resolveExecutableDir(link)).toBe(canonicalDir);
        expect(engineSidecarPath(link)).toBe(
          join(canonicalDir, engineSidecarName),
        );
      } finally {
        scratch.remove();
      }
    },
  );

  it("falls back safely to dirname when executable path cannot be resolved", () => {
    const missing = "/nonexistent-release-dir/bin/todo-server";
    expect(resolveExecutableDir(missing)).toBe(dirname(missing));
    expect(engineSidecarPath(missing)).toBe(
      join(dirname(missing), engineSidecarName),
    );
  });
});
