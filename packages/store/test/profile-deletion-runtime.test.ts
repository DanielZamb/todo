import { spawnSync } from "node:child_process";
import { describe, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const binary = process.env.TODO_PROFILE_DELETION_BINARY;
const isolation = process.env.TODO_SNAPSHOT_TEST_ISOLATION;

type Row = {
  seq: number;
  actor: string;
  profile: string | null;
  outcome: string;
  reason: string | null;
  from_version: number | null;
  to_version: number | null;
  event: string;
};
const events = (rows: readonly Row[]) =>
  rows.map(({ event }) => JSON.parse(event));

// The fixture is compiled beside the Engine sidecar and run under the section 5 profile.
function run(directory: string) {
  if (!binary || !isolation)
    throw new Error("Set the Profile deletion fixture and profile");
  const result = spawnSync(
    "/usr/bin/sandbox-exec",
    ["-f", isolation, binary, directory],
    { cwd: directory, encoding: "utf8", timeout: 60_000 },
  );
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr).toBe(0);
  return JSON.parse(result.stdout.trim().split("\n").at(-1) ?? "{}");
}

describe.skipIf(!binary || !isolation)(
  "packaged Profile deletion Store",
  () => {
    it("deletes in one transaction, in id order, through the Task Delete path, or not at all", () => {
      const scratch = createScratchDirectory("m65-store-");
      try {
        const result = run(scratch.path);

        // An Access Token is refused before any Snapshot or Task Delete.
        expect(result.token).toEqual({
          kind: "auth_refused",
          detail: "owner_required",
          files: 0,
          rows: [{ kind: "AuthAttemptRejected", outcome: "rejected" }],
        });

        // The dependent has the smaller id: it goes first and its Dependency goes with it.
        const work = result.work;
        expect(work.kind).toBe("deleted");
        expect(work.report).toEqual({
          generated_at: expect.any(String),
          profile: expect.objectContaining({ id: "work", name: "work" }),
          dry_run: false,
          tasks_affected: 3,
          sessions_revoked: 0,
          access_tokens_revoked: 1,
          operation_position: { generation: "initial", seq: work.cut + 4 },
        });
        expect(work.files).toBe(2);
        const workEvents = events(work.rows);
        expect(workEvents.map(({ kind }) => kind)).toEqual([
          "TaskDeleted",
          "TaskDeleted",
          "TaskDeleted",
          "ProfileDeleted",
        ]);
        expect(workEvents.slice(0, 3).map(({ before }) => before.id)).toEqual([
          "t-a",
          "t-b",
          "t-c",
        ]);
        expect(workEvents[0].entity_version).toBe(2);
        expect(workEvents[0].dependencies).toEqual({
          added: [],
          removed: [
            { profile_id: "work", dependent_id: "t-a", blocker_id: "t-b" },
          ],
          versions: [],
        });
        expect(workEvents[1].entity_version).toBe(1);
        expect(workEvents[3].access_token_ids).toHaveLength(1);
        expect(
          new Set(workEvents.map(({ occurred_at }) => occurred_at)).size,
        ).toBe(1);

        // The blocker has the smaller id: deleting it moves its dependent to Version 2 first.
        const zeta = result.zeta;
        const zetaEvents = events(zeta.rows);
        expect(zetaEvents.map(({ kind }) => kind)).toEqual([
          "TaskDeleted",
          "TaskDeleted",
          "ProfileDeleted",
        ]);
        expect(zetaEvents.slice(0, 2).map(({ before }) => before.id)).toEqual([
          "a-blocker",
          "b-dependent",
        ]);
        expect(zetaEvents[0].dependencies).toEqual({
          added: [],
          removed: [
            {
              profile_id: "zeta",
              dependent_id: "b-dependent",
              blocker_id: "a-blocker",
            },
          ],
          versions: [
            {
              id: "b-dependent",
              from_version: 1,
              to_version: 2,
              updated_at: zetaEvents[0].occurred_at,
            },
          ],
        });
        expect(
          zeta.rows
            .slice(0, 2)
            .map((row: Row) => [row.from_version, row.to_version]),
        ).toEqual([
          [1, 2],
          [2, 3],
        ]);

        // A failure after every Task Delete succeeded undoes all of it, Snapshot files included.
        expect(result.rolledBack.failure).toContain("injected failure");
        expect(result.rolledBack.seqSame).toBe(true);
        expect(result.rolledBack.stateSame).toBe(true);
        expect(result.rolledBack.filesLeft).toEqual([]);
        // Without the fault the same deletion commits, with its Snapshot pair.
        expect(result.retry).toEqual({
          kind: "deleted",
          newFiles: 2,
          rows: ["TaskDeleted", "TaskDeleted", "ProfileDeleted"],
        });
      } finally {
        scratch.remove();
      }
    });
  },
);
