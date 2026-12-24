import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const binary = process.env.TODO_BULK_TEST_BINARY;
const profile = process.env.TODO_APPEND_TEST_ISOLATION;

describe.skipIf(!binary || !profile)("packaged bulk Store", () => {
  function run(mode: string): unknown {
    if (!binary || !profile) throw new Error("Expected a protected package");
    const scratch = createScratchDirectory("todo-m62-store-");
    try {
      const result = spawnSync(
        "/usr/bin/sandbox-exec",
        ["-f", profile, binary, mode, join(scratch.path, "todo.db")],
        {
          cwd: scratch.path,
          env: {
            ...process.env,
            HOME: scratch.path,
            USERPROFILE: scratch.path,
            TMPDIR: scratch.path,
          },
          encoding: "utf8",
          timeout: 50_000,
        },
      );
      expect(result.error).toBeUndefined();
      expect(result.signal).toBeNull();
      expect(result.status, result.stderr).toBe(0);
      return JSON.parse(result.stdout);
    } finally {
      scratch.remove();
    }
  }

  it("copies the pre-change cut, a prior refusal and a zero-count Profile, then wakes on the committed edit", () => {
    expect(run("snapshot")).toEqual({
      engine: "3.54.1",
      modes: [384, 384],
      size: 2,
      manifest: {
        seq: 4,
        schema: 10,
        reason: "before import fixture.json",
        counts: [
          { profile: "empty", name: "empty", count: 0 },
          { profile: "work", name: "work", count: 1 },
        ],
      },
      copy: {
        task: { title: "Before", version: 1 },
        facts: [
          { seq: 1, outcome: "committed", reason: null },
          { seq: 2, outcome: "committed", reason: null },
          { seq: 3, outcome: "committed", reason: null },
          { seq: 4, outcome: "rejected", reason: "conflict" },
        ],
      },
      before: 4,
      after: 5,
      wakes: [5],
      position: { generation: "initial", seq: 5 },
    });
  });

  it("rolls back an edit and the first Attachment when the second Attachment fails", () => {
    expect(run("rollback")).toEqual({
      wakes: [],
      cut: 3,
      title: "Before",
      version: 1,
      attachments: [],
    });
  });

  it("removes its staged copy when the manifest cannot be published", () => {
    expect(run("snapshot-failure")).toEqual({ cut: 3, contentFiles: [] });
  });

  it("audits a tombstone once across both operations and every mode", () => {
    expect(run("tombstone")).toEqual({
      from: 4,
      to: 5,
      outcomes: Array(6).fill("profile_deleted"),
    });
  });
});
