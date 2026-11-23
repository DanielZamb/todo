import { spawnSync } from "node:child_process";
import { expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const fixture = process.env.TODO_CREDENTIAL_JOB_FIXTURE;

// The fixture drives the server's cleanup job on a clock it moves by hand, so
// nothing here sleeps. It runs under the section 5 profile with this test.
it.skipIf(!fixture)(
  "wakes at the next expiry and never later than a second, prunes within a second of an expiry, records a failed pass and prunes after a restart",
  { timeout: 40_000 },
  () => {
    if (!fixture) throw new Error("Set TODO_CREDENTIAL_JOB_FIXTURE");
    const scratch = createScratchDirectory("m66-job-");
    try {
      const observed = spawnSync(fixture, [scratch.path], {
        cwd: scratch.path,
        env: {
          HOME: scratch.path,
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
            ? { operation: "credentials" }
            : { operation: "credentials", error },
      });
      // A store with no credentials waits the cap and records nothing.
      expect(result.beforeInit).toEqual({ delay: 1000, outcomes: 0 });
      // The next expiry is 2.5 s away, so the first wait is the 1 s cap.
      expect(result.firstDelay).toBe(1000);
      // The waits are 1 s, 1 s and then the 0.5 s left; the pass at the expiry
      // prunes and records one completed Span, and the empty passes record none.
      // A credential issued at 2.6 s, while the job sleeps until 3.5 s, to
      // expire at 2.9 s, is still there at 3.499 s and gone at 3.5 s, within
      // the second the cap allows.
      expect(result.timeline).toEqual([
        { at: 0, sleeps: 1, wait: 1000, outcomes: 0, first: "allowed" },
        { at: 1000, sleeps: 2, wait: 1000, outcomes: 0, first: "allowed" },
        { at: 2000, sleeps: 3, wait: 500, outcomes: 0, first: "allowed" },
        {
          at: 2500,
          sleeps: 4,
          wait: 1000,
          outcomes: 1,
          first: "invalid_credential",
        },
        { at: 3499, sleeps: 4, wait: 1000, outcomes: 1, mid: "expired" },
        {
          at: 3500,
          sleeps: 5,
          wait: 1000,
          outcomes: 2,
          mid: "invalid_credential",
        },
      ]);
      // A failing pass is recorded as failed, deletes nothing, writes no row
      // and is retried a second later.
      expect(result.failed).toEqual({
        delay: 1000,
        late: "expired",
        rows: [{ count: 2 }],
        outcomes: [job("failed", "storage")],
      });
      // A fault that stays fails every pass, a second apart, and is recorded
      // once a minute: at the first pass, at exactly sixty seconds and at a
      // hundred and twenty, each time as a storage fault.
      expect(result.persistent).toEqual({
        passes: 121,
        delays: [1000],
        recordedAt: [0, 60, 120],
        spans: [
          job("failed", "storage"),
          job("failed", "storage"),
          job("failed", "storage"),
        ],
      });
      // A restart prunes what expired while it was down, a Session too, in one
      // pass with one row.
      expect(result.restarted).toEqual({
        delay: 1000,
        late: "invalid_credential",
        session: "invalid_credential",
        rows: [{ count: 3 }],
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
