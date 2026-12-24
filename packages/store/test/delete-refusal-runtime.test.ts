import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const binary = process.env.TODO_DELETE_REFUSAL_TEST_BINARY;
const isolation = process.env.TODO_APPEND_TEST_ISOLATION;
const noApprovalAt = "2026-11-21T09:47:14.000Z";
const conflictAt = "2026-11-21T09:48:15.000Z";
const changedAt = "2026-11-21T09:49:16.000Z";
const edges = [
  { profile_id: "work", dependent_id: "dependent", blocker_id: "blocker" },
];

function dependencyError(generated_at: string, message: string) {
  return {
    generated_at,
    message,
    exit_code: 2,
    exit_meaning: "validation or usage",
    code: "has_dependencies",
    details: {
      task_id: "blocker",
      dependencies: edges,
      flag: "--with-dependencies",
    },
  };
}

const approvalError = dependencyError(
  noApprovalAt,
  "Use --with-dependencies to delete this Task and remove these Dependencies. Review the current Dependencies and confirm again.",
);
const fingerprintError = dependencyError(
  changedAt,
  "The Dependency preview changed. Preview this Task again and confirm the current set before deleting it.",
);

function rejected(
  actor: string,
  seq: number,
  reason: string,
  received: {
    readonly kind: string;
    readonly task_id: string;
    readonly occurred_at: string;
    readonly from_version: number;
    readonly changes?: object;
  },
  details?: object,
) {
  return {
    seq,
    actor,
    // The fixture's writer is a Token, and the row keeps its name.
    actor_kind: "token",
    actor_label: "delete-writer",
    profile: "work",
    from_version: received.from_version,
    to_version: null,
    outcome: "rejected",
    reason,
    event: {
      kind: "TaskAttemptRejected",
      entity_version: 1,
      occurred_at: received.occurred_at,
      attempted_kind: "TaskDeleted",
      task_id: "blocker",
      violations: [{ field: "event", received, code: reason }],
      ...(details && { details }),
    },
  };
}

describe.skipIf(!binary || !isolation)(
  "packaged Delete refusal History",
  () => {
    it("reopens the exact approval, Version and changed-fingerprint facts", () => {
      if (!binary || !isolation) throw new Error("Expected isolated fixture");
      const scratch = createScratchDirectory("todo-m79-delete-");
      try {
        const run = spawnSync(
          "/usr/bin/sandbox-exec",
          ["-f", isolation, binary, join(scratch.path, "todo.db")],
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
        expect(run.error).toBeUndefined();
        expect(run.signal).toBeNull();
        expect(run.status, run.stderr).toBe(0);
        expect(run.stderr).toBe("");
        const result = JSON.parse(run.stdout);
        expect(result.engine).toEqual({
          version: "3.54.1",
          sourceId:
            "2026-10-16 14:45:20 555e07ef33f69a0957d24d8e555b702464a131d6f1607f4c3c1e4551e8e6ca76",
        });
        const { actor, edited, reopened } = result;
        expect(actor).toMatch(/^[a-f0-9]{32}$/u);
        expect(edited.position).toEqual({ generation: "initial", seq: 6 });
        expect(edited.task).toMatchObject({
          id: "blocker",
          profile_id: "work",
          title: "Current blocker",
          version: 2,
          deleted_at: null,
        });
        expect(reopened.task).toEqual({
          ...edited.task,
          blocked: false,
          blocks: ["dependent"],
          depends_on: [],
          ready: true,
          remaining_energy: { energy: 0, unweighted: 1 },
        });
        expect(reopened.history.map(({ seq }: { seq: number }) => seq)).toEqual(
          [4, 5, 6, 7, 8, 9],
        );
        expect.soft(reopened.history[3], "approval refusal").toEqual(
          rejected(
            actor,
            7,
            "has_dependencies",
            {
              kind: "TaskDeleted",
              occurred_at: noApprovalAt,
              task_id: "blocker",
              from_version: 2,
            },
            { witness: approvalError, total: 408, truncated: false },
          ),
        );
        expect.soft(reopened.history[4], "approved stale Version").toEqual(
          rejected(actor, 8, "conflict", {
            kind: "TaskDeleted",
            occurred_at: conflictAt,
            task_id: "blocker",
            from_version: 1,
            changes: {},
          }),
        );
        expect
          .soft(reopened.history[5], "changed fingerprint before Version")
          .toEqual(
            rejected(
              actor,
              9,
              "has_dependencies",
              {
                kind: "TaskDeleted",
                occurred_at: changedAt,
                task_id: "blocker",
                from_version: 1,
              },
              { witness: fingerprintError, total: 386, truncated: false },
            ),
          );
        expect(result.noApproval.result).toEqual({
          kind: "Refused",
          seq: 7,
          reason: "has_dependencies",
          dependency_error: approvalError,
        });
        expect(result.stale.result).toEqual({
          kind: "Conflict",
          seq: 8,
          latest: edited.task,
        });
        expect(result.changed.result).toEqual({
          kind: "Refused",
          seq: 9,
          reason: "has_dependencies",
          dependency_error: fingerprintError,
        });
        expect(result.preview.result).toMatchObject({
          kind: "Preview",
          seq: null,
          dry_run: true,
          confirm_from_version: 2,
          removed_dependencies: edges,
        });
        expect(result.stalePreview.result).toEqual({
          kind: "Conflict",
          seq: null,
          latest: edited.task,
        });
        expect(result.beforeFences).toEqual({ generation: 1, seq: 9 });
        expect(result.staleGeneration).toEqual({
          result: { kind: "Refused", seq: 10, reason: "stale_generation" },
          phases: [
            expect.objectContaining({ stage: "domain", outcome: "refused" }),
          ],
        });
        expect(result.unauthorized).toEqual({
          result: { kind: "auth_refused", detail: "invalid_credential" },
          phases: [],
        });
        expect(reopened.marker).toEqual({ generation: 1, seq: 11 });
        expect(result.writes).toEqual([4, 5, 6]);
      } finally {
        scratch.remove();
      }
    });
  },
);
