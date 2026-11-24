import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const binary = process.env.TODO_POINT_READ_TEST_BINARY;
const isolation = process.env.TODO_POINT_READ_TEST_ISOLATION;

const relationship = (task_id: string, ...sequences: number[]) =>
  sequences.map((seq) => ({ profile: "work", task_id, seq }));
const twoTasks = [...relationship("A", 1), ...relationship("B", 2)];

const readSpan = (
  operation: "tasks.show" | "history",
  stage: "database" | "task_materialization" | "history_decode",
  outcome = "completed",
) => ({ operation, stage, outcome, statement: "store.read", valid: true });

const showSpans = [
  readSpan("tasks.show", "database"),
  readSpan("tasks.show", "task_materialization"),
];
const historySpans = [
  readSpan("history", "database"),
  readSpan("history", "history_decode"),
];
const seq = (...sequences: number[]) => sequences.map((seq) => ({ seq }));

describe.skipIf(!binary || !isolation)("packaged Store point reads", () => {
  let scratch: ReturnType<typeof createScratchDirectory>;

  beforeEach(() => {
    scratch = createScratchDirectory("todo-m25a-test-");
  });
  afterEach(() => scratch.remove());

  function run(scenario: string): unknown {
    if (!binary || !isolation)
      throw new Error("Missing packaged runtime or isolation profile");
    const result = spawnSync(
      "/usr/bin/sandbox-exec",
      ["-f", isolation, binary, scenario, join(scratch.path, "todo.sqlite")],
      { encoding: "utf8", timeout: 50_000 },
    );
    expect(result.status, result.error?.message ?? result.stderr).toBe(0);
    return JSON.parse(result.stdout);
  }

  it("uses exact scoped visible Tasks and the Profile's edge trigger for Show", {
    timeout: 60_000,
  }, () => {
    const result = run("show");
    expect(result).toMatchObject({
      data: {
        marker: { generation: 1, seq: 1 },
        value: {
          diamond: {
            id: "A",
            version: 1,
            depends_on: ["B", "C", "K"],
            blocks: ["Z"],
            ready: false,
            blocked: true,
            remaining_energy: { energy: 8, unweighted: 1 },
          },
          closed: {
            id: "J",
            depends_on: [],
            blocks: ["L"],
            ready: false,
            blocked: false,
            remaining_energy: { energy: 0, unweighted: 0 },
          },
          isolated: {
            id: "I",
            energy: null,
            depends_on: [],
            blocks: [],
            ready: true,
            blocked: false,
            remaining_energy: { energy: 0, unweighted: 1 },
          },
          prefix: null,
          wrongCase: null,
          wrongScope: null,
          deleted: null,
          absent: null,
          history: [],
        },
      },
      defaultResult: { value: { id: "home", energy: null, version: 1 } },
    });
    const shape = Schema.Record(Schema.String, Schema.Unknown);
    const decoded = Schema.decodeUnknownSync(
      Schema.Struct({
        data: Schema.Struct({ value: Schema.Struct({ diamond: shape }) }),
        defaultResult: Schema.Struct({ value: shape }),
      }),
    )(result);
    expect(decoded.defaultResult.value).not.toHaveProperty("depends_on");
    expect(decoded.defaultResult.value).not.toHaveProperty("remaining_energy");
    expect(decoded.data.value.diamond).not.toHaveProperty("search_matches");
    expect(decoded.data.value.diamond).not.toHaveProperty("entity_version");
    expect(decoded.data.value.diamond).not.toHaveProperty("row_version");
  });

  it("observes completed, missing and failed work and isolates each cut's observer", {
    timeout: 60_000,
  }, () => {
    expect(run("show")).toMatchObject({
      defaultTrace: showSpans,
      outer: [
        ...showSpans,
        ...showSpans,
        ...showSpans,
        ...Array.from({ length: 5 }, () => readSpan("tasks.show", "database")),
        ...historySpans,
      ],
      nested: [{ stage: "wal.queue", outcome: "failed" }],
      nestedDenial: "Error: SQLite reader is already leased",
      nestedObserverResult: { id: "home" },
      nestedObserverCalls: 0,
      errors: [
        expect.stringContaining('["payload"]["title"]'),
        expect.stringContaining('["event"]'),
      ],
      failed: [
        readSpan("tasks.show", "database", "failed"),
        readSpan("history", "database"),
        readSpan("history", "history_decode", "failed"),
      ],
    });
  });

  it("carries the persisted History codec's treatment of legacy event annotations", {
    timeout: 60_000,
  }, () => {
    const instant = "2026-11-21T11:23:14Z";
    expect(run("legacy-annotation")).toEqual({
      marker: { generation: 1, seq: 2 },
      value: {
        A: [
          {
            seq: 1,
            actor: "point-read fixture",
            actor_kind: "unknown",
            profile: "work",
            from_version: null,
            to_version: null,
            outcome: "committed",
            reason: null,
            event: {
              entity_version: 1,
              occurred_at: instant,
              kind: "ReminderFired",
              task_id: "A",
              due_at: instant,
              task_version: 2,
              title: "Historical reminder",
            },
          },
        ],
      },
    });
  });

  it("backfills twice, relinks Purged History, and rebuilds identical keys and History at each cut", {
    timeout: 60_000,
  }, () => {
    const before = [
      ...relationship("A", 1, 3, 4, 5),
      ...relationship("B", 2, 3, 4, 5),
    ];
    const after = [
      ...relationship("A", 1, 3, 4, 5),
      ...relationship("B", 2, 3, 5),
    ];
    const result = run("purge");
    const keySet = Schema.Array(
      Schema.Struct({
        profile: Schema.String,
        task_id: Schema.String,
        seq: Schema.Int,
      }),
    );
    const decoded = Schema.decodeUnknownSync(
      Schema.Struct({
        beforeKeys: keySet,
        migratedTwice: keySet,
        preRebuiltKeys: keySet,
        afterKeys: keySet,
        postRebuiltKeys: keySet,
        pre: Schema.Unknown,
        post: Schema.Unknown,
        preRebuilt: Schema.Unknown,
        postRebuilt: Schema.Unknown,
      }),
    )(result);
    expect(decoded.beforeKeys).toEqual(before);
    expect(decoded.migratedTwice).toEqual(before);
    expect(decoded.preRebuiltKeys).toEqual(before);
    expect(decoded.afterKeys).toEqual(after);
    expect(decoded.postRebuiltKeys).toEqual(after);
    expect(decoded.pre).toEqual(decoded.preRebuilt);
    expect(decoded.post).toEqual(decoded.postRebuilt);

    const originalAttempt = {
      seq: 4,
      outcome: "rejected",
      event: {
        kind: "TaskAttemptRejected",
        violations: [
          {
            received: {
              profile_id: "work",
              dependent_id: "A",
              blocker_id: "B",
              ignored: "Attempt payload erased by Purge",
            },
          },
        ],
      },
    };
    expect(result).toMatchObject({
      version: { user_version: 10 },
      pre: {
        A: [
          {
            seq: 1,
            event: {
              task: {
                title: "Title erased by Purge",
                description: "Description erased by Purge",
                entity_version: 1,
                row_version: 1,
              },
            },
          },
          { seq: 3 },
          originalAttempt,
          { seq: 5 },
        ],
        B: [{ seq: 2 }, { seq: 3 }, originalAttempt, { seq: 5 }],
        unknown: [],
      },
      post: {
        A: [
          { seq: 1 },
          { seq: 3 },
          {
            seq: 4,
            outcome: "rejected",
            event: {
              kind: "TaskHistoryRedacted",
              original_kind: "TaskAttemptRejected",
              attempted_kind: "DependencyAdded",
              task_ids: ["A"],
            },
          },
          { seq: 5 },
        ],
        B: [{ seq: 2 }, { seq: 3 }, { seq: 5 }],
        unknown: [],
      },
    });
    const postText = JSON.stringify(decoded.post);
    expect(postText).not.toContain("Title erased by Purge");
    expect(postText).not.toContain("Description erased by Purge");
    expect(postText).not.toContain("Attempt payload erased by Purge");
    expect(postText).not.toContain('"received"');
  });

  it("keeps the Operation log and History projection guarded and seeks both indexes", {
    timeout: 60_000,
  }, () => {
    expect(run("purge")).toMatchObject({
      guards: [
        "SQLiteError: domain writes only",
        "SQLiteError: domain writes only",
        "SQLiteError: domain writes only",
        "SQLiteError: op_log is append-only",
        "SQLiteError: op_log is append-only",
        "SQLiteError: domain writes only",
      ],
      plan: [
        { detail: "SEARCH key USING PRIMARY KEY (profile=? AND task_id=?)" },
        { detail: "SEARCH op USING INTEGER PRIMARY KEY (rowid=?)" },
      ],
    });
  });

  it("admits only redaction-shaped History updates when the Purge guard is enabled", {
    timeout: 60_000,
  }, () => {
    expect(run("purge-guard")).toEqual({
      accepted: {
        changes: 1,
        kind: "TaskHistoryRedacted",
        original_kind: "TaskCreated",
      },
      refused: {
        seq: "SQLiteError: op_log is append-only",
        actor: "SQLiteError: op_log is append-only",
        actor_kind: "SQLiteError: op_log is append-only",
        actor_label: "SQLiteError: op_log is append-only",
        profile: "SQLiteError: op_log is append-only",
        outcome: "SQLiteError: op_log is append-only",
        reason: "SQLiteError: op_log is append-only",
        from_version: "SQLiteError: op_log is append-only",
        to_version: "SQLiteError: op_log is append-only",
        occurred_at: "SQLiteError: op_log is append-only",
        original_kind: "SQLiteError: op_log is append-only",
      },
    });
  });

  it("keeps the legacy Series of the surviving origin Task when it purges one of its occurrences", {
    timeout: 60_000,
  }, () => {
    expect(run("purge-legacy-series")).toEqual({
      before: [{ id: "legacy-series:origin" }],
      changed: true,
      after: [{ id: "legacy-series:origin" }],
      purged: [{ id: "occurrence" }],
      tasks: [{ id: "origin" }],
      events: [
        { seq: 1, kind: "TaskCreated", series: "legacy-series:origin" },
        { seq: 2, kind: "TaskHistoryRedacted", series: null },
      ],
    });
  });

  it("indexes mixed imported events with literal relevance and no duplicate or foreign keys", {
    timeout: 60_000,
  }, () => {
    const result = Schema.decodeUnknownSync(
      Schema.Struct({
        cases: Schema.Int,
        generated: Schema.Unknown,
        expected: Schema.Unknown,
        rebuilt: Schema.Unknown,
        history: Schema.Unknown,
        rebuiltHistory: Schema.Unknown,
      }),
    )(run("mixed"));
    expect(result.cases).toBe(37);
    expect(result.generated).toEqual(result.expected);
    expect(result.rebuilt).toEqual(result.expected);
    expect(result.history).toEqual(result.rebuiltHistory);
    expect(result.history).toEqual([
      expect.objectContaining({
        "different-field": [],
        "not-linked": [],
        7: [],
      }),
      expect.objectContaining({
        "different-field": [],
        "not-linked": [],
        7: [],
      }),
    ]);
  });

  it("rolls back the refused operation and its first key when the second key fails", {
    timeout: 60_000,
  }, () => {
    expect(run("refusal")).toMatchObject({
      failed: {
        kind: "Failed",
        stage: "refusal",
        cause: "SQLiteError: second History key failed",
      },
      afterFailure: twoTasks,
      failedEvent: seq(1, 2),
      accepted: {
        result: { kind: "Conflict", seq: 3, latest: { id: "A", version: 1 } },
        history: {
          marker: { generation: 1, seq: 3 },
          value: {
            A: [{ seq: 1 }, { seq: 3, outcome: "rejected" }],
            B: [{ seq: 2 }, { seq: 3, outcome: "rejected" }],
          },
        },
      },
      afterSuccess: [...relationship("A", 1, 3), ...relationship("B", 2, 3)],
    });
  });

  it("leaves no refused log row or key when WAL pressure blocks refusal persistence", {
    timeout: 60_000,
  }, () => {
    expect(run("pressure")).toEqual({
      result: {
        kind: "Failed",
        stage: "refusal",
        cause: "Error: SQLite WAL reached the 1-byte admission limit",
      },
      pressure: true,
      log: seq(1, 2),
      keys: twoTasks,
    });
  });
});
