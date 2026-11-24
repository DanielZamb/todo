import { expect, it } from "@effect/vitest";
import {
  type ProfileSnapshot,
  profileSnapshotFromBootstrap,
} from "@todo/client-core";
import { type BatchEditReport, type Bootstrap, Task } from "@todo/contract";
import {
  analyzeBatchTouches,
  batchReportSummary,
  batchRowsById,
  buildBatchEditRequest,
  captureBatchDrawn,
  defaultBatchDraft,
  formatTaskMeta,
  hasBatchSnapshotDrifted,
  isValidCalendarDate,
  retainSelectedTaskIds,
  validateBatchDraft,
} from "./batch-edit-state.ts";
import { fixtureTask } from "./task-fixture.ts";

const at = "2026-11-21T00:00:00Z";
const profileId = Task.fields.profile_id.make("profile-1");
const projectId = "proj-1" as NonNullable<Task["project_id"]>;
const tagId = "tag-1" as Task["tags"][number];

const task1 = fixtureTask({
  id: Task.fields.id.make("t-1"),
  version: Task.fields.version.make(2),
  title: "First task",
  priority: "P2",
  project_id: projectId,
  tags: [tagId],
  energy: 3,
  estimate_min: 30,
  due_at: { kind: "date", date: "2026-12-01" as never },
});

const task2 = fixtureTask({
  id: Task.fields.id.make("t-2"),
  version: Task.fields.version.make(5),
  title: "Second task",
  priority: "P1",
  project_id: null,
  tags: [],
  energy: null,
  estimate_min: null,
  due_at: null,
});

function makeSnapshot(
  tasks: readonly Task[],
  seq = 10,
  generation = "G",
): ProfileSnapshot {
  return profileSnapshotFromBootstrap({
    kind: "bootstrap",
    profile_id: profileId,
    cursor: `${generation}/${seq}`,
    through: { generation, seq },
    view_clock: { now: at, day: "2026-11-21", time_zone: "UTC" },
    tasks: [...tasks],
    dependencies: [],
    graph: tasks.map((t) => ({
      task_id: t.id,
      ready: true,
      blocked: false,
      open_blocker_count: 0,
      remaining_energy: { energy: 0, unweighted: 0 },
    })),
    catalog: {
      profile: { id: profileId, name: "Work", created_at: at, updated_at: at },
      projects: [
        {
          id: projectId,
          name: "Ops",
          profile_id: profileId,
          created_at: at,
          updated_at: at,
          open_task_count: 1,
        },
      ],
      tags: [
        {
          id: tagId,
          name: "urgent",
          profile_id: profileId,
          created_at: at,
          updated_at: at,
          open_task_count: 1,
        },
      ],
      counts: {
        all: tasks.length,
        today: 0,
        overdue: 0,
        scheduled: 0,
        inbox: 0,
      },
      views: {
        all: [{ name: "P1", task_ids: tasks.map((t) => t.id) }],
        today: [],
        overdue: [],
        scheduled: [],
        inbox: [],
      },
      dependency_order: tasks.map((t) => t.id),
      lightest_first: tasks.map((t) => t.id),
    },
  } as unknown as Bootstrap);
}

it("validates calendar dates strictly and rejects impossible calendar days", () => {
  expect(isValidCalendarDate("2026-11-30")).toBe(true);
  expect(isValidCalendarDate("2026-02-29")).toBe(false);
  expect(isValidCalendarDate("2026-02-30")).toBe(false);
  expect(isValidCalendarDate("2026/11/30")).toBe(false);
});

it("validates all nine batch edit fields against domain limits", () => {
  expect(
    validateBatchDraft({ ...defaultBatchDraft, field: "title", title: "   " })
      .ok,
  ).toBe(false);
  expect(
    validateBatchDraft({
      ...defaultBatchDraft,
      field: "title",
      title: "a".repeat(1_001),
    }).ok,
  ).toBe(false);
  expect(
    validateBatchDraft({ ...defaultBatchDraft, field: "title", title: "Ship" }),
  ).toEqual({ ok: true, changes: { title: "Ship" } });

  expect(
    validateBatchDraft({
      ...defaultBatchDraft,
      field: "description",
      clearDescription: true,
    }),
  ).toEqual({ ok: true, changes: { description: null } });

  expect(
    validateBatchDraft({
      ...defaultBatchDraft,
      field: "project_name",
      projectName: "  Ops  ",
    }),
  ).toEqual({ ok: true, changes: { project_name: "Ops" } });

  expect(
    validateBatchDraft({
      ...defaultBatchDraft,
      field: "tag_names",
      tagNamesText: " Beta, alpha, beta , ",
    }),
  ).toEqual({ ok: true, changes: { tag_names: ["alpha", "beta"] } });

  expect(
    validateBatchDraft({
      ...defaultBatchDraft,
      field: "energy",
      energy: "clear",
    }),
  ).toEqual({ ok: true, changes: { energy: null } });

  expect(
    validateBatchDraft({
      ...defaultBatchDraft,
      field: "estimate_min",
      estimateText: "0",
    }).ok,
  ).toBe(false);
  expect(
    validateBatchDraft({
      ...defaultBatchDraft,
      field: "estimate_min",
      estimateText: "45",
    }),
  ).toEqual({ ok: true, changes: { estimate_min: 45 } });

  expect(
    validateBatchDraft({
      ...defaultBatchDraft,
      field: "due_at",
      dueDateText: "2026-02-30",
    }).ok,
  ).toBe(false);
  expect(
    validateBatchDraft({
      ...defaultBatchDraft,
      field: "scheduled_at",
      clearScheduledDate: true,
    }),
  ).toEqual({ ok: true, changes: { scheduled_at: null } });
});

