import { spawnSync } from "node:child_process";
import { expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const fixture = process.env.TODO_REMINDERS_JOB_FIXTURE;

// The fixture drives the server's reminder job on a clock it moves by hand, so
// nothing here sleeps. It runs under the section 5 profile with this test.
it.skipIf(!fixture)(
  "wakes at the next scheduled or due Instant and never later than a second, tells the streams only when a pass wrote, records a failed pass and catches up after a restart",
  { timeout: 40_000 },
  () => {
    if (!fixture) throw new Error("Set TODO_REMINDERS_JOB_FIXTURE");
    const scratch = createScratchDirectory("m67-job-");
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
      // A failed pass records the kind of the fault, never its message.
      const job = (outcome: string, error?: string) => ({
        stage: "job",
        outcome,
        metadata:
          error === undefined
            ? { operation: "reminders" }
            : { operation: "reminders", error },
      });
      // A store with nothing scheduled waits the cap, records nothing and
      // does not wake the streams.
      expect(result.beforeInit).toEqual({ delay: 1000, outcomes: 0, wakes: 0 });
      // The next Instant is 2.5 s away, so the first wait is the 1 s cap.
      expect(result.firstDelay).toBe(1000);
      // The waits are 1 s, 1 s and then the 0.5 s left. The pass at 2.5 s
      // reminds the Task and tells the streams once; the empty passes before it
      // record no Span and tell no one. A Task added at 2.6 s, while the job
      // sleeps until 3.5 s, to be due at 2.9 s, is reminded at 3.5 s, within
      // the second the cap allows, in the same pass that wakes the snoozed Task
      // scheduled for 3.5 s.
      expect(result.timeline).toEqual([
        {
          at: 0,
          sleeps: 1,
          wait: 1000,
          outcomes: 0,
          wakes: 0,
          reminded: 0,
          napper: "snoozed",
        },
        {
          at: 1000,
          sleeps: 2,
          wait: 1000,
          outcomes: 0,
          wakes: 0,
          reminded: 0,
          napper: "snoozed",
        },
        {
          at: 2000,
          sleeps: 3,
          wait: 500,
          outcomes: 0,
          wakes: 0,
          reminded: 0,
          napper: "snoozed",
        },
        {
          at: 2500,
          sleeps: 4,
          wait: 1000,
          outcomes: 1,
          wakes: 1,
          reminded: 1,
          napper: "snoozed",
        },
        {
          at: 3499,
          sleeps: 4,
          wait: 1000,
          outcomes: 1,
          wakes: 1,
          reminded: 1,
          napper: "snoozed",
        },
        {
          at: 3500,
          sleeps: 5,
          wait: 1000,
          outcomes: 2,
          wakes: 2,
          reminded: 2,
          napper: "open",
        },
      ]);
      // A failing pass is recorded as failed, writes nothing, does not wake the
      // streams and is retried a second later.
      expect(result.failed).toEqual({
        delay: 1000,
        reminded: 2,
        wakes: 2,
        outcomes: [job("failed", "storage")],
      });
      // A fault that stays fails every pass, a second apart, and is recorded
      // once a minute: at the first pass, at exactly sixty seconds and at a
      // hundred and twenty, each time as a storage fault. No failed pass wakes
      // the streams.
      expect(result.persistent).toEqual({
        passes: 121,
        delays: [1000],
        recordedAt: [0, 60, 120],
        woke: 0,
        spans: [
          job("failed", "storage"),
          job("failed", "storage"),
          job("failed", "storage"),
        ],
      });
      // A restart reminds what came due while it was down.
      expect(result.restarted).toEqual({
        delay: 1000,
        reminded: 3,
        wakes: 3,
        outcomes: [job("completed")],
      });
      expect(result.outcomes).toEqual([
        job("completed"),
        job("completed"),
        job("failed", "storage"),
        job("completed"),
      ]);
    } finally {
      scratch.remove();
    }
  },
);
