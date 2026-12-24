// Literal response and History assertions for the public Dependency Append boundary.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const binary = process.env.TODO_DEPENDENCY_TEST_BINARY;
const profile = process.env.TODO_APPEND_TEST_ISOLATION;
const createdAt = "2026-11-21T09:46:46Z";
const occurredAt = "2026-11-21T09:47:14Z";
const a1 = { id: "A", version: 1, updated_at: createdAt };
const b1 = { id: "B", version: 1, updated_at: createdAt };
const b2 = { id: "B", version: 2, updated_at: occurredAt };
const b3 = { id: "B", version: 3, updated_at: occurredAt };
const edge = { profile_id: "work", dependent_id: "B", blocker_id: "A" };
const task = {
  id: "A",
  profile_id: "work",
  title: "Task A",
  description: null,
  priority: "P3",
  scheduled_at: null,
  due_at: null,
  energy: null,
  estimate_min: null,
  source: "manual",
  project_id: null,
  tags: [],
  status: "open",
  occurrence: null,
  created_at: createdAt,
  updated_at: createdAt,
  completed_at: null,
  deleted_at: null,
};
const currentB = { ...task, ...b2, title: "Task B" };
const eventTime = { entity_version: 1, occurred_at: occurredAt };
const endpoints = { dependent_id: "B", blocker_id: "A" };
const fromTo = { from_version: 1, to_version: 2 };
const added = {
  ...eventTime,
  ...endpoints,
  ...fromTo,
  kind: "DependencyAdded",
};
const addition = {
  seq: 3,
  actor: "dependency caller",
  entity_version: 1,
  profile: "work",
  event: added,
  ...fromTo,
  outcome: "committed",
  reason: null,
};
const cutWithEdge = {
  marker: { generation: 2, seq: 3 },
  value: { tasks: [a1, b2], edges: [edge], history: [addition] },
};
const validationExit = {
  exit_code: 2,
  exit_meaning: "validation or usage",
  generated_at: occurredAt,
};
const cycle = {
  ...validationExit,
  code: "dependency_cycle",
  message: "Remove a Dependency in this loop, then try again.",
  details: { dependent_id: "A", blocker_id: "B", path: ["A", "B", "A"] },
};
const blockedMessage =
  "Finish or cancel these Dependencies first. Choose a resolved Dependency for a done Task.";
const limitAdvice = (count: number) =>
  `This Task depends on ${count} Tasks. That's a lot for one Task. It might be a whole Project, or it might be clearer to add a few intermediate Tasks that each depend on part of this work.`;

function report(witness: object) {
  return { witness, truncated: false, total: JSON.stringify(witness).length };
}