it("splits willChange vs alreadySet across fields and preserves drawn ordered tasks", () => {
  const snapshot = makeSnapshot([task1, task2]);
  const drawn = captureBatchDrawn(snapshot, [task2.id]);
  expect(drawn.tasks.map((t) => t.id)).toEqual([task2.id, task1.id]);

  const selected = new Set([task1.id, task2.id]);
  const priorityTouches = analyzeBatchTouches(drawn, selected, {
    ...defaultBatchDraft,
    field: "priority",
    priority: "P2",
  });
  expect(priorityTouches.valid).toBe(true);
  if (priorityTouches.valid) {
    expect(priorityTouches.alreadySet.map((t) => t.id)).toEqual([task1.id]);
    expect(priorityTouches.willChange.map((t) => t.id)).toEqual([task2.id]);
  }

  const projectTouches = analyzeBatchTouches(drawn, selected, {
    ...defaultBatchDraft,
    field: "project_name",
    projectName: "ops",
  });
  expect(projectTouches.valid).toBe(true);
  if (projectTouches.valid) {
    expect(projectTouches.alreadySet.map((t) => t.id)).toEqual([task1.id]);
    expect(projectTouches.willChange.map((t) => t.id)).toEqual([task2.id]);
  }

  const tagTouches = analyzeBatchTouches(drawn, selected, {
    ...defaultBatchDraft,
    field: "tag_names",
    tagNamesText: "URGENT",
  });
  expect(tagTouches.valid).toBe(true);
  if (tagTouches.valid) {
    expect(tagTouches.alreadySet.map((t) => t.id)).toEqual([task1.id]);
    expect(tagTouches.willChange.map((t) => t.id)).toEqual([task2.id]);
  }

  expect(formatTaskMeta(task1, drawn)).toBe("open · P2 · v2 · Ops");
});

it("always sends drawn Versions even after the live snapshot drifts and retains surviving ids on reload", () => {
  const initialSnapshot = makeSnapshot([task1, task2], 10);
  const drawn = captureBatchDrawn(initialSnapshot);

  const movedTask1 = fixtureTask({
    ...task1,
    version: Task.fields.version.make(9),
  });
  const liveSnapshot = makeSnapshot([movedTask1], 11);
  expect(hasBatchSnapshotDrifted(drawn, initialSnapshot)).toBe(false);
  expect(hasBatchSnapshotDrifted(drawn, liveSnapshot)).toBe(true);

  const built = buildBatchEditRequest(
    drawn,
    new Set([task1.id, task2.id]),
    { ...defaultBatchDraft, field: "priority", priority: "P3" },
    true,
  );
  expect(built).toEqual({
    ok: true,
    request: {
      items: [
        { task_id: task1.id, from_version: 2 },
        { task_id: task2.id, from_version: 5 },
      ],
      changes: { priority: "P3" },
      dry_run: true,
    },
  });

  const reloaded = captureBatchDrawn(liveSnapshot);
  expect([
    ...retainSelectedTaskIds(new Set([task1.id, task2.id]), reloaded),
  ]).toEqual([task1.id]);
});

it("formats batch summaries and indexes report rows by task id", () => {
  const dry: BatchEditReport = {
    generated_at: at as BatchEditReport["generated_at"],
    dry_run: true,
    items: [
      {
        task_id: task1.id,
        from_version: Task.fields.version.make(2),
        current_version: Task.fields.version.make(2),
        outcome: "updated",
      },
    ],
    totals: { updated: 1, rejected: 0 },
  };
  const applied: BatchEditReport = {
    operation_position: {
      generation: "G" as NonNullable<
        BatchEditReport["operation_position"]
      >["generation"],
      seq: 11,
    },
    generated_at: at as BatchEditReport["generated_at"],
    dry_run: false,
    items: [
      {
        task_id: task1.id,
        from_version: Task.fields.version.make(2),
        current_version: Task.fields.version.make(3),
        outcome: "updated",
      },
    ],
    totals: { updated: 1, rejected: 0 },
  };
  expect(batchReportSummary(dry)).toBe(
    "Preview: 1 ready to update, 0 rejected.",
  );
  expect(batchReportSummary(applied)).toBe("1 updated, 0 rejected.");
  expect(batchRowsById(applied).get(task1.id)?.current_version).toBe(3);
});
