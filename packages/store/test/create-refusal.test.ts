import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import {
  type CreateSeriesCommand,
  type CreateTaskCommand,
  Instant,
  ProfileId,
  ProjectId,
  Recurrence,
  TaskId,
} from "@todo/domain";
import { Schema } from "effect";
import { createRefusalDatabase } from "./refusal-database.ts";

const profile = ProfileId.make("refusals");
const actor = "audit-actor";

const tCreateDup = Instant.make("2026-11-21T16:29:58.098Z");
const tBadAttach = Instant.make("2026-11-21T16:29:58.144Z");

const validRecurrence = Schema.decodeUnknownSync(Recurrence)({
  dtstart: { kind: "date", date: "2026-11-21" },
  rrule: "FREQ=DAILY;COUNT=3",
  exdate: [],
});

const emptyRecurrence = Schema.decodeUnknownSync(Recurrence)({
  dtstart: { kind: "date", date: "2026-11-21" },
  rrule: "FREQ=DAILY;COUNT=1",
  exdate: [{ kind: "date", date: "2026-11-21" }],
});

describe("Class 6 Create/CreateSeries and Class 1d depends_on refusal outcomes", () => {
  let env: ReturnType<typeof createRefusalDatabase>;

  beforeEach(() => {
    env = createRefusalDatabase(["work", "personal", "refusals"]);
  });

  afterEach(() => {
    env.close();
  });

  it("matches exact c15 literals for duplicate external_id and pre-allocation invalid attachment with null task_id", () => {
    const existing = TaskId.make("taken-owner");
    const dupId = TaskId.make("78f28ce1-5d78-428a-8dbd-22a20bbfa97b");
    const badAttachId = TaskId.make("99999999-5d78-428a-8dbd-22a20bbfa97b");

    expect(
      env.runTaskCommand({
        actor,
        profile,
        generation: 1,
        occurredAt: tCreateDup,
        command: {
          kind: "CreateTask",
          id: existing,
          title: "Existing",
          external_id: "taken",
        },
      }).kind,
    ).toBe("Committed");

    const stateBefore = env.snapshotState();
    const feedBefore = env.readCommittedFeed(profile);

    // 1. Duplicate external_id on CreateTask (docs/units/M7-9.md:127-158).
    const dupRefusal = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tCreateDup,
      command: {
        kind: "CreateTask",
        id: dupId,
        title: "Duplicate Create",
        external_id: "taken",
      },
    });
    expect(dupRefusal).toEqual({
      kind: "Refused",
      seq: 2,
      reason: "external_id_conflict",
    });

    // 2. Invalid initial attachment (docs/units/M7-9.md:160-174): outer task_id must be null.
    const badAttachRefusal = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tBadAttach,
      command: {
        kind: "CreateTask",
        id: badAttachId,
        attachments: [{ kind: "link", url: "http:" }],
        title: "Bad attachment",
      },
    });
    expect(badAttachRefusal).toEqual({
      kind: "Refused",
      seq: 3,
      reason: "validation",
      message:
        "Invalid Attachment URI or file path. Check every Attachment and retry.",
    });

    // 3. Invalid CreateTask decode (blank title): outer task_id must be null.
    const decodeRefusal = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tBadAttach,
      command: { kind: "CreateTask", id: badAttachId, title: " " },
    });
    expect(decodeRefusal).toEqual({
      kind: "Refused",
      seq: 4,
      reason: "validation",
    });

    // 4. Duplicate Task id collision (409 Conflict, latest: null) retains full TaskCreated event.
    const idConflict = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tCreateDup,
      command: { kind: "CreateTask", id: existing, title: "Colliding id" },
    });
    expect(idConflict).toEqual({ kind: "Conflict", seq: 5, latest: null });

    expect(env.snapshotState()).toEqual(stateBefore);
    expect(env.readCommittedFeed(profile).entries).toEqual(feedBefore.entries);

    const log = env.readAllOpLog();
    const seq2 = log.find((entry) => entry.seq === 2);
    const seq3 = log.find((entry) => entry.seq === 3);
    const seq4 = log.find((entry) => entry.seq === 4);
    const seq5 = log.find((entry) => entry.seq === 5);

    expect(seq2?.event).toEqual({
      kind: "TaskAttemptRejected",
      entity_version: 1,
      occurred_at: tCreateDup,
      attempted_kind: "TaskCreated",
      task_id: dupId,
      violations: [
        {
          field: "event",
          code: "external_id_conflict",
          received: {
            kind: "TaskCreated",
            entity_version: 1,
            occurred_at: tCreateDup,
            task: {
              title: "Duplicate Create",
              description: null,
              project_id: null,
              priority: "P3",
              scheduled_at: null,
              due_at: null,
              energy: null,
              estimate_min: null,
              source: "manual",
              tags: [],
              external_id: "taken",
              id: dupId,
              profile_id: profile,
              entity_version: 1,
              row_version: 1,
              status: "open",
              occurrence: null,
              created_at: tCreateDup,
              updated_at: tCreateDup,
              completed_at: null,
              deleted_at: null,
            },
            series: null,
            project: null,
            tags: [],
          },
        },
      ],
    });

    expect(seq3?.event).toEqual({
      kind: "TaskAttemptRejected",
      entity_version: 1,
      occurred_at: tBadAttach,
      attempted_kind: "TaskCreated",
      task_id: null,
      violations: [
        {
          field: "event",
          code: "validation",
          received: {
            kind: "TaskCreated",
            occurred_at: tBadAttach,
            input: {
              attachments: [{ kind: "link", url: "http:" }],
              title: "Bad attachment",
            },
          },
        },
      ],
    });
    // Ensure pre-allocated id did not pollute task_history for badAttachId.
    expect(env.readHistory(profile, badAttachId)).toEqual([]);

    expect(seq4?.event).toEqual({
      kind: "TaskAttemptRejected",
      entity_version: 1,
      occurred_at: tBadAttach,
      attempted_kind: "TaskCreated",
      task_id: null,
      violations: [
        {
          field: "event",
          code: "validation",
          received: {
            kind: "TaskCreated",
            occurred_at: tBadAttach,
            input: { title: " " },
          },
        },
      ],
    });

    expect(seq5?.event).toMatchObject({
      kind: "TaskAttemptRejected",
      attempted_kind: "TaskCreated",
      task_id: existing,
      violations: [
        {
          code: "conflict",
          received: {
            kind: "TaskCreated",
            entity_version: 1,
            occurred_at: tCreateDup,
            task: { id: existing, title: "Colliding id", row_version: 1 },
            series: null,
          },
        },
      ],
    });
  });

  it("populates Series + first occurrence on CreateSeries external_id_conflict, handles invalid recurrence/metadata, and records TaskCreated v2 + details on depends_on refusals", () => {
    const taken = TaskId.make("taken-series");
    const recDup = TaskId.make("rec-dup");
    const recEmpty = TaskId.make("rec-empty");
    const badMeta = TaskId.make("bad-meta");
    const missingBlocker = TaskId.make("missing-blocker");
    const depCreate = TaskId.make("dep-create");
    const foreign = TaskId.make("foreign-task");

    expect(
      env.runTaskCommand({
        actor,
        profile,
        generation: 1,
        occurredAt: tCreateDup,
        command: {
          kind: "CreateTask",
          id: taken,
          title: "Taken",
          external_id: "series-taken",
        },
      }).kind,
    ).toBe("Committed");

    // 1. CreateSeries duplicate external_id must populate series & task.occurrence in received.
    const seriesDup = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tCreateDup,
      command: {
        kind: "CreateSeries",
        id: recDup,
        title: "Dup series",
        external_id: "series-taken",
        recurrence: validRecurrence,
      },
    });
    expect(seriesDup).toEqual({
      kind: "Refused",
      seq: 2,
      reason: "external_id_conflict",
    });

    // 2. CreateSeries zero-occurrence recurrence records TaskCreated v1 with series: null.
    const emptySeriesRefusal = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tCreateDup,
      command: {
        kind: "CreateSeries",
        id: recEmpty,
        title: "Zero occurrence",
        recurrence: emptyRecurrence,
      },
    });
    expect(emptySeriesRefusal).toEqual({
      kind: "Refused",
      seq: 3,
      reason: "validation",
    });

    // 3. CreateSeries decode failure strips recurrence and sets task_id: null.
    const seriesDecodeRefusal = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tBadAttach,
      command: {
        kind: "CreateSeries",
        id: recEmpty,
        title: " ",
        recurrence: validRecurrence,
      } as unknown as CreateSeriesCommand,
    });
    expect(seriesDecodeRefusal).toEqual({
      kind: "Refused",
      seq: 4,
      reason: "validation",
    });

    // 4. Unknown project metadata refusal on CreateTask with depends_on records TaskCreated v2.
    const unknownProj = ProjectId.make("no-such-proj");
    const metaRefusal = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tCreateDup,
      command: {
        kind: "CreateTask",
        id: badMeta,
        title: "Missing meta",
        project_id: unknownProj,
        depends_on: [taken],
      },
    });
    expect(metaRefusal).toEqual({
      kind: "Refused",
      seq: 5,
      reason: "validation",
    });

    // 5. Missing blocker in depends_on records TaskCreated v2 + details: storedWitness (Class 1d + Class 6).
    const missingDep = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tCreateDup,
      command: {
        kind: "CreateTask",
        id: depCreate,
        title: "Missing blocker",
        depends_on: [missingBlocker],
      } as CreateTaskCommand,
    });
    expect(missingDep).toMatchObject({
      kind: "Refused",
      seq: 6,
      reason: "dependency_profile_mismatch",
      dependency_error: { code: "dependency_profile_mismatch" },
    });

    // 6. Foreign profile blocker in depends_on records TaskCreated v2 + details: storedWitness.
    expect(
      env.runTaskCommand({
        actor,
        profile: ProfileId.make("work"),
        generation: 1,
        occurredAt: tCreateDup,
        command: { kind: "CreateTask", id: foreign, title: "Foreign" },
      }).kind,
    ).toBe("Committed");
    const depCreateForeign = TaskId.make("dep-foreign");
    const foreignDep = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tCreateDup,
      command: {
        kind: "CreateSeries",
        id: depCreateForeign,
        title: "Series missing blocker",
        depends_on: [foreign],
        recurrence: validRecurrence,
      },
    });
    expect(foreignDep).toMatchObject({
      kind: "Refused",
      seq: 8,
      reason: "dependency_profile_mismatch",
    });

    const log = env.readAllOpLog();
    expect(log.find((entry) => entry.seq === 2)?.event).toMatchObject({
      task_id: recDup,
      violations: [
        {
          code: "external_id_conflict",
          received: {
            kind: "TaskCreated",
            entity_version: 1,
            task: {
              id: recDup,
              occurrence: { series_id: expect.any(String), date: "2026-11-21" },
            },
            series: { profile_id: profile, row_version: 1 },
          },
        },
      ],
    });
    expect(log.find((entry) => entry.seq === 3)?.event).toMatchObject({
      task_id: recEmpty,
      violations: [
        {
          code: "validation",
          received: {
            kind: "TaskCreated",
            entity_version: 1,
            task: { id: recEmpty, occurrence: null },
            series: null,
          },
        },
      ],
    });
    expect(log.find((entry) => entry.seq === 4)?.event).toEqual({
      kind: "TaskAttemptRejected",
      entity_version: 1,
      occurred_at: tBadAttach,
      attempted_kind: "TaskCreated",
      task_id: null,
      violations: [
        {
          field: "event",
          code: "validation",
          received: {
            kind: "TaskCreated",
            occurred_at: tBadAttach,
            input: { title: " " },
          },
        },
      ],
    });
    expect(log.find((entry) => entry.seq === 5)?.event).toMatchObject({
      task_id: badMeta,
      violations: [
        {
          code: "validation",
          received: {
            kind: "TaskCreated",
            entity_version: 2,
            task: { id: badMeta, project_id: unknownProj },
            project: null,
            dependencies: {
              added: [
                {
                  profile_id: profile,
                  dependent_id: badMeta,
                  blocker_id: taken,
                },
              ],
              removed: [],
              versions: [],
            },
          },
        },
      ],
    });
    expect(log.find((entry) => entry.seq === 6)?.event).toMatchObject({
      task_id: depCreate,
      details: {
        truncated: false,
        witness: {
          code: "dependency_profile_mismatch",
          details: {
            profile_id: profile,
            dependent_id: depCreate,
            blocker_id: missingBlocker,
          },
        },
      },
      violations: [
        {
          code: "dependency_profile_mismatch",
          received: {
            kind: "TaskCreated",
            entity_version: 2,
            task: { id: depCreate },
            series: null,
            dependencies: {
              added: [
                {
                  profile_id: profile,
                  dependent_id: depCreate,
                  blocker_id: missingBlocker,
                },
              ],
              removed: [],
              versions: [],
            },
          },
        },
      ],
    });
    expect(log.find((entry) => entry.seq === 8)?.event).toMatchObject({
      task_id: depCreateForeign,
      details: {
        truncated: false,
        witness: { code: "dependency_profile_mismatch" },
      },
      violations: [
        {
          code: "dependency_profile_mismatch",
          received: {
            kind: "TaskCreated",
            entity_version: 2,
            series: { profile_id: profile },
            dependencies: {
              added: [
                {
                  profile_id: profile,
                  dependent_id: depCreateForeign,
                  blocker_id: foreign,
                },
              ],
            },
          },
        },
      ],
    });
  });
});
