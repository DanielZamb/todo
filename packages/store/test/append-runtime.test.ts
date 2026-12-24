import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const binary = process.env.TODO_APPEND_TEST_BINARY;
const profile = process.env.TODO_APPEND_TEST_ISOLATION;
const baseTask = {
  id: "task-1",
  profile_id: "work",
  title: "Write the store",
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
  created_at: "2026-11-21T09:04:18Z",
  updated_at: "2026-11-21T09:04:18Z",
  completed_at: null,
  deleted_at: null,
};
const row = {
  id: "task-1",
  profile_id: "work",
  title: "Write the store",
  version: 1,
};
const editedAt = "2026-11-21T09:08:39Z";
const latest = {
  ...baseTask,
  title: "Ship the store",
  version: 2,
  updated_at: editedAt,
};
const before = { ...baseTask, entity_version: 1, row_version: 1 };
const after = {
  ...before,
  title: "Ship the store",
  row_version: 2,
  updated_at: editedAt,
};
const committed = {
  kind: "Committed",
  seq: 1,
  task: { ...baseTask, version: 1 },
  wake: "delivered",
};
const time = { entity_version: 1, occurred_at: "2026-11-21T09:04:18Z" };
const created = {
  ...time,
  kind: "TaskCreated",
  task: before,
  series: null,
  project: null,
  tags: [],
};
const edited = {
  ...time,
  kind: "TaskEdited",
  occurred_at: editedAt,
  before,
  after,
  series_before: null,
  series_after: null,
  project_before: null,
  project_after: null,
  tags_before: [],
  tags_after: [],
};
const firstEntry = {
  seq: 1,
  actor: "first caller",
  profile: "work",
  entity_version: 1,
  event: created,
  from_version: null,
  to_version: 1,
  outcome: "committed",
  reason: null,
};
const secondEntry = {
  seq: 2,
  actor: "Ship the store",
  profile: "work",
  entity_version: 1,
  event: edited,
  from_version: 1,
  to_version: 2,
  outcome: "committed",
  reason: null,
};
const conflictEntry = {
  seq: 3,
  actor: "Rewrite the store",
  profile: "work",
  entity_version: 1,
  event: {
    ...time,
    kind: "TaskAttemptRejected",
    attempted_kind: "TaskEdited",
    occurred_at: editedAt,
    task_id: "task-1",
    violations: [
      {
        field: "event",
        code: "conflict",
        received: {
          kind: "TaskEdited",
          task_id: "task-1",
          from_version: 1,
          occurred_at: editedAt,
          changes: { title: "Rewrite the store" },
        },
      },
    ],
  },
  from_version: 1,
  to_version: null,
  outcome: "rejected",
  reason: "conflict",
};
const prior = {
  marker: { generation: 1, seq: 1 },
  value: { tasks: [row], history: [firstEntry] },
};
const outcome = (stage: string, state = "completed") =>
  expect.objectContaining({
    stage,
    outcome: state,
    decoded: true,
    start_ms: expect.any(Number),
    duration_ms: expect.any(Number),
  });

