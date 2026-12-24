import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const binary = process.env.TODO_COMMAND_TEST_BINARY;
const profile = process.env.TODO_APPEND_TEST_ISOLATION;
const createdAt = "2026-11-21T09:46:46Z";
const time = "2026-11-21T09:47:14Z";
const later = "2026-11-21T09:48:15Z";
const engine = {
  version: "3.54.1",
  sourceId:
    "2026-10-16 14:45:20 555e07ef33f69a0957d24d8e555b702464a131d6f1607f4c3c1e4551e8e6ca76",
};

function task(id: string, overrides: object = {}) {
  return {
    id,
    profile_id: "work",
    title: `Task ${id}`,
    description: null,
    project_id: null,
    tags: [],
    priority: "P3",
    scheduled_at: null,
    due_at: null,
    energy: null,
    estimate_min: null,
    source: "manual",
    occurrence: null,
    status: "open",
    version: 1,
    created_at: createdAt,
    updated_at: createdAt,
    completed_at: null,
    deleted_at: null,
    ...overrides,
  };
}

function stored(snapshot: ReturnType<typeof task>) {
  const { version, ...details } = snapshot;
  return { ...details, row_version: version, entity_version: 1 };
}

function committed(seq: number, current: ReturnType<typeof task>) {
  return { kind: "Committed", seq, task: current, wake: "delivered" };
}

function refused(seq: number | null, reason: string) {
  return { kind: "Refused", seq, reason };
}

function conflict(seq: number | null, latest: ReturnType<typeof task>) {
  return { kind: "Conflict", seq, latest };
}

function history(
  seq: number,
  from: number | null,
  to: number,
  event: object,
  entity_version = 1,
) {
  return {
    seq,
    profile: "work",
    from_version: from,
    to_version: to,
    outcome: "committed",
    reason: null,
    entity_version,
    event,
  };
}

function witness(details: object) {
  return {
    witness: details,
    truncated: false,
    total: JSON.stringify(details).length,
  };
}

function rejected(
  seq: number,
  profile: string | null,
  from_version: number | null,
  reason: string,
  event: object,
) {
  return {
    seq,
    profile,
    from_version,
    to_version: null,
    outcome: "rejected",
    reason,
    entity_version: 1,
    event,
  };
}

function missingFact(kind: string, task_id: string) {
  return {
    kind: "TaskAttemptRejected",
    entity_version: 1,
    occurred_at: time,
    attempted_kind: kind,
    task_id,
    violations: [
      {
        field: "event",
        received: { kind, task_id, occurred_at: time },
        code: "profile_mismatch",
      },
    ],
  };
}

const exit = {
  exit_code: 2,
  exit_meaning: "validation or usage",
  generated_at: time,
};
const graphSpan = {
  stage: "graph",
  metadata: { operation: "tasks.write", statement: "store.graph" },
  start_ms: expect.any(Number),
  duration_ms: expect.any(Number),
  decoded: true,
};

