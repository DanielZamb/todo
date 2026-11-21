import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";

const packageDir = process.env.TODO_ENGINE_TEST_PACKAGE ?? "";
const sidecarName = "libtodo-sqlite3.dylib";

// Run on the packaged binary under the proven startup sandbox.
describe.skipIf(!packageDir)("packaged server Engine", () => {
  let scratch: string;
  let server: string;
  let sidecar: string;
  let cwd: string;

  beforeEach(() => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), "todo-engine-startup-")));
    const relocated = join(scratch, "relocated package");
    cwd = join(scratch, "foreign cwd");
    for (const directory of [relocated, cwd]) mkdirSync(directory);
    server = join(relocated, "todo-server");
    sidecar = join(relocated, sidecarName);
    copyFileSync(resolve(packageDir, "todo-server"), server);
  });

  afterEach(() => {
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  });

  function startup() {
    const result = spawnSync(server, { cwd, encoding: "utf8", timeout: 5000 });
    expect(result.error).toBeUndefined();
    expect(result.signal).toBeNull();
    return result;
  }

  it("opens with the pinned Engine beside the relocated server", () => {
    copyFileSync(resolve(packageDir, sidecarName), sidecar);
    const result = startup();
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      name: "todo-server",
      state: "skeleton",
      engine: {
        version: "3.54.1",
        sourceId:
          "2026-10-16 14:45:20 555e07ef33f69a0957d24d8e555b702464a131d6f1607f4c3c1e4551e8e6ca76",
      },
    });
  });

  it("refuses a missing sibling even with a valid library in the cwd", () => {
    copyFileSync(resolve(packageDir, sidecarName), join(cwd, sidecarName));
    const result = startup();
    expect(result.status).toBe(78);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe(
      `todo-server: SQLite Engine sidecar must be a file beside the server: ${sidecar}\n`,
    );
  });

  it("refuses a malformed sidecar", () => {
    writeFileSync(sidecar, "invalid dylib");
    const result = startup();
    expect(result.status).toBe(78);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("libtodo-sqlite3.dylib");
  });

  it("refuses SQLite 3.51.2 and reports the actual loaded identity", () => {
    const oldLibrary = process.env.TODO_ENGINE_TEST_STALE_DYLIB;
    if (!oldLibrary) throw new Error("Set TODO_ENGINE_TEST_STALE_DYLIB");
    copyFileSync(resolve(oldLibrary), sidecar);
    const result = startup();
    expect(result.status).toBe(78);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe(
      "todo-server: Found SQLite Engine 3.51.2 (2026-01-09 17:27:48 b270f8339eb13b504d0b2ba154ebca966b7dde08e40c3ed7d559749818cb2075). Minimum is 3.51.3.\n",
    );
  });

  it("refuses the pinned version with a different source ID", () => {
    const otherLibrary = process.env.TODO_ENGINE_TEST_OTHER_DYLIB;
    if (!otherLibrary) throw new Error("Set TODO_ENGINE_TEST_OTHER_DYLIB");
    copyFileSync(resolve(otherLibrary), sidecar);
    const result = startup();
    expect(result.status).toBe(78);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe(
      "todo-server: Found SQLite Engine 3.54.1 (2026-10-16 14:45:20 555e07ef33f69a0957d24d8e555b702464a131d6f1607f4c3c1e4551e8e6ca70). Expected packaged SQLite Engine 3.54.1 (2026-10-16 14:45:20 555e07ef33f69a0957d24d8e555b702464a131d6f1607f4c3c1e4551e8e6ca76).\n",
    );
  });
});
