import { expect, it } from "@effect/vitest";
import type { QuickAddDraft } from "@todo/contract";
import {
  addDependency,
  createQuickAddTask,
  createSeries,
  createTask,
  editSeries,
  editTask,
  removeDependency,
  type SeriesRecurrence,
  setRecurrence,
  skipOccurrence,
  type Task,
  type TaskCall,
  type TaskDraft,
} from "./commands.ts";
import { route } from "./task-call-route.ts";
import { fixtureTask } from "./task-fixture.ts";

const base = fixtureTask();
const values: TaskDraft = {
  title: base.title,
  description: base.description,
  priority: base.priority,
  energy: base.energy,
};

function sent(call: TaskCall) {
  const calls: unknown[] = [];
  const api = {
    tasks: {
      edit: (input: unknown) => {
        calls.push(input);
        return "sent";
      },
    },
  };
  call(api as never, "profile-1" as never);
  return calls;
}
const payload = (changes: object, version = 7) => [
  {
    params: { profile: "profile-1", task: base.id },
    payload: { from_version: version, changes },
  },
];

it("writes a changed Priority at the selected Version", () => {
  expect(
    sent(editTask(base, { ...values, priority: "P2" }, 7 as never)),
  ).toEqual(payload({ priority: "P2" }));
});

it("writes a changed Energy at the selected Version", () => {
  expect(sent(editTask(base, { ...values, energy: 2 }, 7 as never))).toEqual(
    payload({ energy: 2 }),
  );
});

it("writes a cleared Energy as null", () => {
  expect(sent(editTask(base, { ...values, energy: null }, 7 as never))).toEqual(
    payload({ energy: null }),
  );
});

it("sends only what changed", () => {
  expect(sent(editTask(base, values, 7 as never))).toEqual(payload({}));
  expect(
    sent(
      editTask(
        base,
        { title: "Renamed", description: null, priority: "P4", energy: 5 },
        9 as never,
      ),
    ),
  ).toEqual(
    payload(
      { title: "Renamed", description: null, priority: "P4", energy: 5 },
      9,
    ),
  );
});

// The Series writes use only the three existing routes: any other call on the
// client fails the test.
function seriesCalls(call: TaskCall) {
  const calls: [string, unknown][] = [];
  const api = new Proxy(
    {},
    {
      get: (_, group) =>
        group === "tasks"
          ? new Proxy(
              {},
              {
                get: (_, route) => (input: unknown) => {
                  calls.push([String(route), input]);
                  return "sent";
                },
              },
            )
          : undefined,
    },
  );
  call(api as never, "profile-1" as never);
  return calls;
}

const weekly: SeriesRecurrence = {
  dtstart: {
    kind: "instant",
    utc: "2026-11-18T15:00:00Z",
    time_zone: "America/Bogota",
  },
  rrule: "FREQ=WEEKLY;BYDAY=MO,WE,FR",
  exdate: [
    {
      kind: "instant",
      utc: "2026-11-20T15:00:00Z",
      time_zone: "America/Bogota",
    },
  ],
} as never;
const seriesBase = fixtureTask({
  description: "Summarize the three headline changes.",
  project_id: "project-1" as never,
  tags: ["tag-1"] as never,
  scheduled_at: {
    kind: "instant",
    utc: "2026-11-18T15:00:00Z",
    time_zone: "America/Bogota",
  } as never,
  due_at: { kind: "date", date: "2026-11-20" } as never,
  external_id: "ext-1" as never,
});

it("creates a new Task from the editor's details and the recurrence, through createSeries only", () => {
  expect(
    seriesCalls(
      createSeries(
        seriesBase,
        {
          title: "Weekly review",
          description: "",
          priority: "P2",
          energy: 3,
        },
        weekly,
      ),
    ),
  ).toEqual([
    [
      "createSeries",
      {
        params: { profile: "profile-1" },
        payload: {
          task: {
            title: "Weekly review",
            description: null,
            priority: "P2",
            energy: 3,
            project_id: "project-1",
            estimate_min: 90,
            tags: ["tag-1"],
            scheduled_at: seriesBase.scheduled_at,
            due_at: { kind: "date", date: "2026-11-20" },
            source: "manual",
          },
          recurrence: weekly,
        },
      },
    ],
  ]);
});

it("leaves the Task being edited alone when it creates a Series", () => {
  const [[, input]] = seriesCalls(createSeries(seriesBase, values, weekly));
  const sentTask = (input as { payload: { task: object } }).payload.task;
  expect(Object.keys(sentTask).toSorted()).toEqual([
    "description",
    "due_at",
    "energy",
    "estimate_min",
    "priority",
    "project_id",
    "scheduled_at",
    "source",
    "tags",
    "title",
  ]);
  expect(JSON.stringify(input)).not.toContain(seriesBase.id);
  expect(JSON.stringify(input)).not.toContain("ext-1");
  expect(JSON.stringify(input)).not.toContain("from_version");
});