describe.skipIf(!binary || !profile)("packaged Task commands", () => {
  let scratch: ReturnType<typeof createScratchDirectory>;
  beforeEach(() => {
    scratch = createScratchDirectory("todo-m24-command-test-");
  });
  afterEach(() => {
    scratch.remove();
  });

  function run(scenario: string): unknown {
    if (!profile || !binary)
      throw new Error("Expected packaged Task commands and isolation profile");
    const result = spawnSync(
      "/usr/bin/sandbox-exec",
      ["-f", profile, binary, scenario, join(scratch.path, "todo.db")],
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
    expect(result.stderr).toBe("");
    return JSON.parse(result.stdout, (key, value: unknown) =>
      key === "event" && typeof value === "string" ? JSON.parse(value) : value,
    );
  }

  it("reopens five missing-target refusals as the historical attempted facts", {
    timeout: 60_000,
  }, () => {
    const kinds = [
      "TaskEdited",
      "TaskDeleted",
      "TaskCompleted",
      "TaskCancelled",
      "TaskReopened",
    ];
    const id = "08020321-1e05-4dcb-be8c-9b69eb14f051";
    expect(run("missing-target")).toEqual({
      engine,
      results: kinds.map((_, index) => refused(index + 1, "profile_mismatch")),
      wakes: [],
      spans: expect.any(Array),
      reopened: {
        marker: { generation: 1, seq: 5 },
        value: {
          tasks: [],
          edges: [],
          history: kinds.map((kind, index) =>
            rejected(
              index + 1,
              "work",
              1,
              "profile_mismatch",
              missingFact(kind, id),
            ),
          ),
        },
      },
    });
  });

  it("keeps scoped misses indistinguishable and redacts earlier refusals", {
    timeout: 60_000,
  }, () => {
    expect(run("missing-target-admission")).toEqual(
      expect.objectContaining({
        results: {
          foreign: refused(4, "profile_mismatch"),
          deleted: refused(5, "profile_mismatch"),
          stale: refused(6, "stale_generation"),
          absentProfile: refused(7, "profile_mismatch"),
          unauthorized: { kind: "auth_refused", detail: "invalid_credential" },
        },
        reopened: {
          marker: { generation: 1, seq: 8 },
          value: {
            edges: [],
            tasks: [
              expect.objectContaining({
                id: "deleted",
                version: 2,
                deleted_at: time,
              }),
              expect.objectContaining({
                id: "foreign",
                profile_id: "personal",
                version: 1,
                title: "Task foreign",
              }),
            ],
            history: [
              expect.objectContaining({
                seq: 1,
                outcome: "committed",
                profile: "personal",
              }),
              expect.objectContaining({
                seq: 2,
                outcome: "committed",
                profile: "work",
              }),
              expect.objectContaining({
                seq: 3,
                outcome: "committed",
                profile: "work",
              }),
              rejected(
                4,
                "work",
                1,
                "profile_mismatch",
                missingFact("TaskEdited", "foreign"),
              ),
              rejected(
                5,
                "work",
                1,
                "profile_mismatch",
                missingFact("TaskEdited", "deleted"),
              ),
              ...[
                { seq: 6, profile: "work", reason: "stale_generation" },
                { seq: 7, profile: null, reason: "profile_mismatch" },
              ].map(({ seq, profile, reason }) =>
                rejected(seq, profile, null, reason, {
                  kind: "TaskAttemptRejected",
                  entity_version: 1,
                  occurred_at: time,
                  attempted_kind: "TaskEdited",
                  task_id: null,
                  violations: [
                    { field: "event", received: null, code: reason },
                  ],
                }),
              ),
              rejected(8, "work", null, "auth", {
                kind: "AuthAttemptRejected",
                entity_version: 1,
                occurred_at: "2026-11-21T09:47:14.000Z",
                action: "mutate",
                code: "auth",
                detail: "invalid_credential",
              }),
            ],
          },
        },
      }),
    );
  });

  it("commits one same-Version proposal and gives the stale edit the authorized latest Task", {
    timeout: 60_000,
  }, () => {
    const current = task("A", {
      title: "Winning edit",
      version: 2,
      updated_at: time,
    });
    expect(run("edits")).toMatchObject({
      engine,
      results: {
        created: committed(1, task("A")),
        proposals: [committed(3, current), conflict(4, current)],
        stale: conflict(5, current),
        foreign: [
          refused(6, "profile_mismatch"),
          refused(7, "profile_mismatch"),
          refused(8, "profile_mismatch"),
          refused(null, "profile_mismatch"),
        ],
      },
      wakes: [1, 2, 3],
      reopened: {
        marker: { generation: 1, seq: 8 },
        value: {
          tasks: [
            { id: "A", title: "Winning edit", version: 2, status: "open" },
            {
              id: "foreign",
              title: "Task foreign",
              version: 1,
              profile_id: "personal",
              status: "open",
            },
          ],
          history: [
            history(1, null, 1, {
              kind: "TaskCreated",
              task: stored(task("A")),
              project: null,
              series: null,
              tags: [],
            }),
            { seq: 2, profile: "personal", reason: null },
            history(3, 1, 2, {
              kind: "TaskEdited",
              before: stored(task("A")),
              after: stored(current),
            }),
            {
              seq: 4,
              to_version: null,
              reason: "conflict",
              event: { attempted_kind: "TaskCompleted", task_id: "A" },
            },
            {
              seq: 5,
              to_version: null,
              reason: "conflict",
              event: { attempted_kind: "TaskEdited", task_id: "A" },
            },
            { seq: 6, to_version: null, reason: "profile_mismatch" },
            { seq: 7, to_version: null, reason: "profile_mismatch" },
            { seq: 8, to_version: null, reason: "profile_mismatch" },
          ],
        },
      },
    });
  });

  it("checks Version before terminal Status and records the carried lifecycle event shapes", {
    timeout: 60_000,
  }, () => {
    const done = task("A", {
      version: 2,
      status: "done",
      updated_at: time,
      completed_at: time,
    });
    const reopened = task("A", { version: 3, updated_at: later });
    const cancelled = task("A", {
      version: 4,
      updated_at: time,
      status: "cancelled",
    });
    const reopenedCancelled = task("A", { version: 5, updated_at: time });
    const snoozed = task("snoozed", { status: "snoozed" });
    const openSnoozed = task("snoozed", { version: 2, updated_at: time });
    expect(run("lifecycle")).toMatchObject({
      results: {
        openReopen: refused(2, "validation"),
        complete: committed(3, done),
        staleCancel: conflict(4, done),
        closedComplete: refused(5, "validation"),
        closedCancel: refused(6, "validation"),
        reopen: committed(7, reopened),
        cancel: committed(8, cancelled),
        repeatCancel: refused(9, "validation"),
        reopenCancelled: committed(10, reopenedCancelled),
        openSnoozed: committed(11, openSnoozed),
        orphan: [refused(12, "validation"), refused(13, "validation")],
      },
      wakes: [1, 3, 7, 8, 10, 11],
      reopened: {
        marker: { generation: 1, seq: 13 },
        value: {
          tasks: [
            { id: "A", version: 5, status: "open", completed_at: null },
            { id: "orphan", version: 1, status: "open", completed_at: null },
            { id: "snoozed", version: 2, status: "open", completed_at: null },
          ],
          history: [
            { seq: 1, reason: null },
            {
              seq: 2,
              reason: "validation",
              event: { attempted_kind: "TaskReopened" },
            },
            history(3, 1, 2, {
              kind: "TaskCompleted",
              entity_version: 1,
              occurred_at: time,
              before: stored(task("A")),
              after: stored(done),
              next_occurrences: [],
            }),
            { seq: 4, reason: "conflict" },
            { seq: 5, reason: "validation" },
            { seq: 6, reason: "validation" },
            history(7, 2, 3, {
              kind: "TaskReopened",
              entity_version: 1,
              occurred_at: later,
              before: stored(done),
              after: stored(reopened),
            }),
            history(8, 3, 4, {
              kind: "TaskCancelled",
              entity_version: 1,
              occurred_at: time,
              before: stored(reopened),
              after: stored(cancelled),
              next_occurrences: [],
            }),
            { seq: 9, reason: "validation" },
            history(10, 4, 5, {
              kind: "TaskReopened",
              before: stored(cancelled),
              after: stored(reopenedCancelled),
            }),
            history(11, 1, 2, {
              kind: "TaskReopened",
              before: stored(snoozed),
              after: stored(openSnoozed),
            }),
            {
              seq: 12,
              reason: "validation",
              event: { attempted_kind: "TaskCompleted", task_id: "orphan" },
            },
            {
              seq: 13,
              reason: "validation",
              event: { attempted_kind: "TaskCancelled", task_id: "orphan" },
            },
          ],
        },
      },
    });
  });

  it("uses MP-1 for blocked completion and reopening with sorted done dependents", {
    timeout: 60_000,
  }, () => {
    const done = {
      version: 3,
      status: "done",
      updated_at: time,
      completed_at: time,
    };
    const blockers = [task("A")];
    const done_dependents = [task("B", done), task("C", done)];
    const blocked = {
      ...exit,
      code: "blocked",
      message:
        "Finish or cancel these Dependencies first. Choose a resolved Dependency for a done Task.",
      details: { task_id: "B", blockers },
    };
    const blocksDone = {
      ...exit,
      code: "blocks_done_task",
      message:
        'Create a follow-up with todo add "<title>" --depends-on B instead.',
      details: { task_id: "A", done_dependents, follow_up_depends_on: "B" },
    };
    const result = run("status-graph");
    expect(result).toMatchObject({
      results: {
        blocked: { ...refused(6, "blocked"), dependency_error: blocked },
        closedBlocker: committed(
          7,
          task("A", { status: "cancelled", version: 2, updated_at: time }),
        ),
        completeC: committed(8, task("C", done)),
        completeB: committed(9, task("B", done)),
        stale: conflict(
          10,
          task("A", { status: "cancelled", version: 2, updated_at: time }),
        ),
        reopening: {
          ...refused(11, "blocks_done_task"),
          dependency_error: blocksDone,
        },
      },
      wakes: [1, 2, 3, 4, 5, 7, 8, 9],
      reopened: {
        marker: { generation: 1, seq: 11 },
        value: {
          tasks: [
            { id: "A", version: 2, status: "cancelled" },
            { id: "B", version: 3, status: "done" },
            { id: "C", version: 3, status: "done" },
          ],
          history: [
            ...[1, 2, 3, 4, 5].map((seq) => ({ seq, reason: null })),
            {
              seq: 6,
              from_version: 2,
              to_version: null,
              reason: "blocked",
              event: {
                attempted_kind: "TaskCompleted",
                details: witness({
                  ...blocked,
                  details: { task_id: "B", blockers: blockers.map(stored) },
                }),
              },
            },
            ...[7, 8, 9].map((seq) => ({ seq, reason: null })),
            { seq: 10, reason: "conflict" },
            {
              seq: 11,
              from_version: 2,
              to_version: null,
              reason: "blocks_done_task",
              event: {
                attempted_kind: "TaskReopened",
                details: witness({
                  ...blocksDone,
                  details: {
                    task_id: "A",
                    done_dependents: done_dependents.map(stored),
                    follow_up_depends_on: "B",
                  },
                }),
              },
            },
          ],
        },
      },
      spans: expect.arrayContaining([
        { ...graphSpan, outcome: "refused" },
        { ...graphSpan, outcome: "completed" },
      ]),
    });
    expect(result).not.toMatchObject({
      reopened: {
        value: {
          history: expect.arrayContaining([
            expect.objectContaining({
              seq: 11,
              event: expect.objectContaining({
                details: expect.objectContaining({
                  witness: expect.objectContaining({
                    details: expect.objectContaining({
                      done_dependents: expect.arrayContaining([
                        expect.objectContaining({ version: 3 }),
                      ]),
                    }),
                  }),
                }),
              }),
            }),
          ]),
        },
      },
    });
  });

  it("reviews the incident set and commits one confirmed Delete with exact surviving Versions", {
    timeout: 60_000,
  }, () => {
    const bT = { profile_id: "work", dependent_id: "B", blocker_id: "T" };
    const cT = { profile_id: "work", dependent_id: "C", blocker_id: "T" };
    const tA = { profile_id: "work", dependent_id: "T", blocker_id: "A" };
    const personal = {
      profile_id: "personal",
      dependent_id: "Y",
      blocker_id: "X",
    };
    const firstHash =
      "dab511497a25017384eaba6f0a24b12b48065788e2ba98555be3f865276c0027";
    const changedHash =
      "d68590a580d3440d31973b6a864d74c75cc9482ea582dafd4e8d0711be794206";
    const removed = [bT, cT, tA];
    const versions = [
      { id: "B", from_version: 3, to_version: 4, updated_at: time },
      { id: "C", from_version: 2, to_version: 3, updated_at: time },
    ];
    const committedVersions = versions.map((change) => ({
      ...change,
      updated_at: later,
    }));
    const initial = task("T", { updated_at: time, version: 2 });
    const projected = task("T", {
      updated_at: time,
      deleted_at: time,
      version: 3,
    });
    const deleted = task("T", {
      updated_at: later,
      deleted_at: later,
      version: 3,
    });
    const firstPreview = {
      kind: "Preview",
      seq: null,
      task: projected,
      dry_run: true,
      confirm_from_version: 2,
      removed_dependencies: [bT, tA],
      affected_versions: [
        { id: "B", from_version: 2, to_version: 3, updated_at: time },
      ],
      dependency_fingerprint: firstHash,
    };
    const changed = {
      ...exit,
      code: "has_dependencies",
      message:
        "The Dependency preview changed. Preview this Task again and confirm the current set before deleting it.",
      details: {
        task_id: "T",
        dependencies: removed,
        flag: "--with-dependencies",
      },
    };
    const approval = {
      ...changed,
      message:
        "Use --with-dependencies to delete this Task and remove these Dependencies. Review the current Dependencies and confirm again.",
    };
    expect(run("reviewed-delete")).toMatchObject({
      results: {
        first: firstPreview,
        afterFirst: { generation: 1, seq: 10 },
        afterEdits: { ...firstPreview, affected_versions: [versions[0]] },
        afterSecond: { generation: 1, seq: 12 },
        change: {
          ...refused(14, "has_dependencies"),
          dependency_error: changed,
        },
        changePreview: {
          ...refused(null, "has_dependencies"),
          dependency_error: changed,
        },
        absentApproval: {
          ...refused(15, "has_dependencies"),
          dependency_error: approval,
        },
        refreshed: {
          ...firstPreview,
          removed_dependencies: removed,
          affected_versions: versions,
          dependency_fingerprint: changedHash,
        },
        stalePreview: conflict(null, initial),
        staleConfirm: conflict(16, initial),
        beforeConfirmation: {
          marker: { generation: 1, seq: 16 },
          value: {
            edges: [personal, ...removed],
            tasks: expect.arrayContaining([
              expect.objectContaining({
                id: "T",
                version: 2,
                deleted_at: null,
              }),
            ]),
          },
        },
        confirmed: {
          ...committed(17, deleted),
          dry_run: false,
          dependency_fingerprint: changedHash,
          removed_dependencies: removed,
          affected_versions: committedVersions,
        },
      },
      wakes: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 17],
      spans: expect.arrayContaining([
        { ...graphSpan, outcome: "refused" },
        { ...graphSpan, outcome: "completed" },
      ]),
      reopened: {
        marker: { generation: 1, seq: 17 },
        value: {
          edges: [personal],
          tasks: [
            { id: "A", version: 1, deleted_at: null },
            { id: "B", version: 4, deleted_at: null, title: "Neighbor edit" },
            { id: "C", version: 3, deleted_at: null },
            { id: "D", version: 2, deleted_at: null, title: "Unrelated edit" },
            { id: "T", version: 3, deleted_at: later },
            { id: "X", version: 1, deleted_at: null },
            { id: "Y", version: 2, deleted_at: null },
          ],
          history: [
            ...Array.from({ length: 13 }, (_, index) => ({
              seq: index + 1,
              reason: null,
            })),
            {
              seq: 14,
              to_version: null,
              reason: "has_dependencies",
              event: {
                attempted_kind: "TaskDeleted",
                details: witness(changed),
              },
            },
            {
              seq: 15,
              to_version: null,
              reason: "has_dependencies",
              event: {
                attempted_kind: "TaskDeleted",
                details: witness(approval),
              },
            },
            { seq: 16, to_version: null, reason: "conflict" },
            history(
              17,
              2,
              3,
              {
                kind: "TaskDeleted",
                entity_version: 2,
                occurred_at: later,
                before: stored(initial),
                after: stored(deleted),
                dependencies: {
                  added: [],
                  removed,
                  versions: committedVersions,
                },
              },
              2,
            ),
          ],
        },
      },
    });
  });

  it("keeps edge-free Delete at event v1 and hides the deleted Task after reopening the database", {
    timeout: 60_000,
  }, () => {
    const after = task("A", { version: 2, updated_at: time, deleted_at: time });
    const report = {
      removed_dependencies: [],
      affected_versions: [],
      dependency_fingerprint:
        "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945",
    };
    const result = run("simple-delete");
    expect(result).toMatchObject({
      results: {
        staleGeneration: refused(null, "stale_generation"),
        first: {
          kind: "Preview",
          task: after,
          dry_run: true,
          confirm_from_version: 1,
          seq: null,
          ...report,
        },
        afterPreview: { generation: 1, seq: 1 },
        committed: { ...committed(2, after), dry_run: false, ...report },
        hidden: [
          refused(3, "profile_mismatch"),
          refused(null, "profile_mismatch"),
        ],
      },
      wakes: [1, 2],
      reopened: {
        marker: { generation: 1, seq: 3 },
        value: {
          tasks: [{ id: "A", version: 2, deleted_at: time }],
          edges: [],
          history: [
            { seq: 1, event: { kind: "TaskCreated" } },
            history(2, 1, 2, {
              kind: "TaskDeleted",
              entity_version: 1,
              occurred_at: time,
              before: stored(task("A")),
              after: stored(after),
            }),
            { seq: 3, reason: "profile_mismatch" },
          ],
        },
      },
    });
    expect(result).not.toMatchObject({
      reopened: {
        value: {
          history: expect.arrayContaining([
            expect.objectContaining({
              seq: 2,
              event: expect.objectContaining({
                dependencies: expect.anything(),
              }),
            }),
          ]),
        },
      },
    });
  });

  it("rolls back Delete History, target, and removed edges when a neighbor compare-and-swap fails", {
    timeout: 60_000,
  }, () => {
    expect(run("failed-delete")).toMatchObject({
      results: {
        kind: "Failed",
        stage: "write",
        message: "Error: Task projection compare-and-swap failed",
      },
      wakes: [1, 2, 3],
      reopened: {
        marker: { generation: 1, seq: 3 },
        value: {
          tasks: [
            { id: "A", version: 1, deleted_at: null },
            { id: "B", version: 2, deleted_at: null },
          ],
          edges: [{ profile_id: "work", dependent_id: "B", blocker_id: "A" }],
          history: [
            { seq: 1, event: { kind: "TaskCreated" } },
            { seq: 2, event: { kind: "TaskCreated" } },
            { seq: 3, event: { kind: "DependencyAdded" } },
          ],
        },
      },
    });
  });
});
