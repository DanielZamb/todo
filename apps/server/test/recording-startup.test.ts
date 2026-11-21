import { spawnSync } from "node:child_process";
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { CONTRACT_ID } from "@todo/contract";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const packageDir = process.env.TODO_RECORDER_TEST_PACKAGE ?? "";
const processTimeoutMs = 9000;
const engine = {
  version: "3.54.1",
  sourceId:
    "2026-10-16 14:45:20 555e07ef33f69a0957d24d8e555b702464a131d6f1607f4c3c1e4551e8e6ca76",
};

function run(home: string, name: string, ...args: string[]) {
  const result = spawnSync(resolve(packageDir, name), args, {
    cwd: home,
    env: { ...process.env, HOME: home },
    encoding: "utf8",
    timeout: processTimeoutMs,
  });
  expect(result.error).toBeUndefined();
  expect(result.signal).toBeNull();
  expect(result.status).toBe(0);
  return result;
}

// Run the test process under the proven isolation profile. The child binaries inherit it.
const packaged = describe.skipIf(!packageDir);
const timeout = 5 * processTimeoutMs + 5000;
packaged("packaged recording startup", { timeout }, () => {
  it("reopens real startup and WAL observations and excludes them from a staged Task Snapshot", () => {
    const home = createScratchDirectory("todo-m28-package-");
    try {
      const first = run(home.path, "todo-server");
      expect(first.stderr).toBe("");
      const startup = JSON.parse(first.stdout);
      expect(startup).toEqual({
        name: "todo-server",
        state: "skeleton",
        build: expect.stringMatching(/^[a-f0-9]{8,64}$/u),
        engine,
      });
      const folder = join(home.path, ".todo");
      const recording = join(folder, "diagnostic-recordings");
      expect(readdirSync(folder)).toEqual(["diagnostic-recordings"]);
      expect(lstatSync(recording).mode & 0o777).toBe(0o700);
      expect(lstatSync(join(recording, "recordings.db")).mode & 0o777).toBe(
        0o600,
      );

      const receipt = run(home.path, "recording-runtime", "wal");
      expect(receipt.stderr).toBe("");
      expect(JSON.parse(receipt.stdout)).toEqual({
        kind: "stored",
        duplicate: false,
        events: 1,
      });
      const reopened = run(home.path, "recording-runtime", "read");
      expect(reopened.stderr).toBe("");
      expect(JSON.parse(reopened.stdout)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: "page",
            next: null,
            run: expect.objectContaining({
              engine,
              app: "server",
              build_id: startup.build,
              contract_id: CONTRACT_ID,
            }),
            events: [
              expect.objectContaining({
                name: "span.finished",
                stage: "engine_load",
                outcome: "completed",
                sequence: 1,
                start_ms: expect.any(Number),
                duration_ms: expect.any(Number),
                metadata: engine,
                engine,
              }),
            ],
          }),
          expect.objectContaining({
            kind: "page",
            next: null,
            run: expect.objectContaining({ engine, contract_id: CONTRACT_ID }),
            events: [
              expect.objectContaining({
                name: "span.finished",
                stage: "wal.commit",
                start_ms: 7,
                duration_ms: 2,
                outcome: "completed",
                metadata: { busy_count: null },
              }),
            ],
          }),
        ]),
      );
      expect(JSON.parse(reopened.stdout)).toHaveLength(2);

      const snapshot = run(home.path, "recording-runtime", "snapshot");
      const { cut, sourceTables, tables } = JSON.parse(snapshot.stdout);
      expect(cut).toEqual({
        marker: { generation: 1, seq: 0 },
        value: "original Task read result",
      });
      expect(tables).toEqual(sourceTables);
      expect(tables).toContainEqual({ name: "op_log" });
      for (const name of ["runs", "events", "batches", "counters"])
        expect(tables).not.toContainEqual({ name });
      expect(
        JSON.parse(run(home.path, "recording-runtime", "read").stdout),
      ).toEqual(JSON.parse(reopened.stdout));
    } finally {
      home.remove();
    }
  });

  it("keeps startup successful when foreign bytes occupy the recorder file", () => {
    const home = createScratchDirectory("todo-m28-package-");
    try {
      const path = join(home.path, ".todo", "diagnostic-recordings");
      mkdirSync(path, { recursive: true, mode: 0o700 });
      const db = join(path, "recordings.db");
      writeFileSync(db, "foreign database", { mode: 0o600 });
      const started = run(home.path, "todo-server");
      expect(JSON.parse(started.stdout)).toEqual({
        name: "todo-server",
        state: "skeleton",
        build: expect.any(String),
        engine,
      });
      expect(started.stderr).toBe("todo-server: recording unavailable\n");
      expect(readFileSync(db, "utf8")).toBe("foreign database");
      expect(readdirSync(path)).toEqual(["recordings.db"]);
    } finally {
      home.remove();
    }
  });
});
