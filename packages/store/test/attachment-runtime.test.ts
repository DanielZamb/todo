import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const binary = process.env.TODO_ATTACHMENT_TEST_BINARY;
const profile = process.env.TODO_ATTACHMENT_TEST_ISOLATION;

describe.skipIf(!binary || !profile)("packaged Attachment Store", () => {
  function run(mode: string): unknown {
    if (!profile || !binary) throw new Error("Expected a protected package");
    const scratch = createScratchDirectory("todo-m61-store-");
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

  it("keeps committed images after failed wakes and withholds replies after revocation or Generation change", () => {
    expect(run("publication")).toMatchObject({
      engine: { version: "3.54.1" },
      reopened: {
        marker: { generation: 2, seq: 10 },
        firstVersion: 4,
        secondVersion: 1,
        links: [],
        images: ["Renamed before wake", null],
        history: [
          ["committed", "TaskCreated"],
          ["committed", "AttachmentAdded"],
          ["committed", "TaskEdited"],
          ["committed", "AttachmentAdded"],
        ],
      },
    });
  });

  it("releases the authorized read cut before the selected image is read", () => {
    expect(run("read-order")).toEqual({
      cuts: [{ generation: 1, seq: 5 }],
      selection: { generation: 1, seq: 5 },
      bytes: 68,
    });
  });

  it("reads one instant for an uploaded image's added_at, updated_at and History event", () => {
    expect(run("upload-instant")).toEqual({
      reads: 1,
      added_at: "2026-11-21T12:00:00.000Z",
      updated_at: "2026-11-21T12:00:00.000Z",
      occurred_at: "2026-11-21T12:00:00.000Z",
    });
  });

  it("rolls back a managed file and an entire failed group, then withholds a batch position after Generation change", () => {
    expect(run("rollback")).toMatchObject({
      engine: { version: "3.54.1" },
      reopened: {
        marker: { generation: 2, seq: 6 },
        firstVersion: 3,
        secondVersion: 1,
        links: ["mailto:docs@example.invalid", "https://example.invalid"],
        images: [],
        history: [
          ["committed", "TaskCreated"],
          ["committed", "AttachmentAdded"],
          ["committed", "AttachmentAdded"],
        ],
      },
    });
  });
});