describe.skipIf(!binary || !profile)("packaged Task Append", () => {
  let scratch: ReturnType<typeof createScratchDirectory>;
  beforeEach(() => {
    scratch = createScratchDirectory("todo-m2-3-append-case-");
  });
  afterEach(() => {
    scratch?.remove();
  });

  function run(scenario: string): unknown {
    if (!profile || !binary)
      throw new Error(
        "Packaged Append proof requires the binary and isolation profile",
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
    if (process.env.TODO_APPEND_TEST_VERBOSE)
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

  it("assigns literal Versions and records one durable Conflict for concurrent proposals", () => {
    const result = run("proposals");
    const atTwo = {
      marker: { generation: 1, seq: 2 },
      value: {
        tasks: [{ ...row, version: 2, title: "Ship the store" }],
        history: [firstEntry, secondEntry],
      },
    };
    expect(result).toEqual({
      engine: {
        version: "3.54.1",
        sourceId:
          "2026-10-16 14:45:20 555e07ef33f69a0957d24d8e555b702464a131d6f1607f4c3c1e4551e8e6ca76",
      },
      spans: expect.any(Array),
      created: committed,
      first: { generation: 1, seq: 1 },
      second: { generation: 1, seq: 1 },
      proposals: [
        { kind: "Committed", seq: 2, task: latest, wake: "delivered" },
        { kind: "Conflict", seq: 3, latest },
      ],
      cuts: [prior, atTwo],
      reopened: {
        marker: { generation: 1, seq: 3 },
        value: {
          tasks: atTwo.value.tasks,
          history: [firstEntry, secondEntry, conflictEntry],
        },
      },
    });
  });

  it("observes domain, projection and Writer phases including refusal rollback", () => {
    expect(run("proposals")).toMatchObject({
      spans: [
        outcome("wal.queue"),
        outcome("wal.begin"),
        outcome("wal.body"),
        outcome("wal.commit"),
        outcome("domain"),
        outcome("projection"),
        outcome("wal.queue"),
        outcome("wal.begin"),
        outcome("wal.body"),
        outcome("wal.commit"),
        outcome("domain"),
        outcome("projection"),
        outcome("wal.queue"),
        outcome("wal.begin"),
        outcome("wal.body", "failed"),
        outcome("wal.rollback"),
        outcome("wal.queue"),
        outcome("wal.begin"),
        outcome("wal.body"),
        outcome("wal.commit"),
        outcome("domain", "conflicted"),
      ],
    });
  });

  it("reopens stale Edit refusals with the attempted event and bounded changes", () => {
    const rejection = {
      // The caller named no credential, so the row records no kind.
      actor_kind: "unknown",
      profile: "work",
      from_version: 1,
      to_version: null,
      outcome: "rejected",
      reason: "conflict",
    };
    const event = {
      kind: "TaskAttemptRejected",
      entity_version: 1,
      occurred_at: "2026-11-21T09:08:39Z",
      attempted_kind: "TaskEdited",
      task_id: "task-1",
    };
    expect(run("stale-edit-history")).toEqual({
      attempts: [
        { kind: "Conflict", latest },
        { kind: "Conflict", latest },
      ],
      history: [
        {
          ...rejection,
          seq: 3,
          actor: "  First stale Edit  ",
          event: {
            ...event,
            violations: [
              {
                field: "event",
                code: "conflict",
                received: {
                  kind: "TaskEdited",
                  task_id: "task-1",
                  from_version: 1,
                  occurred_at: "2026-11-21T09:08:39Z",
                  changes: { title: "  First stale Edit  ", description: null },
                },
              },
            ],
          },
        },
        {
          ...rejection,
          seq: 4,
          actor: "Second stale Edit",
          event: {
            ...event,
            violations: [
              {
                field: "event",
                code: "conflict",
                received: { truncated: true, characters: 32891 },
              },
            ],
          },
        },
      ],
    });
  });

  it("refuses a stale Generation with a matching Version and stores a sanitized refusal", () => {
    const { tasks } = prior.value;
    expect(run("stale-generation")).toEqual({
      result: [{ kind: "Refused", seq: 2, reason: "stale_generation" }],
      wakes: 0,
      reopened: {
        marker: { generation: 2, seq: 2 },
        value: {
          tasks,
          history: [
            firstEntry,
            {
              seq: 2,
              actor: "stale caller",
              profile: "work",
              entity_version: 1,
              event: {
                ...time,
                kind: "TaskAttemptRejected",
                attempted_kind: "TaskEdited",
                occurred_at: editedAt,
                task_id: null,
                violations: [
                  { field: "event", received: null, code: "stale_generation" },
                ],
              },
              from_version: null,
              to_version: null,
              outcome: "rejected",
              reason: "stale_generation",
            },
          ],
        },
      },
    });
  });

  it("withholds an old Conflict if Generation changes before refusal persistence", () => {
    expect(run("generation-race")).toEqual({
      result: [
        {
          kind: "Failed",
          stage: "refusal",
          message: "Generation changed before refusal persistence",
        },
      ],
      wakes: 0,
      reopened: {
        marker: { generation: 2, seq: 2 },
        value: {
          tasks: [{ ...row, title: "Winner", version: 2 }],
          history: [
            firstEntry,
            {
              ...secondEntry,
              actor: "Winner",
              event: { ...edited, after: { ...after, title: "Winner" } },
            },
          ],
        },
      },
    });
  });

  it("rolls back the event and projection if COMMIT fails and emits no wake", () => {
    expect(run("projection-failure")).toEqual({
      result: [
        {
          kind: "Failed",
          stage: "write",
          message: "FOREIGN KEY constraint failed",
        },
      ],
      wakes: 0,
      reopened: prior,
    });
  });

  it("rejects a zero-row projection update and rolls back its resolved event", () => {
    expect(run("projection-cas")).toEqual({
      result: [
        {
          kind: "Failed",
          stage: "write",
          message: "Task projection compare-and-swap failed",
        },
      ],
      wakes: 0,
      reopened: prior,
    });
  });

  it("withholds the refusal and Conflict when the refusal COMMIT fails", () => {
    expect(run("refusal-failure")).toMatchObject({
      result: [
        {
          kind: "Failed",
          stage: "refusal",
          message: "FOREIGN KEY constraint failed",
        },
      ],
      wakes: 0,
      reopened: {
        marker: { generation: 1, seq: 2 },
        value: {
          tasks: [{ ...row, title: "Winner", version: 2 }],
          history: [firstEntry, { seq: 2, outcome: "committed", reason: null }],
        },
      },
    });
  });

  it("does not disclose latest for another Profile or an absent Task", () => {
    expect(run("scope")).toMatchObject({
      result: [
        { kind: "Refused", seq: 2, reason: "profile_mismatch" },
        { kind: "Refused", seq: 3, reason: "profile_mismatch" },
        { kind: "Conflict", seq: 4, latest: null },
      ],
      wakes: 0,
      reopened: {
        marker: { generation: 1, seq: 4 },
        value: {
          tasks: [row],
          history: [
            firstEntry,
            {
              seq: 2,
              profile: "personal",
              outcome: "rejected",
              reason: "profile_mismatch",
            },
            {
              seq: 3,
              profile: "work",
              outcome: "rejected",
              reason: "profile_mismatch",
            },
            {
              seq: 4,
              profile: "personal",
              outcome: "rejected",
              reason: "conflict",
            },
          ],
        },
      },
    });
  });

  it("sanitizes an attempt whose authorized Profile is absent", () => {
    expect(run("unknown-profile")).toMatchObject({
      result: [{ kind: "Refused", seq: 2, reason: "profile_mismatch" }],
      wakes: 0,
      reopened: {
        marker: { generation: 1, seq: 2 },
        value: {
          tasks: [row],
          history: [
            firstEntry,
            {
              profile: null,
              event: {
                task_id: null,
                violations: [{ received: null, code: "profile_mismatch" }],
              },
            },
          ],
        },
      },
    });
  });

  it("fails closed on graph fields, bounds received intent and validates plain fields", () => {
    expect(run("validation")).toMatchObject({
      result: [
        { kind: "Refused", seq: 2, reason: "validation" },
        { kind: "Refused", seq: 3, reason: "validation" },
        { kind: "Refused", seq: 4, reason: "validation" },
        {
          kind: "Failed",
          stage: "command",
          message: "Unsupported Task command",
        },
      ],
      wakes: 0,
      reopened: {
        marker: { generation: 1, seq: 4 },
        value: {
          tasks: [row],
          history: [
            firstEntry,
            {
              event: {
                task_id: "task-1",
                violations: [
                  {
                    received: { truncated: true, characters: 32916 },
                    code: "validation",
                  },
                ],
              },
            },
            { event: { task_id: null } },
            {
              event: {
                task_id: null,
                violations: [
                  {
                    received: {
                      kind: "TaskCreated",
                      occurred_at: time.occurred_at,
                      input: { title: " " },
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

  it("returns a null latest Task on a create ID collision and preserves Version 1", () => {
    expect(run("duplicate")).toMatchObject({
      result: [{ kind: "Conflict", seq: 2, latest: null }],
      wakes: 0,
      reopened: {
        marker: { generation: 1, seq: 2 },
        value: {
          tasks: [row],
          history: [
            firstEntry,
            {
              outcome: "rejected",
              reason: "conflict",
              from_version: null,
              to_version: null,
            },
          ],
        },
      },
    });
  });

  it("reports failed wake delivery with the committed Task and Version", () => {
    expect(run("wake-failure")).toMatchObject({
      result: [
        {
          kind: "Committed",
          seq: 2,
          task: {
            ...baseTask,
            title: "Saved",
            version: 2,
            updated_at: editedAt,
          },
          wake: "failed",
        },
      ],
      wakes: 1,
      reopened: {
        marker: { generation: 1, seq: 2 },
        value: {
          tasks: [{ ...row, title: "Saved", version: 2 }],
          history: [firstEntry, { outcome: "committed" }],
        },
      },
    });
  });

  it("applies supported fields and clears nullable fields in a later EditTask", () => {
    const task = {
      ...baseTask,
      title: "Edited",
      energy: 4,
      estimate_min: 25,
      priority: "P1",
      source: "agent",
      due_at: {
        kind: "instant",
        utc: time.occurred_at,
        time_zone: "America/Bogota",
      },
    };
    expect(run("fields")).toMatchObject({
      result: [
        {
          kind: "Committed",
          seq: 2,
          task: {
            ...task,
            version: 2,
            description: "Summary",
            scheduled_at: { kind: "date", date: "2026-11-21" },
          },
        },
        {
          kind: "Committed",
          seq: 3,
          task: { ...task, version: 3 },
          wake: "delivered",
        },
      ],
      wakes: 2,
    });
  });

  it("guards direct INSERT, UPDATE and DELETE on the projection", () => {
    expect(run("guards")).toEqual([
      "domain writes only",
      "domain writes only",
      "domain writes only",
    ]);
  });

  it("creates the current Store schema in an empty database", () => {
    expect(run("fresh")).toEqual({
      marker: { generation: 1, seq: 0 },
      value: [
        "attachment_cleanup",
        "credentials",
        "op_log",
        "owner",
        "profiles",
        "projects",
        "purged_tasks",
        "series",
        "sqlite_sequence",
        "store_state",
        "tags",
        "task_dependencies",
        "task_history",
        "tasks",
      ].map((name) => ({ name })),
    });
  });

  it("refuses a foreign version 2 database before changing journal mode", () => {
    expect(run("foreign-v2")).toEqual({
      rejected: "Unrecognized database schema",
      data: [{ value: "kept" }],
      version: { user_version: 2 },
      mode: { journal_mode: "delete" },
    });
  });

  it("refuses a foreign version 3 database before changing journal mode", () => {
    expect(run("foreign-v3")).toEqual({
      rejected: "Unrecognized database schema",
      data: [{ value: "kept" }],
      version: { user_version: 3 },
      mode: { journal_mode: "delete" },
    });
  });

  it("preserves existing version 1 Profile, Operation log and Generation data across migration and reopen", () => {
    expect(run("migration")).toMatchObject({
      result: {
        kind: "Committed",
        seq: 2,
        task: { ...baseTask, version: 1 },
        wake: "not_requested",
      },
      reopened: {
        marker: { generation: 7, seq: 2 },
        value: {
          tasks: [row],
          history: [
            {
              ...firstEntry,
              actor: "old caller",
              profile: "personal",
              to_version: null,
              event: { kind: "OldFact", value: "kept" },
            },
            { ...firstEntry, seq: 2 },
          ],
        },
      },
      schema: {
        identity: { application_id: 1414480975 },
        version: { user_version: 10 },
        profiles: ["personal", "work"].map((id) => ({
          id,
          name: id,
          created_at: time.occurred_at,
          updated_at: time.occurred_at,
        })),
      },
    });
  });
});