it("saves a Series at the Version the editor is on, with the changed fields and the recurrence", () => {
  expect(
    seriesCalls(
      editSeries(
        seriesBase,
        { ...values, title: "Renamed", priority: "P4" },
        9 as never,
        weekly,
      ),
    ),
  ).toEqual([
    [
      "editSeries",
      {
        params: { profile: "profile-1", task: seriesBase.id },
        payload: {
          from_version: 9,
          changes: { title: "Renamed", priority: "P4" },
          recurrence: weekly,
        },
      },
    ],
  ]);
});

it("saves a Series with no field changes as an empty change set and keeps its exclusions", () => {
  const [[, input]] = seriesCalls(
    editSeries(seriesBase, values, 2 as never, weekly),
  );
  expect(
    (input as { payload: { changes: object; recurrence: SeriesRecurrence } })
      .payload,
  ).toEqual({ from_version: 2, changes: {}, recurrence: weekly });
});

it("skips an Occurrence at the Version it is given, with nothing else", () => {
  expect(seriesCalls(skipOccurrence(seriesBase, 6 as never))).toEqual([
    [
      "skipOccurrence",
      {
        params: { profile: "profile-1", task: seriesBase.id },
        payload: { from_version: 6 },
      },
    ],
  ]);
});

// A Dependency write is about the dependent (the Task that waits): its id is the path's, the blocker is in the payload, and
// `from_version` is the dependent's Version, the one it is given and no other.
const dependent = "dependent-task" as Task["id"];
const blocker = "blocker-task" as Task["id"];
const request = (name: string, version: number) => [
  [
    name,
    {
      params: { profile: "profile-1", task: dependent },
      payload: { blocker_id: blocker, from_version: version },
    },
  ],
];

it("adds a Dependency on the dependent, naming the blocker, at the Version it is given", () => {
  expect(route(addDependency(dependent, blocker, 5 as never))).toEqual(
    request("depend", 5),
  );
});

it("removes a Dependency the same way, through undepend", () => {
  expect(route(removeDependency(dependent, blocker, 5 as never))).toEqual(
    request("undepend", 5),
  );
});

it("creates a Task from a QuickAddDraft including all structured fields and omitting empty ones", () => {
  const fullDraft: QuickAddDraft = {
    title: "Pay rent" as QuickAddDraft["title"],
    priority: "P1" as QuickAddDraft["priority"],
    project: "Home" as NonNullable<QuickAddDraft["project"]>,
    tags: ["bills", "monthly"] as unknown as QuickAddDraft["tags"],
    due_at: { kind: "date", date: "2026-12-01" } as QuickAddDraft["due_at"],
    scheduled_at: {
      kind: "instant",
      utc: "2026-11-30T15:00:00Z",
      time_zone: "UTC",
    } as QuickAddDraft["scheduled_at"],
  };
  expect(route(createQuickAddTask(fullDraft))).toEqual([
    [
      "create",
      {
        params: { profile: "profile-1" },
        payload: {
          title: "Pay rent",
          priority: "P1",
          due_at: { kind: "date", date: "2026-12-01" },
          scheduled_at: {
            kind: "instant",
            utc: "2026-11-30T15:00:00Z",
            time_zone: "UTC",
          },
          tag_names: ["bills", "monthly"],
          project_name: "Home",
        },
      },
    ],
  ]);

  const minimalDraft: QuickAddDraft = {
    title: "Plain" as QuickAddDraft["title"],
    priority: "P3" as QuickAddDraft["priority"],
    project: null,
    tags: [] as unknown as QuickAddDraft["tags"],
    due_at: null,
    scheduled_at: null,
  };
  expect(route(createQuickAddTask(minimalDraft))).toEqual([
    [
      "create",
      {
        params: { profile: "profile-1" },
        payload: { title: "Plain", priority: "P3" },
      },
    ],
  ]);

  expect(route(createQuickAddTask(minimalDraft, ["dep-1" as never]))).toEqual([
    [
      "create",
      {
        params: { profile: "profile-1" },
        payload: { title: "Plain", priority: "P3", depends_on: ["dep-1"] },
      },
    ],
  ]);

  expect(route(createTask("Solo"))).toEqual([
    [
      "create",
      { params: { profile: "profile-1" }, payload: { title: "Solo" } },
    ],
  ]);

  expect(route(createTask("Blocked new", ["dep-2" as never]))).toEqual([
    [
      "create",
      {
        params: { profile: "profile-1" },
        payload: { title: "Blocked new", depends_on: ["dep-2"] },
      },
    ],
  ]);
});

it("attaches and detaches task recurrence at the exact Version with only changed fields", () => {
  expect(
    seriesCalls(
      setRecurrence(
        seriesBase,
        { ...values, title: "Renamed" },
        4 as never,
        weekly,
      ),
    ),
  ).toEqual([
    [
      "setRecurrence",
      {
        params: { profile: "profile-1", task: seriesBase.id },
        payload: {
          from_version: 4,
          changes: { title: "Renamed" },
          recurrence: weekly,
        },
      },
    ],
  ]);

  expect(
    seriesCalls(setRecurrence(seriesBase, values, 7 as never, null)),
  ).toEqual([
    [
      "setRecurrence",
      {
        params: { profile: "profile-1", task: seriesBase.id },
        payload: {
          from_version: 7,
          changes: {},
          recurrence: null,
        },
      },
    ],
  ]);
});