describe.skipIf(!binary || !profile)("packaged Dependency Append", () => {
  let scratch: ReturnType<typeof createScratchDirectory>;
  beforeEach(() => {
    scratch = createScratchDirectory("todo-m23-edge-case-");
  });
  afterEach(() => {
    scratch.remove();
  });

  function run(scenario: string): unknown {
    if (!profile || !binary)
      throw new Error(
        "Expected the packaged Dependency caller and isolation profile",
      );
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
    if (process.env.TODO_DEPENDENCY_TEST_VERBOSE)
      console.log({
        scenario,
        status: result.status,
        signal: result.signal,
        stderr: result.stderr,
        stdout: result.stdout,
      });
    expect(result.error).toBeUndefined();
    expect(result.signal).toBeNull();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toBe("");
    return JSON.parse(result.stdout, (key, value: unknown) =>
      key === "event" && typeof value === "string" ? JSON.parse(value) : value,
    );
  }

  it("commits one opposing edge under the Writer and persists the canonical cycle", () => {
    const result = run("opposing");
    expect(result).toMatchObject({
      engine: {
        version: "3.54.1",
        sourceId:
          "2026-10-16 14:45:20 555e07ef33f69a0957d24d8e555b702464a131d6f1607f4c3c1e4551e8e6ca76",
      },
      versions: { a: 1, b: 1 },
      results: [
        {
          kind: "Committed",
          seq: 3,
          task: currentB,
          wake: "delivered",
          outcome: "added",
          ...endpoints,
          ...fromTo,
          generated_at: occurredAt,
          warnings: [],
        },
        {
          kind: "Refused",
          seq: 4,
          reason: "dependency_cycle",
          dependency_error: cycle,
        },
      ],
    });
    expect(result).toEqual(
      expect.objectContaining({
        reopened: {
          marker: { generation: 2, seq: 4 },
          value: {
            tasks: [a1, b2],
            edges: [edge],
            history: [
              addition,
              {
                seq: 4,
                actor: "dependency caller",
                profile: "work",
                entity_version: 1,
                event: {
                  ...eventTime,
                  kind: "TaskAttemptRejected",
                  attempted_kind: "DependencyAdded",
                  task_id: "A",
                  details: report(cycle),
                  violations: [
                    {
                      field: "event",
                      code: "dependency_cycle",
                      received: {
                        kind: "DependencyAdded",
                        occurred_at: occurredAt,
                        dependent_id: "A",
                        blocker_id: "B",
                        from_version: 1,
                        entity_version: 1,
                        to_version: 2,
                      },
                    },
                  ],
                },
                from_version: 1,
                to_version: null,
                outcome: "rejected",
                reason: "dependency_cycle",
              },
            ],
          },
        },
        wakes: [cutWithEdge],
      }),
    );
    expect(result).toMatchObject({
      graphMeasured: [true, true],
      spans: [
        ["wal.queue", "completed"],
        ["wal.begin", "completed"],
        ["wal.body", "completed"],
        ["wal.commit", "completed"],
        ["graph", "completed"],
        ["domain", "completed"],
        ["projection", "completed"],
        ["wal.queue", "completed"],
        ["wal.begin", "completed"],
        ["wal.body", "failed"],
        ["wal.rollback", "completed"],
        ["wal.queue", "completed"],
        ["wal.begin", "completed"],
        ["wal.body", "completed"],
        ["wal.commit", "completed"],
        ["graph", "refused"],
        ["domain", "refused"],
      ].map(([stage, outcome]) => ({
        stage,
        outcome,
        decoded: true,
        start_ms: expect.any(Number),
        duration_ms: expect.any(Number),
        ...(stage === "graph"
          ? { metadata: { operation: "tasks.write", statement: "store.graph" } }
          : {}),
      })),
    });
  });

  it("returns an unchanged Version 2 for expected Version 1 with no extra row", () => {
    const result = run("versions");
    expect(result).toEqual(
      expect.objectContaining({
        unchanged: {
          kind: "Unchanged",
          outcome: "unchanged",
          ...endpoints,
          from_version: 2,
          to_version: 2,
          seq: null,
          generated_at: occurredAt,
          warnings: [],
        },
        afterUnchanged: cutWithEdge,
      }),
    );
  });

  it("refuses the same no-op at stale Generation and compares Version for a real remove", () => {
    expect(run("versions")).toMatchObject({
      stale: { kind: "Refused", seq: 4, reason: "stale_generation" },
      conflict: { kind: "Conflict", seq: 5, latest: currentB },
      removed: {
        kind: "Committed",
        outcome: "removed",
        ...endpoints,
        from_version: 2,
        to_version: 3,
        seq: 6,
        task: { ...currentB, ...b3 },
        generated_at: occurredAt,
        wake: "delivered",
        warnings: [],
      },
      wakes: [3, 6],
      reopened: {
        marker: { generation: 2, seq: 6 },
        value: {
          edges: [],
          tasks: [a1, b3],
          history: [
            addition,
            {
              from_version: null,
              to_version: null,
              outcome: "rejected",
              reason: "stale_generation",
              event: {
                ...eventTime,
                kind: "TaskAttemptRejected",
                attempted_kind: "DependencyAdded",
                task_id: null,
                violations: [
                  { field: "event", received: null, code: "stale_generation" },
                ],
              },
            },
            {
              from_version: 1,
              to_version: null,
              outcome: "rejected",
              reason: "conflict",
              event: {
                ...eventTime,
                kind: "TaskAttemptRejected",
                attempted_kind: "DependencyRemoved",
                task_id: "B",
                violations: [
                  {
                    field: "event",
                    received: {
                      kind: "DependencyRemoved",
                      occurred_at: occurredAt,
                      ...endpoints,
                      from_version: 1,
                      entity_version: 1,
                      to_version: 2,
                    },
                    code: "conflict",
                  },
                ],
              },
            },
            {
              seq: 6,
              from_version: 2,
              to_version: 3,
              outcome: "committed",
              event: {
                ...eventTime,
                kind: "DependencyRemoved",
                ...endpoints,
                from_version: 2,
                to_version: 3,
              },
            },
          ],
        },
      },
    });
  });

  it("returns unchanged after an already-applied remove without writing or waking", () => {
    const result = run("versions");
    expect(result).toEqual(
      expect.objectContaining({
        unchangedRemove: {
          kind: "Unchanged",
          outcome: "unchanged",
          ...endpoints,
          from_version: 3,
          to_version: 3,
          seq: null,
          generated_at: occurredAt,
          warnings: [],
        },
        wakes: [3, 6],
      }),
    );
    expect(result).toMatchObject({
      afterRemove: {
        marker: { generation: 2, seq: 6 },
        value: { tasks: [a1, b3], edges: [] },
      },
    });
  });

  it("returns only Conflict with the authorized latest Task when a stale real change would cycle", () => {
    const a2 = { id: "A", version: 2, updated_at: occurredAt };
    expect(run("stale-opposing")).toEqual({
      result: {
        kind: "Conflict",
        seq: 5,
        latest: { ...task, ...a2, title: "Updated A" },
      },
      wakes: [4],
      reopened: {
        marker: { generation: 2, seq: 5 },
        value: {
          tasks: [a2, b2],
          edges: [edge],
          history: [
            { ...addition, seq: 4 },
            {
              seq: 5,
              actor: "dependency caller",
              profile: "work",
              entity_version: 1,
              from_version: 1,
              to_version: null,
              reason: "conflict",
              outcome: "rejected",
              event: {
                ...eventTime,
                kind: "TaskAttemptRejected",
                attempted_kind: "DependencyAdded",
                task_id: "A",
                violations: [
                  {
                    field: "event",
                    code: "conflict",
                    received: {
                      kind: "DependencyAdded",
                      occurred_at: occurredAt,
                      dependent_id: "A",
                      blocker_id: "B",
                      from_version: 1,
                      entity_version: 1,
                      to_version: 2,
                    },
                  },
                ],
              },
            },
          ],
        },
      },
    });
  });

  it("refuses stale Generation before validation and checks visibility before no-op or Version", () => {
    const scopeError = (dependent_id: string, blocker_id: string) => ({
      ...validationExit,
      code: "dependency_profile_mismatch",
      message:
        "Choose two visible Tasks in the same Profile. Move drops Dependencies; copy creates none.",
      details: { profile_id: "work", dependent_id, blocker_id },
    });
    expect(run("scope")).toMatchObject({
      results: [
        { kind: "Refused", seq: 5, reason: "stale_generation" },
        { kind: "Refused", seq: 6, reason: "validation" },
        { kind: "Refused", seq: 7, reason: "profile_mismatch" },
        {
          kind: "Refused",
          seq: 8,
          reason: "dependency_profile_mismatch",
          dependency_error: scopeError("B", "foreign"),
        },
        {
          kind: "Refused",
          seq: 9,
          reason: "dependency_profile_mismatch",
          dependency_error: scopeError("B", "deleted"),
        },
        {
          kind: "Refused",
          seq: 10,
          reason: "dependency_profile_mismatch",
          dependency_error: scopeError("missing", "A"),
        },
      ],
      wakes: 0,
      cut: {
        marker: { generation: 2, seq: 10 },
        value: {
          edges: [],
          history: [
            {
              from_version: null,
              to_version: null,
              reason: "stale_generation",
              event: {
                ...eventTime,
                kind: "TaskAttemptRejected",
                attempted_kind: "DependencyRemoved",
                task_id: null,
                violations: [
                  { field: "event", received: null, code: "stale_generation" },
                ],
              },
            },
            {
              from_version: 1,
              event: {
                task_id: "B",
                violations: [
                  { received: { truncated: true, characters: 32_870 } },
                ],
              },
            },
            {
              profile: null,
              event: { task_id: null, violations: [{ received: null }] },
            },
            ...[
              scopeError("B", "foreign"),
              scopeError("B", "deleted"),
              scopeError("missing", "A"),
            ].map((error) => ({
              reason: "dependency_profile_mismatch",
              event: { details: report(error) },
            })),
          ],
        },
      },
    });
  });

  it("returns MP-1 redundant paths and count advice and durably refuses the fourteenth Dependency", () => {
    const error = {
      ...validationExit,
      code: "too_many_dependencies",
      message: limitAdvice(14),
      details: { dependent_id: "B", count: 14, limit: 13 },
    };
    const many = (count: number) => ({
      code: "many_dependencies",
      dependent_id: "B",
      count,
      message: limitAdvice(count),
    });
    const rows = [
      "blocker-01",
      "blocker-02",
      "blocker-03",
      "blocker-04",
      "blocker-05",
      "blocker-06",
      "blocker-07",
      "blocker-08",
      "blocker-09",
      "blocker-10",
      "blocker-11",
      "blocker-12",
      "blocker-13",
    ].map((blocker_id) => ({
      profile_id: "work",
      dependent_id: "B",
      blocker_id,
    }));
    expect(run("warnings")).toMatchObject({
      redundant: {
        seq: 18,
        kind: "Committed",
        to_version: 3,
        warnings: [
          {
            code: "redundant_dependency",
            dependent_id: "B",
            blocker_id: "blocker-01",
            path: ["blocker-01", "blocker-02", "B"],
            message:
              "This Dependency is already implied by this path. The direct Dependency is kept.",
          },
        ],
      },
      reports: [
        { seq: 19, warnings: [] },
        { seq: 20, warnings: [] },
        { seq: 21, warnings: [] },
        { seq: 22, warnings: [] },
        { seq: 23, warnings: [] },
        { seq: 24, warnings: [] },
        { seq: 25, warnings: [many(9)] },
        { seq: 26, warnings: [many(10)] },
        { seq: 27, warnings: [many(11)] },
        { seq: 28, warnings: [many(12)] },
        { seq: 29, warnings: [many(13)], to_version: 14 },
        {
          kind: "Refused",
          seq: 30,
          reason: "too_many_dependencies",
          dependency_error: error,
        },
      ],
      edges: [
        ...rows,
        {
          profile_id: "work",
          dependent_id: "blocker-02",
          blocker_id: "blocker-01",
        },
      ],
      marker: { generation: 2, seq: 30 },
      history: [
        {
          from_version: 14,
          to_version: null,
          reason: "too_many_dependencies",
          event: { details: report(error) },
        },
      ],
    });
  });

  it("returns live blocker Tasks and stores historical blocker snapshots", () => {
    const error = {
      ...validationExit,
      code: "blocked",
      message: blockedMessage,
      details: { task_id: "B", blockers: [{ ...task, version: 1 }] },
    };
    const stored = {
      ...error,
      details: {
        task_id: "B",
        blockers: [{ ...task, entity_version: 1, row_version: 1 }],
      },
    };
    const result = run("blocked");
    expect(result).toEqual(
      expect.objectContaining({
        result: {
          kind: "Refused",
          seq: 3,
          reason: "blocked",
          dependency_error: error,
        },
        wakes: 0,
      }),
    );
    expect(result).toMatchObject({
      reopened: {
        marker: { generation: 2, seq: 3 },
        value: {
          tasks: [a1, b1],
          edges: [],
          history: [{ reason: "blocked", event: { details: report(stored) } }],
        },
      },
    });
    expect(result).not.toMatchObject({
      reopened: {
        value: {
          history: [
            {
              event: {
                details: {
                  witness: {
                    details: { blockers: [{ version: 1 }] },
                  },
                },
              },
            },
          ],
        },
      },
    });
  });

  it("bounds the stored witness while returning the full witness to the caller", () => {
    const large = { ...task, description: "x".repeat(33_500) };
    const error = {
      ...validationExit,
      code: "blocked",
      message: blockedMessage,
      details: { task_id: "B", blockers: [{ ...large, version: 1 }] },
    };
    const stored = {
      ...error,
      details: {
        task_id: "B",
        blockers: [{ ...large, entity_version: 1, row_version: 1 }],
      },
    };
    expect(run("large-witness")).toMatchObject({
      result: {
        kind: "Refused",
        seq: 3,
        reason: "blocked",
        dependency_error: error,
      },
      wakes: 0,
      reopened: {
        value: {
          edges: [],
          history: [
            {
              event: {
                details: {
                  witness: null,
                  truncated: true,
                  total: JSON.stringify(stored).length,
                },
              },
            },
          ],
        },
      },
    });
  });

  it.each([
    ["add-commit-failure", "FOREIGN KEY constraint failed"],
    ["add-zero-rows", "Dependency projection did not change one row"],
  ])(
    "rolls back the edge, dependent Version and fact without waking on %s",
    (scenario, message) => {
      expect(run(scenario)).toEqual({
        result: { kind: "Failed", stage: "write", message },
        wakes: 0,
        reopened: {
          marker: { generation: 2, seq: 2 },
          value: { tasks: [a1, b1], edges: [], history: [] },
        },
      });
    },
  );

  it.each([
    [
      "remove-zero-rows",
      "write",
      "Dependency projection did not change one row",
    ],
    ["refusal-commit-failure", "refusal", "FOREIGN KEY constraint failed"],
  ])(
    "preserves the accepted edge and emits no wake on %s",
    (scenario, stage, message) => {
      expect(run(scenario)).toEqual({
        result: { kind: "Failed", stage, message },
        wakes: 0,
        reopened: cutWithEdge,
      });
    },
  );

  it("guards all Dependency writes and enforces composite Profile foreign keys", () => {
    expect(run("guards")).toEqual({
      insert: "domain writes only",
      update: "domain writes only",
      delete: "domain writes only",
      dependent: "FOREIGN KEY constraint failed",
      blocker: "FOREIGN KEY constraint failed",
      self: "CHECK constraint failed: dependent_id <> blocker_id",
      remaining: [edge],
    });
  });

  it("preserves populated v2 storage and its legacy History through an additive reopen", () => {
    const seed = (id: string, seq: number) => ({
      seq,
      actor: "seed caller",
      profile: "work",
      entity_version: 1,
      from_version: null,
      to_version: 1,
      outcome: "committed",
      reason: null,
      event: {
        entity_version: 1,
        occurred_at: createdAt,
        kind: "TaskCreated",
        task: {
          ...task,
          id,
          title: `Task ${id}`,
          entity_version: 1,
          row_version: 1,
        },
        series: null,
        project: null,
        tags: [],
      },
    });
    const history = [seed("A", 1), seed("B", 2)];
    expect(run("migration")).toEqual({
      initialHistory: {
        marker: { generation: 2, seq: 2 },
        value: { tasks: [a1, b1], edges: [], history },
      },
      result: {
        kind: "Committed",
        outcome: "added",
        seq: 3,
        task: currentB,
        ...endpoints,
        ...fromTo,
        generated_at: occurredAt,
        wake: "not_requested",
        warnings: [],
      },
      reopened: {
        marker: { generation: 2, seq: 3 },
        value: {
          tasks: [a1, b2],
          edges: [edge],
          history: [...history, addition],
        },
      },
      schema: {
        identity: { application_id: 1414480975 },
        version: { user_version: 10 },
        profiles: [{ id: "personal" }, { id: "work" }],
        mode: { journal_mode: "wal" },
        indexes: [
          { name: "sqlite_autoindex_task_dependencies_1", unique: 1 },
          { name: "task_dependencies_blocker", unique: 0 },
        ],
      },
    });
  });
});
