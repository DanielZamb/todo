import { spawnSync } from "node:child_process";
import { expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const fixture = process.env.TODO_CREDENTIAL_JOB_FIXTURE;

// The fixture drives the server's cleanup job on a clock it moves by hand, so
// nothing here sleeps. It runs under the section 5 profile with this test.
it.skipIf(!fixture)(
  "sleeps until the next expiry without polling, wakes when a sooner credential is issued, records failed passes and prunes after a restart",
  { timeout: 40_000 },
  () => {
    if (!fixture) throw new Error("Set TODO_CREDENTIAL_JOB_FIXTURE");
    const scratch = createScratchDirectory("m66-job-");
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
            ? { operation: "credentials" }
            : { operation: "credentials", error },
      });
      const day = 86_400_000;
      // A store with no credentials parks (`null`) and records nothing.
      expect(result.beforeInit).toEqual({ delay: null, outcomes: 0 });
      // The next expiry is 2.5 s away, so the first sleep is the full 2.5 s.
      expect(result.firstDelay).toBe(2_500);
      // Zero intermediate 1 s polls before 2.5 s. At 2.5 s `first` is pruned
      // and the job sleeps until the 7 d Session. Issuing a 90 d Token at 2.6 s
      // does not wake; issuing `mid` expiring at 2.9 s wakes immediately and
      // prunes `mid` at exact 2.9 s.
      expect(result.timeline).toEqual([
        {
          at: 0,
          sleeps: 1,
          active: 1,
          wait: 2_500,
          outcomes: 0,
          first: "allowed",
        },
        {
          at: 2_499,
          sleeps: 1,
          active: 1,
          wait: 2_500,
          outcomes: 0,
          first: "allowed",
        },
        {
          at: 2_500,
          sleeps: 2,
          active: 1,
          wait: 7 * day - 2_500,
          outcomes: 1,
          first: "invalid_credential",
        },
        {
          at: 2_899,
          sleeps: 3,
          active: 1,
          wait: 300,
          outcomes: 1,
          mid: "allowed",
          sleepsAfterFar: 2,
        },
        {
          at: 2_900,
          sleeps: 4,
          active: 1,
          wait: 7 * day - 2_900,
          outcomes: 2,
          mid: "invalid_credential",
          far: "allowed",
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
      // A restart prunes what expired while it was down, a Session and 90 d
      // Token too, in one pass with one row, then parks (`null`).
      expect(result.restarted).toEqual({
        delay: null,
        late: "invalid_credential",
        session: "invalid_credential",
        far: "invalid_credential",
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
