import { spawnSync } from "node:child_process";
import { expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const fixture = process.env.TODO_DAILY_SNAPSHOT_FIXTURE;

// The fixture drives the server's daily job on a clock it moves by hand, so
// nothing here sleeps. It runs under the section 5 profile with this test.
it.skipIf(!fixture)(
  "takes the daily Snapshot after the first init, never twice in a UTC date, prunes after a new one and retries a failure",
  { timeout: 40_000 },
  () => {
    if (!fixture) throw new Error("Set TODO_DAILY_SNAPSHOT_FIXTURE");
    const scratch = createScratchDirectory("m64-daily-");
    try {
      const observed = spawnSync(fixture, [scratch.path], {
        cwd: scratch.path,
        env: {
          HOME: scratch.path,
          USERPROFILE: scratch.path,
          TMPDIR: scratch.path,
          PATH: process.env.PATH,
        },
        timeout: 30_000,
        encoding: "utf8",
      });
      expect(observed.error).toBeUndefined();
      expect(observed.status, observed.stderr).toBe(0);
      const result = JSON.parse(
        observed.stdout.trim().split("\n").at(-1) ?? "{}",
      );
      // A fresh server holds no Snapshot before init, and waits for midnight.
      expect(result.beforeInit).toEqual({ delay: 43_200_000, exists: false });
      // Exactly one daily after the first init, holding the Profile it made.
      expect(result.firstInit).toBe("initialized");
      expect(result.afterFirstInit).toEqual([
        {
          created_at: "2026-11-21T12:00:00.000Z",
          reason: "daily",
          task_counts: [{ profile: "work", name: "work", count: 0 }],
        },
      ]);
      expect(result.afterSecondInit).toBe(1);
      // A restart on the same UTC date takes nothing more.
      expect(result.restartDelay).toBe(43_200_000);
      expect(result.afterRestart).toBe(1);
      // One millisecond before midnight nothing happens; just after it, one daily.
      expect(result.beforeMidnight).toBe(13);
      expect(result.afterMidnight.newest).toEqual([
        { created_at: "2026-11-22T00:00:00.001Z", reason: "daily" },
        { created_at: "2026-11-21T12:00:00.000Z", reason: "daily" },
      ]);
      // Candidate 15's rule, run on these dates, removes the five oldest but one.
      expect(result.afterMidnight.keptDays).toEqual([
        "2026-11-22",
        "2026-11-21",
        "2026-11-20",
        "2026-11-19",
        "2026-11-18",
        "2026-11-17",
        "2026-11-16",
        "2026-11-11",
      ]);
      // A failure records `failed`, leaves no file, and retries a minute later.
      // An existing Snapshot folder whose mode/owner fails privatePath carries
      // an EACCES storage cause, so its kind is storage, not internal.
      // A failed pass records only the kind of the fault, never its message.
      const job = (outcome: string, error?: string) => ({
        stage: "job",
        outcome,
        metadata:
          error === undefined
            ? { operation: "snapshots" }
            : { operation: "snapshots", error },
      });
      expect(result.failed).toEqual({
        unchanged: true,
        outcomes: [job("completed"), job("failed", "storage")],
      });
      // The fault stays: each retry is exactly a minute after the one before
      // and is recorded again, the same kind each time.
      expect(result.persistent).toEqual({
        passes: 3,
        unchanged: true,
        outcomes: [
          job("failed", "storage"),
          job("failed", "storage"),
          job("failed", "storage"),
        ],
      });
      expect(result.retried.outcomes).toEqual([job("completed")]);
      expect(result.retried.newest).toMatchObject({
        created_at: "2026-11-23T00:04:00.001Z",
        reason: "daily",
      });
    } finally {
      scratch.remove();
    }
  },
);
