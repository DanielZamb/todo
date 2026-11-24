import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import {
  type EditTaskCommand,
  Instant,
  inputLimits,
  ProfileId,
  ProjectId,
  Recurrence,
  TagId,
  TaskId,
} from "@todo/domain";
import { Schema } from "effect";
import { createRefusalDatabase, v } from "./refusal-database.ts";

const profile = ProfileId.make("refusals");
const actor = "audit-actor";

const tCreated = Instant.make("2026-11-21T16:20:53.560Z");
const tEdit = Instant.make("2026-11-21T16:20:54.617Z");

const recurrence = Schema.decodeUnknownSync(Recurrence)({
  dtstart: { kind: "date", date: "2026-11-21" },
  rrule: "FREQ=DAILY;COUNT=3",
  exdate: [],
});

const nextRecurrence = Schema.decodeUnknownSync(Recurrence)({
  dtstart: { kind: "date", date: "2026-11-22" },
  rrule: "FREQ=WEEKLY;COUNT=2",
  exdate: [],
});

describe("Class 5 edit and duplicate external_id refusal outcomes", () => {
  let env: ReturnType<typeof createRefusalDatabase>;

  beforeEach(() => {
    env = createRefusalDatabase(["work", "personal", "refusals"]);
  });

  afterEach(() => {
    env.close();
  });

  it("matches exact c15 13-key TaskEdited literal on external_id_conflict while keeping Tasks and SSE invariant", () => {
    const taskA = TaskId.make("task-a");
    const taskB = TaskId.make("0c721a1c-500a-454a-b18e-a00f9c715f1a");

    expect(
      env.runTaskCommand({
        actor,
        profile,
        generation: 1,
        occurredAt: tCreated,
        command: {
          kind: "CreateTask",
          id: taskA,
          title: "Audit A",
          external_id: "a",
        },
      }).kind,
    ).toBe("Committed");
    expect(
      env.runTaskCommand({
        actor,
        profile,
        generation: 1,
        occurredAt: tCreated,
        command: { kind: "CreateTask", id: taskB, title: "Audit B" },
      }).kind,
    ).toBe("Committed");

    const stateBefore = env.snapshotState();
    const feedBefore = env.readCommittedFeed(profile);
    const refusal = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tEdit,
      command: {
        kind: "EditTask",
        id: taskB,
        expectedVersion: v(1),
        changes: { external_id: "a" },
      },
    });
    expect(refusal).toEqual({
      kind: "Refused",
      seq: 3,
      reason: "external_id_conflict",
    });
    expect(env.snapshotState()).toEqual(stateBefore);
    expect(env.readCommittedFeed(profile).entries).toEqual(feedBefore.entries);

    const row = env
      .readHistory(profile, taskB)
      .find((entry) => entry.seq === 3);
    expect(row?.event).toEqual({
      kind: "TaskAttemptRejected",
      entity_version: 1,
      occurred_at: tEdit,
      attempted_kind: "TaskEdited",
      task_id: taskB,
      violations: [
        {
          field: "event",
          code: "external_id_conflict",
          received: {
            kind: "TaskEdited",
            entity_version: 1,
            occurred_at: tEdit,
            before: {
              title: "Audit B",
              description: null,
              project_id: null,
              priority: "P3",
              scheduled_at: null,
              due_at: null,
              energy: null,
              estimate_min: null,
              source: "manual",
              tags: [],
              id: taskB,
              profile_id: profile,
              entity_version: 1,
              row_version: 1,
              status: "open",
              occurrence: null,
              created_at: tCreated,
              updated_at: tCreated,
              completed_at: null,
              deleted_at: null,
            },
            after: {
              title: "Audit B",
              description: null,
              project_id: null,
              priority: "P3",
              scheduled_at: null,
              due_at: null,
              energy: null,
              estimate_min: null,
              source: "manual",
              tags: [],
              external_id: "a",
              id: taskB,
              profile_id: profile,
              entity_version: 1,
              row_version: 2,
              status: "open",
              occurrence: null,
              created_at: tCreated,
              updated_at: tEdit,
              completed_at: null,
              deleted_at: null,
            },
            series_before: null,
            series_after: null,
            project_before: null,
            project_after: null,
            tags_before: [],
            tags_after: [],
          },
        },
      ],
    });
  });

  it("records StaleEditAttempt on decode failures including oversized truncation length, and 13-key TaskEdited on metadata & tag refusals", () => {
    const id = TaskId.make("task-1");
    const editAt = Instant.make("2026-11-21T09:04:18Z");
    expect(
      env.runTaskCommand({
        actor,
        profile: ProfileId.make("work"),
        generation: 1,
        occurredAt: editAt,
        command: { kind: "CreateTask", id, title: "Target" },
      }).kind,
    ).toBe("Committed");

    // 1. Oversized decode failure matches StaleEditAttempt truncation (32,916 chars).
    const oversized = {
      kind: "EditTask",
      id,
      expectedVersion: v(1),
      changes: {
        description: "x".repeat(32_768),
        depends_on: ["missing"],
      } as unknown as EditTaskCommand["changes"],
    } as const;
    const truncatedRefusal = env.runTaskCommand({
      actor,
      profile: ProfileId.make("work"),
      generation: 1,
      occurredAt: editAt,
      command: oversized,
    });
    expect(truncatedRefusal).toEqual({
      kind: "Refused",
      seq: 2,
      reason: "validation",
    });

    // 2. Small decodeEdit failure emits full StaleEditAttempt.
    const smallInvalid = env.runTaskCommand({
      actor,
      profile: ProfileId.make("work"),
      generation: 1,
      occurredAt: tEdit,
      command: {
        kind: "EditTask",
        id,
        expectedVersion: v(1),
        changes: { title: "   " } as unknown as EditTaskCommand["changes"],
      },
    });
    expect(smallInvalid).toEqual({
      kind: "Refused",
      seq: 3,
      reason: "validation",
    });

    // 3. Unknown project metadata refusal emits 13-key TaskEdited.
    const unknownProject = ProjectId.make("proj-missing");
    const missingMeta = env.runTaskCommand({
      actor,
      profile: ProfileId.make("work"),
      generation: 1,
      occurredAt: tEdit,
      command: {
        kind: "EditTask",
        id,
        expectedVersion: v(1),
        changes: { project_id: unknownProject },
      },
    });
    expect(missingMeta).toEqual({
      kind: "Refused",
      seq: 4,
      reason: "validation",
    });

    // 4. Merged tag_names exceeding inputLimits.tagsPerTask (e.g. comma-split) hits checkResolvedTask & emits 13-key TaskEdited.
    const commaTags = Array.from({ length: inputLimits.tagsPerTask }, (_, i) =>
      i === 0 ? "tag-0,tag-extra" : `tag-${i}`,
    );
    const tagLimitRefusal = env.runTaskCommand({
      actor,
      profile: ProfileId.make("work"),
      generation: 1,
      occurredAt: tEdit,
      command: {
        kind: "EditTask",
        id,
        expectedVersion: v(1),
        changes: { tag_names: commaTags },
      },
    });
    expect(tagLimitRefusal).toEqual({
      kind: "Refused",
      seq: 5,
      reason: "validation",
    });

    const dupTagId = TagId.make("tag-dup");
    expect(
      env.runTaskCommand({
        actor,
        profile: ProfileId.make("work"),
        generation: 1,
        occurredAt: editAt,
        command: {
          kind: "CreateTask",
          id: TaskId.make("seed-tag"),
          title: "Seed tag",
          tag_names: ["seed"],
        },
      }).kind,
    ).toBe("Committed");
    const createdTagId = env.inReadLease(
      (lease) =>
        (
          lease.all(
            "SELECT id FROM tags WHERE profile_id = 'work' AND name = 'seed'",
          )[0] as { id: TagId }
        ).id,
    );
    expect(dupTagId).not.toBe(createdTagId);
    const dupTagsRefusal = env.runTaskCommand({
      actor,
      profile: ProfileId.make("work"),
      generation: 1,
      occurredAt: tEdit,
      command: {
        kind: "EditTask",
        id,
        expectedVersion: v(1),
        changes: { tags: [createdTagId, createdTagId] },
      },
    });
    expect(dupTagsRefusal).toEqual({
      kind: "Refused",
      seq: 7,
      reason: "validation",
    });

    const history = env.readHistory(ProfileId.make("work"), id);
    expect(history.find((entry) => entry.seq === 2)?.event).toMatchObject({
      kind: "TaskAttemptRejected",
      attempted_kind: "TaskEdited",
      task_id: id,
      violations: [
        {
          code: "validation",
          received: { truncated: true, characters: 32916 },
        },
      ],
    });
    expect(history.find((entry) => entry.seq === 3)?.event).toEqual({
      kind: "TaskAttemptRejected",
      entity_version: 1,
      occurred_at: tEdit,
      attempted_kind: "TaskEdited",
      task_id: id,
      violations: [
        {
          field: "event",
          code: "validation",
          received: {
            kind: "TaskEdited",
            task_id: id,
            occurred_at: tEdit,
            from_version: 1,
            changes: { title: "   " },
          },
        },
      ],
    });
    expect(history.find((entry) => entry.seq === 4)?.event).toMatchObject({
      violations: [
        {
          code: "validation",
          received: {
            kind: "TaskEdited",
            entity_version: 1,
            occurred_at: tEdit,
            before: { id, row_version: 1 },
            after: { id, row_version: 2, project_id: unknownProject },
            series_before: null,
            series_after: null,
            project_before: null,
            project_after: null,
            tags_before: [],
            tags_after: [],
          },
        },
      ],
    });
    expect(history.find((entry) => entry.seq === 5)?.event).toMatchObject({
      violations: [
        {
          code: "validation",
          received: {
            kind: "TaskEdited",
            entity_version: 1,
            occurred_at: tEdit,
            after: { id, row_version: 2 },
            tags_after: expect.any(Array),
          },
        },
      ],
    });
    expect(history.find((entry) => entry.seq === 7)?.event).toMatchObject({
      violations: [
        {
          code: "validation",
          received: {
            kind: "TaskEdited",
            entity_version: 1,
            occurred_at: tEdit,
            after: { id, row_version: 2, tags: [createdTagId, createdTagId] },
            tags_after: [
              { id: createdTagId, name: "seed", profile_id: "work" },
              { id: createdTagId, name: "seed", profile_id: "work" },
            ],
          },
        },
      ],
    });
  });

  it("populates series_before and series_after on EditSeries and SetRecurrence external_id_conflict", () => {
    const taken = TaskId.make("taken-task");
    const recTask = TaskId.make("series-task");
    const plainTask = TaskId.make("plain-task");

    expect(
      env.runTaskCommand({
        actor,
        profile,
        generation: 1,
        occurredAt: tCreated,
        command: {
          kind: "CreateTask",
          id: taken,
          title: "Taken",
          external_id: "dup-ext",
        },
      }).kind,
    ).toBe("Committed");
    expect(
      env.runTaskCommand({
        actor,
        profile,
        generation: 1,
        occurredAt: tCreated,
        command: {
          kind: "CreateSeries",
          id: recTask,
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
        occurredAt: tCreated,
        command: {
          kind: "CreateTask",
          id: plainTask,
          title: "Plain",
        },
      }).kind,
    ).toBe("Committed");

    const stateBefore = env.snapshotState();
    const editSeriesRefusal = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tEdit,
      command: {
        kind: "EditSeries",
        id: recTask,
        expectedVersion: v(1),
        changes: { external_id: "dup-ext" },
        recurrence: nextRecurrence,
      },
    });
    expect(editSeriesRefusal).toEqual({
      kind: "Refused",
      seq: 4,
      reason: "external_id_conflict",
    });

    const setRecurrenceRefusal = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tEdit,
      command: {
        kind: "SetRecurrence",
        id: plainTask,
        expectedVersion: v(1),
        changes: { external_id: "dup-ext" },
        recurrence,
      },
    });
    expect(setRecurrenceRefusal).toEqual({
      kind: "Refused",
      seq: 5,
      reason: "external_id_conflict",
    });
    expect(env.snapshotState()).toEqual(stateBefore);

    const seriesRow = env
      .readHistory(profile, recTask)
      .find((entry) => entry.seq === 4);
    expect(seriesRow?.event).toMatchObject({
      violations: [
        {
          code: "external_id_conflict",
          received: {
            kind: "TaskEdited",
            entity_version: 1,
            occurred_at: tEdit,
            before: { id: recTask, row_version: 1 },
            after: { id: recTask, row_version: 2, external_id: "dup-ext" },
            series_before: { row_version: 1, deleted_at: null },
            series_after: { row_version: 2, deleted_at: null },
            project_before: null,
            project_after: null,
            tags_before: [],
            tags_after: [],
          },
        },
      ],
    });

    const plainRow = env
      .readHistory(profile, plainTask)
      .find((entry) => entry.seq === 5);
    expect(plainRow?.event).toMatchObject({
      violations: [
        {
          code: "external_id_conflict",
          received: {
            kind: "TaskEdited",
            entity_version: 1,
            occurred_at: tEdit,
            before: { id: plainTask, row_version: 1 },
            after: { id: plainTask, row_version: 2, external_id: "dup-ext" },
            series_before: null,
            series_after: { row_version: 1, deleted_at: null },
          },
        },
      ],
    });
  });
});
