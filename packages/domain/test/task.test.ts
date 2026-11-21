import { expect, expectTypeOf, it } from "@effect/vitest";
import {
  Occurrence,
  type ProjectId,
  type TagId,
  Task,
  type TaskId,
  type Version,
} from "@todo/domain";
import { Schema } from "effect";

const legacyTask = {
  id: "task-1",
  profile_id: "work",
  version: 1,
  title: "Review the draft",
  description: null,
  status: "open",
  priority: "P4",
  project_id: null,
  scheduled_at: null,
  due_at: null,
  energy: null,
  estimate_min: null,
  source: "cli",
  tags: [],
  occurrence: null,
  created_at: "2024-02-29T13:00:00Z",
  updated_at: "2024-02-29T13:00:00Z",
  completed_at: null,
  deleted_at: null,
};

const instant = {
  kind: "instant",
  utc: "2024-03-01T14:00:00.000Z",
  time_zone: "America/Bogota",
};
const date = { kind: "date", date: "2024-03-01" };
const origin = {
  id: "occurrence-1",
  series_id: "series-1",
  date: "2024-03-01",
};

const decodeTask = Schema.decodeUnknownSync(Task);
const readTask = Schema.decodeUnknownResult(Task);

it("preserves a legacy-shaped Task with Version 1 and absent optional keys", () => {
  expect(decodeTask(legacyTask)).toStrictEqual(legacyTask);
});

it("preserves a full Task with Attachments, an instant, and a date", () => {
  const task = {
    ...legacyTask,
    version: 2,
    priority: "P2",
    status: "done",
    description: "Check the figures",
    project_id: "project-1",
    tags: ["tag-1"],
    scheduled_at: instant,
    due_at: date,
    energy: 5,
    estimate_min: 25,
    attachments: [
      {
        id: "file-1",
        kind: "file",
        path: "/scratch/draft.md",
        added_at: "2024-02-29T13:05:00Z",
      },
      {
        id: "image-1",
        kind: "image",
        path: "/scratch/diagram.png",
        name: "diagram.png",
        byte_size: 12,
        added_at: "2024-02-29T13:06:00Z",
      },
      {
        id: "link-1",
        kind: "link",
        url: "urn:todo:draft",
        label: "Draft",
        added_at: "2024-02-29T13:07:00Z",
      },
    ],
    external_id: "draft-1",
    occurrence: { ...origin, time: instant },
    completed_at: "2024-03-01T14:25:00Z",
  };
  expect(decodeTask(task)).toStrictEqual(task);
});

it("retains older Occurrences whose origin has no time", () => {
  const task = { ...legacyTask, occurrence: origin };
  expect(decodeTask(task).occurrence).toStrictEqual(origin);
  expect(Schema.decodeUnknownSync(Occurrence)(task).occurrence).toStrictEqual(
    origin,
  );
});

it("requires a non-null origin on Occurrence", () => {
  expect(Schema.decodeUnknownResult(Occurrence)(legacyTask)._tag).toBe(
    "Failure",
  );
});

it("retains a detached legacy Task and an explicit null External id", () => {
  const task = {
    ...legacyTask,
    legacy_series_detached: true,
    external_id: null,
    attachments: [],
  };
  expect(decodeTask(task)).toStrictEqual(task);
});

it("decodes the lower Energy and Estimate bounds", () => {
  const task = { ...legacyTask, energy: 1, estimate_min: 1 };
  expect(decodeTask(task)).toStrictEqual(task);
});

it.each([
  ["title", { title: "" }],
  ["description", { description: 0 }],
  ["status", { status: "closed" }],
  ["priority", { priority: "P0" }],
  ["energy below 1", { energy: 0 }],
  ["energy above 5", { energy: 6 }],
  ["fractional energy", { energy: 1.5 }],
  ["estimate below 1", { estimate_min: 0 }],
  ["fractional estimate", { estimate_min: 1.5 }],
  ["version below 1", { version: 0 }],
  ["fractional version", { version: 1.5 }],
  ["blank external_id", { external_id: " \t" }],
  ["null attachments", { attachments: null }],
  ["false legacy_series_detached", { legacy_series_detached: false }],
  ["null occurrence time", { occurrence: { ...origin, time: null } }],
  ["null occurrence date", { occurrence: { ...origin, date: null } }],
  [
    "invalid scheduled zone",
    { scheduled_at: { ...instant, time_zone: "No/Such_Zone" } },
  ],
  ["invalid due date", { due_at: { kind: "date", date: "2024-04-31" } }],
])("refuses %s on a Task", (_, change) => {
  expect(readTask({ ...legacyTask, ...change })._tag).toBe("Failure");
});

it.each(["description", "occurrence"])(
  "requires the nullable %s key",
  (key) => {
    const input = Object.fromEntries(
      Object.entries(legacyTask).filter(([field]) => field !== key),
    );
    expect(readTask(input)._tag).toBe("Failure");
  },
);

const oldKeys = { entity_version: 1, row_version: 12, Version: 12 };

it("requires canonical version even when older Version keys are present", () => {
  const { version: _version, ...unversioned } = legacyTask;

  expect(readTask({ ...unversioned, ...oldKeys })._tag).toBe("Failure");
});

it("refuses an invalid version even when older Version keys are valid", () => {
  expect(readTask({ ...legacyTask, version: 0, ...oldKeys })._tag).toBe(
    "Failure",
  );
});

it("drops older Version keys on decode when version is valid", () => {
  expect(decodeTask({ ...legacyTask, ...oldKeys })).toStrictEqual(legacyTask);
  expectTypeOf<
    Extract<keyof Task, "version" | keyof typeof oldKeys>
  >().toEqualTypeOf<"version">();
});

it("exposes branded Task fields and has no hierarchy field", () => {
  expectTypeOf<Task["id"]>().toEqualTypeOf<TaskId>();
  expectTypeOf<Task["project_id"]>().toEqualTypeOf<ProjectId | null>();
  expectTypeOf<Task["tags"]>().toEqualTypeOf<readonly TagId[]>();
  expectTypeOf<Task["version"]>().toEqualTypeOf<Version>();
  expectTypeOf<
    Extract<keyof Task, "parent_id" | "subtasks">
  >().toEqualTypeOf<never>();
});
