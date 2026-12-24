import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const instrumented = process.env.TODO_PROFILE_FENCE_FIXTURE;
const normal = process.env.TODO_HTTP_TEST_SERVER;
const marker = "m65-test-only-profile-delete-admission-latch";

it.skipIf(!instrumented || !normal)(
  "refuses a Task write held at its admission once the Profile is deleted, and keeps a write that commits first in the before-delete Snapshot",
  { timeout: 30_000 },
  () => {
    if (!instrumented || !normal)
      throw new Error("Expected fixture and normal product binaries");
    const home = createScratchDirectory("m65-fence-");
    try {
      // The latches exist in the test fixture only.
      const artifact = readFileSync(normal);
      for (const absent of [
        marker,
        "TODO_PROFILE_FENCE_FIXTURE",
        "profile-delete-fence-runtime",
        "heldTitle",
        "holdDeletion",
      ])
        expect(artifact.includes(absent), absent).toBe(false);
      const observed = spawnSync(instrumented, [home.path], {
        cwd: home.path,
        env: {
          HOME: home.path,
          USERPROFILE: home.path,
          TMPDIR: home.path,
          PATH: process.env.PATH,
        },
        timeout: 25_000,
        encoding: "utf8",
      });
      expect(observed.error).toBeUndefined();
      expect(observed.signal).toBeNull();
      expect(observed.status, observed.stderr).toBe(0);
      const lines = observed.stdout.trim().split("\n");
      expect(JSON.parse(lines[0] ?? "{}")).toMatchObject({
        latchMarker: marker,
      });
      const facts = JSON.parse(lines.at(-1) ?? "{}");

      // Case A: the held write loses. The deletion ran first under the Writer, so the
      // write finds the Profile deleted: 404, and nothing was written for it.
      const profileDeleted = {
        operation_position: {
          generation: "initial",
          seq: expect.any(Number),
        },
        generated_at: expect.any(String),
        profile: expect.objectContaining({ id: "work", name: "work" }),
        dry_run: false,
        tasks_affected: 2,
        sessions_revoked: 0,
        access_tokens_revoked: 0,
      };
      expect(facts.caseA.deleted).toEqual(profileDeleted);
      expect(facts.caseA.refusedBody).toEqual({
        exit_code: 3,
        exit_meaning: "not found or auth missing",
        generated_at: expect.any(String),
        code: "not_found",
        message: "Profile not found; choose a Profile from GET /profiles",
      });
      expect(facts.caseA.seqAfterRelease).toBe(facts.caseA.seqAfterDeletion);
      expect(facts.caseA.rowsAfterRelease).toEqual([{ n: 0 }]);
      // The Snapshot is the state before the deletion, so Restore does not bring the write back.
      expect(facts.caseAFirst.reason).toBe("before Profile delete work");
      expect(facts.caseAFirst.counts).toEqual([
        { profile: "foreign", name: "foreign", count: 0 },
        { profile: "work", name: "work", count: 2 },
      ]);
      expect(facts.caseAFirst.titlesAfterRestore).toEqual([
        "kept one",
        "kept two",
      ]);

      // Case B: the write commits before the deletion takes the Writer, so the Snapshot has it
      // (its seq is the cut that includes the write) and Restore brings the Task back.
      expect(facts.caseB.raced.title).toBe("raced write");
      // The Restore of Case A made a new public generation; the deletion is positioned in it.
      expect(facts.caseB.report).toEqual({
        ...profileDeleted,
        operation_position: {
          generation: expect.not.stringMatching(/^initial$/u),
          seq: expect.any(Number),
        },
        tasks_affected: 3,
      });
      expect(facts.caseB.snapshot).toEqual({
        reason: "before Profile delete work",
        seq: facts.caseB.seqBeforeRelease,
        counts: [
          { profile: "foreign", name: "foreign", count: 0 },
          { profile: "work", name: "work", count: 3 },
        ],
      });
      expect(facts.caseBRestore.titles).toEqual([
        "kept one",
        "kept two",
        "raced write",
      ]);
      expect(facts.caseBRestore.racedBack).toEqual([
        { id: facts.caseB.raced.id, title: "raced write" },
      ]);
      process.stdout.write(`${observed.stdout}`);
    } finally {
      home.remove();
    }
  },
);
