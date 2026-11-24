import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import { Instant, ProfileId, Recurrence, TaskId, Version } from "@todo/domain";
import { Schema } from "effect";
import { createRefusalDatabase, v } from "./refusal-database.ts";

const profile = ProfileId.make("refusals");
const actor = "d63053747c3d6c183711f2d7128d98aa";
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

const t0 = Instant.make("2026-11-21T16:20:53.500Z");
const tDone = Instant.make("2026-11-21T16:20:53.600Z");
const tStaleComplete = Instant.make("2026-11-21T16:20:53.825Z");
const tStaleCancel = Instant.make("2026-11-21T16:20:53.912Z");
const tStaleReopen = Instant.make("2026-11-21T16:20:54.001Z");
const tOpenReopen = Instant.make("2026-11-21T16:20:54.087Z");

const recurrence = Schema.decodeUnknownSync(Recurrence)({
  dtstart: { kind: "date", date: "2026-11-21" },
  rrule: "FREQ=DAILY;COUNT=3",
  exdate: [],
});

describe("Classes 3 & 4 transition refusal outcomes", () => {
  let env: ReturnType<typeof createRefusalDatabase>;

  beforeEach(() => {
    env = createRefusalDatabase(["work", "personal", "refusals"]);
  });

  afterEach(() => {
    env.close();
  });

  it("matches exact c15 literals for stale Reopen, open Reopen, stale Complete, and stale Cancel without changing accepted state", () => {
    const id = TaskId.make("2cea538d-4365-44f9-abab-e83ed780c8b1");
    const created = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: t0,
      command: { kind: "CreateTask", id, title: "Target" },
    });
    expect(created.kind).toBe("Committed");

    const completed = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tDone,
      command: {
        kind: "TransitionTask",
        id,
        expectedVersion: v(1),
        action: "complete",
      },
    });
    expect(completed.kind).toBe("Committed");

    const stateBefore = env.snapshotState();
    const feedBefore = env.readCommittedFeed(profile);
    expect(feedBefore.entries).toHaveLength(2);

    const staleComplete = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tStaleComplete,
      command: {
        kind: "TransitionTask",
        id,
        expectedVersion: v(1),
        action: "complete",
      },
    });
    expect(staleComplete).toMatchObject({ kind: "Conflict", seq: 3 });

    const staleCancel = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tStaleCancel,
      command: {
        kind: "TransitionTask",
        id,
        expectedVersion: v(1),
        action: "cancel",
      },
    });
    expect(staleCancel).toMatchObject({ kind: "Conflict", seq: 4 });

    const staleReopen = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tStaleReopen,
      command: {
        kind: "TransitionTask",
        id,
        expectedVersion: v(1),
        action: "reopen",
      },
    });
    expect(staleReopen).toMatchObject({ kind: "Conflict", seq: 5 });

    const reopened = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: Instant.make("2026-11-21T16:20:54.050Z"),
      command: {
        kind: "TransitionTask",
        id,
        expectedVersion: v(2),
        action: "reopen",
      },
    });
    expect(reopened.kind).toBe("Committed");

    const openReopen = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tOpenReopen,
      command: {
        kind: "TransitionTask",
        id,
        expectedVersion: v(3),
        action: "reopen",
      },
    });
    expect(openReopen).toEqual({
      kind: "Refused",
      seq: 7,
      reason: "validation",
    });

    const history = env.readHistory(profile, id);
    const seq3 = history.find((entry) => entry.seq === 3);
    const seq4 = history.find((entry) => entry.seq === 4);
    const seq5 = history.find((entry) => entry.seq === 5);
    const seq7 = history.find((entry) => entry.seq === 7);

    // Exact 9-key literal check for stale Complete & Cancel (docs/units/M7-9.md:51-52).
    expect(seq3?.event).toEqual({
      kind: "TaskAttemptRejected",
      entity_version: 1,
      occurred_at: tStaleComplete,
      attempted_kind: "TaskCompleted",
      task_id: id,
      violations: [
        {
          field: "event",
          code: "conflict",
          received: {
            actor,
            profile,
            task_id: id,
            from_version: 1,
            action: "complete",
            occurred_at: tStaleComplete,
            next_task_id: expect.stringMatching(uuidPattern),
            next_occurrence_id: expect.stringMatching(uuidPattern),
            kind: "TaskCompleted",
          },
        },
      ],
    });
    const received3 =
      seq3?.event.kind === "TaskAttemptRejected"
        ? (seq3.event.violations[0]?.received as Record<string, unknown>)
        : undefined;
    expect(Object.keys(received3 ?? {})).toEqual([
      "actor",
      "profile",
      "task_id",
      "from_version",
      "action",
      "occurred_at",
      "next_task_id",
      "next_occurrence_id",
      "kind",
    ]);

    expect(seq4?.event).toEqual({
      kind: "TaskAttemptRejected",
      entity_version: 1,
      occurred_at: tStaleCancel,
      attempted_kind: "TaskCancelled",
      task_id: id,
      violations: [
        {
          field: "event",
          code: "conflict",
          received: {
            actor,
            profile,
            task_id: id,
            from_version: 1,
            action: "cancel",
            occurred_at: tStaleCancel,
            next_task_id: expect.stringMatching(uuidPattern),
            next_occurrence_id: expect.stringMatching(uuidPattern),
            kind: "TaskCancelled",
          },
        },
      ],
    });

    // Exact 5-key literal check for stale & already-open Reopen (docs/units/M7-9.md:42-43).
    expect(seq5?.event).toEqual({
      kind: "TaskAttemptRejected",
      entity_version: 1,
      occurred_at: tStaleReopen,
      attempted_kind: "TaskReopened",
      task_id: id,
      violations: [
        {
          field: "event",
          code: "conflict",
          received: {
            kind: "TaskReopened",
            occurred_at: tStaleReopen,
            task_id: id,
            from_version: 1,
            changes: {},
          },
        },
      ],
    });
    expect(seq7?.event).toEqual({
      kind: "TaskAttemptRejected",
      entity_version: 1,
      occurred_at: tOpenReopen,
      attempted_kind: "TaskReopened",
      task_id: id,
      violations: [
        {
          field: "event",
          code: "validation",
          received: {
            kind: "TaskReopened",
            occurred_at: tOpenReopen,
            task_id: id,
            from_version: 3,
            changes: {},
          },
        },
      ],
    });

    // After only the accepted reopen (seq 6), accepted feed only contains committed entries.
    const feedAfter = env.readCommittedFeed(profile);
    expect(feedAfter.entries.map((entry) => entry.seq)).toEqual([1, 2, 6]);
    expect(stateBefore.generation).toBe(1);
  });

  it("records 9-key FinishAttempt on closed complete/cancel validation and SkipOccurrence series-miss vs live-series validation", () => {
    const task = TaskId.make("task-done");
    const nonSeries = TaskId.make("task-plain");
    const seriesTask = TaskId.make("task-series");

    expect(
      env.runTaskCommand({
        actor,
        profile,
        generation: 1,
        occurredAt: t0,
        command: { kind: "CreateTask", id: task, title: "Done task" },
      }).kind,
    ).toBe("Committed");
    expect(
      env.runTaskCommand({
        actor,
        profile,
        generation: 1,
        occurredAt: tDone,
        command: {
          kind: "TransitionTask",
          id: task,
          expectedVersion: v(1),
          action: "complete",
        },
      }).kind,
    ).toBe("Committed");

    const alreadyDone = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tStaleComplete,
      command: {
        kind: "TransitionTask",
        id: task,
        expectedVersion: v(2),
        action: "complete",
      },
    });
    expect(alreadyDone).toEqual({
      kind: "Refused",
      seq: 3,
      reason: "validation",
    });

    const alreadyDoneCancel = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tStaleCancel,
      command: {
        kind: "TransitionTask",
        id: task,
        expectedVersion: v(2),
        action: "cancel",
      },
    });
    expect(alreadyDoneCancel).toEqual({
      kind: "Refused",
      seq: 4,
      reason: "validation",
    });

    expect(
      env.runTaskCommand({
        actor,
        profile,
        generation: 1,
        occurredAt: t0,
        command: { kind: "CreateTask", id: nonSeries, title: "Plain" },
      }).kind,
    ).toBe("Committed");
    const skipMissingSeries = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tStaleCancel,
      command: {
        kind: "SkipOccurrence",
        id: nonSeries,
        expectedVersion: v(1),
      },
    });
    expect(skipMissingSeries).toEqual({
      kind: "Refused",
      seq: 6,
      reason: "validation",
    });

    expect(
      env.runTaskCommand({
        actor,
        profile,
        generation: 1,
        occurredAt: t0,
        command: {
          kind: "CreateSeries",
          id: seriesTask,
          title: "Recurring",
          recurrence,
        },
      }).kind,
    ).toBe("Committed");
    expect(
      env.runTaskCommand({
        actor,
        profile,
        generation: 1,
        occurredAt: tDone,
        command: {
          kind: "TransitionTask",
          id: seriesTask,
          expectedVersion: v(1),
          action: "complete",
        },
      }).kind,
    ).toBe("Committed");
    const skipLiveSeriesDone = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tStaleCancel,
      command: {
        kind: "SkipOccurrence",
        id: seriesTask,
        expectedVersion: v(2),
      },
    });
    expect(skipLiveSeriesDone).toEqual({
      kind: "Refused",
      seq: 9,
      reason: "validation",
    });

    const seq3 = env
      .readHistory(profile, task)
      .find((entry) => entry.seq === 3);
    const seq4 = env
      .readHistory(profile, task)
      .find((entry) => entry.seq === 4);
    expect(seq3?.event).toMatchObject({
      kind: "TaskAttemptRejected",
      attempted_kind: "TaskCompleted",
      violations: [
        {
          code: "validation",
          received: {
            actor,
            profile,
            task_id: task,
            from_version: 2,
            action: "complete",
            occurred_at: tStaleComplete,
            next_task_id: expect.stringMatching(uuidPattern),
            next_occurrence_id: expect.stringMatching(uuidPattern),
            kind: "TaskCompleted",
          },
        },
      ],
    });
    expect(seq4?.event).toMatchObject({
      kind: "TaskAttemptRejected",
      attempted_kind: "TaskCancelled",
      violations: [
        {
          code: "validation",
          received: {
            actor,
            profile,
            task_id: task,
            from_version: 2,
            action: "cancel",
            occurred_at: tStaleCancel,
            next_task_id: expect.stringMatching(uuidPattern),
            next_occurrence_id: expect.stringMatching(uuidPattern),
            kind: "TaskCancelled",
          },
        },
      ],
    });

    const seq6 = env
      .readHistory(profile, nonSeries)
      .find((entry) => entry.seq === 6);
    expect(seq6?.event).toEqual({
      kind: "TaskAttemptRejected",
      entity_version: 1,
      occurred_at: tStaleCancel,
      attempted_kind: "TaskCancelled",
      task_id: nonSeries,
      violations: [
        {
          field: "event",
          code: "validation",
          received: {
            kind: "TaskCancelled",
            task_id: nonSeries,
            occurred_at: tStaleCancel,
          },
        },
      ],
    });

    const seq9 = env
      .readHistory(profile, seriesTask)
      .find((entry) => entry.seq === 9);
    expect(seq9?.event).toMatchObject({
      kind: "TaskAttemptRejected",
      attempted_kind: "TaskCancelled",
      violations: [
        {
          code: "validation",
          received: {
            actor,
            profile,
            task_id: seriesTask,
            from_version: 2,
            action: "cancel",
            occurred_at: tStaleCancel,
            next_task_id: expect.stringMatching(uuidPattern),
            next_occurrence_id: expect.stringMatching(uuidPattern),
            kind: "TaskCancelled",
          },
        },
      ],
    });
  });

  it("records full TransitionEvent and details witness for non-recurring and recurring blocked / blocks_done_task refusals and keeps History & SSE invariant", () => {
    const blocker = TaskId.make("blocker");
    const dependent = TaskId.make("dependent");
    const recBlocker = TaskId.make("rec-blocker");
    const recDependent = TaskId.make("rec-dependent");

    for (const [id, title] of [
      [blocker, "Blocker"],
      [dependent, "Dependent"],
    ] as const) {
      expect(
        env.runTaskCommand({
          actor,
          profile,
          generation: 1,
          occurredAt: t0,
          command: { kind: "CreateTask", id, title },
        }).kind,
      ).toBe("Committed");
    }
    expect(
      env.runTaskCommand({
        actor,
        profile,
        generation: 1,
        occurredAt: t0,
        command: {
          kind: "AddDependency",
          dependent_id: dependent,
          blocker_id: blocker,
          expectedVersion: Version.make(1),
        },
      }).kind,
    ).toBe("Committed");

    const beforeBlocked = env.snapshotState();
    const beforeFeed = env.readCommittedFeed(profile);
    const blockedRefusal = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tDone,
      command: {
        kind: "TransitionTask",
        id: dependent,
        expectedVersion: v(2),
        action: "complete",
      },
    });
    expect(blockedRefusal).toMatchObject({
      kind: "Refused",
      reason: "blocked",
    });
    expect(env.snapshotState()).toEqual(beforeBlocked);
    expect(env.readCommittedFeed(profile).entries).toEqual(beforeFeed.entries);

    const blockedRow = env
      .readHistory(profile, dependent)
      .find((entry) => entry.reason === "blocked");
    expect(blockedRow?.event).toMatchObject({
      kind: "TaskAttemptRejected",
      attempted_kind: "TaskCompleted",
      task_id: dependent,
      details: {
        truncated: false,
        witness: { code: "blocked" },
      },
      violations: [
        {
          code: "blocked",
          received: {
            kind: "TaskCompleted",
            entity_version: 1,
            occurred_at: tDone,
            before: { id: dependent, status: "open", row_version: 2 },
            after: { id: dependent, status: "done", row_version: 3 },
            next_occurrences: [],
          },
        },
      ],
    });

    // Cancel blocker, complete dependent, then refuse reopen of blocker (blocks_done_task, non-recurring).
    expect(
      env.runTaskCommand({
        actor,
        profile,
        generation: 1,
        occurredAt: Instant.make("2026-11-21T16:20:53.700Z"),
        command: {
          kind: "TransitionTask",
          id: blocker,
          expectedVersion: v(1),
          action: "cancel",
        },
      }).kind,
    ).toBe("Committed");
    expect(
      env.runTaskCommand({
        actor,
        profile,
        generation: 1,
        occurredAt: Instant.make("2026-11-21T16:20:53.750Z"),
        command: {
          kind: "TransitionTask",
          id: dependent,
          expectedVersion: v(2),
          action: "complete",
        },
      }).kind,
    ).toBe("Committed");

    const beforeReopen = env.snapshotState();
    const beforeReopenFeed = env.readCommittedFeed(profile);
    const reopenRefusal = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tStaleReopen,
      command: {
        kind: "TransitionTask",
        id: blocker,
        expectedVersion: v(2),
        action: "reopen",
      },
    });
    expect(reopenRefusal).toMatchObject({
      kind: "Refused",
      reason: "blocks_done_task",
    });
    expect(env.snapshotState()).toEqual(beforeReopen);
    expect(env.readCommittedFeed(profile).entries).toEqual(
      beforeReopenFeed.entries,
    );

    const blocksDoneRow = env
      .readHistory(profile, blocker)
      .find((entry) => entry.reason === "blocks_done_task");
    expect(blocksDoneRow?.event).toMatchObject({
      kind: "TaskAttemptRejected",
      attempted_kind: "TaskReopened",
      task_id: blocker,
      details: {
        truncated: false,
        witness: { code: "blocks_done_task" },
      },
      violations: [
        {
          code: "blocks_done_task",
          received: {
            kind: "TaskReopened",
            entity_version: 1,
            occurred_at: tStaleReopen,
            before: { id: blocker, status: "cancelled", row_version: 2 },
            after: { id: blocker, status: "open", row_version: 3 },
          },
        },
      ],
    });

    // Recurring series dependency refusal also preserves next_occurrences & full TransitionEvent.
    for (const [id, title] of [
      [recBlocker, "Rec blocker"],
      [recDependent, "Rec dependent"],
    ] as const) {
      expect(
        env.runTaskCommand({
          actor,
          profile,
          generation: 1,
          occurredAt: t0,
          command: { kind: "CreateSeries", id, title, recurrence },
        }).kind,
      ).toBe("Committed");
    }
    expect(
      env.runTaskCommand({
        actor,
        profile,
        generation: 1,
        occurredAt: t0,
        command: {
          kind: "AddDependency",
          dependent_id: recDependent,
          blocker_id: recBlocker,
          expectedVersion: v(1),
        },
      }).kind,
    ).toBe("Committed");
    const recBlocked = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tDone,
      command: {
        kind: "TransitionTask",
        id: recDependent,
        expectedVersion: v(2),
        action: "complete",
      },
    });
    expect(recBlocked).toMatchObject({ kind: "Refused", reason: "blocked" });
    const recRow = env
      .readHistory(profile, recDependent)
      .find((entry) => entry.reason === "blocked");
    expect(recRow?.event).toMatchObject({
      kind: "TaskAttemptRejected",
      attempted_kind: "TaskCompleted",
      details: { truncated: false, witness: { code: "blocked" } },
      violations: [
        {
          code: "blocked",
          received: {
            kind: "TaskCompleted",
            entity_version: 1,
            occurred_at: tDone,
            before: { id: recDependent, row_version: 2 },
            after: { id: recDependent, status: "done", row_version: 3 },
            next_occurrences: [{ status: "open", row_version: 1 }],
          },
        },
      ],
    });

    // ADR-0019 stale_generation stays redacted & preserves generation.
    env.bumpGeneration(2);
    const staleGen = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tStaleComplete,
      command: {
        kind: "TransitionTask",
        id: recBlocker,
        expectedVersion: v(1),
        action: "complete",
      },
    });
    expect(staleGen).toMatchObject({
      kind: "Refused",
      reason: "stale_generation",
    });
    const staleEntry = env.readAllOpLog().at(-1);
    expect(staleEntry).toMatchObject({
      outcome: "rejected",
      reason: "stale_generation",
      from_version: null,
      to_version: null,
      event: {
        kind: "TaskAttemptRejected",
        task_id: null,
        violations: [{ received: null, code: "stale_generation" }],
      },
    });
  });
});
