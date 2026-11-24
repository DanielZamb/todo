import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderExport, renderReviewRows } from "../src/planning-output.ts";
import {
  renderList,
  renderTask,
  taskOutputRows,
  taskView,
} from "../src/task-output.ts";
import { extra, objectCount, withExtras } from "./extras.ts";
import { cut, task, write } from "./projection-fixtures.ts";

// P2 56ed3610, the Task view family: show, list, add, edit, done, cancel, reopen, revert (renderTask and renderList), and the
// review and export JSON, which print the same views. Candidate 15 prints a Task through `encodeResponse(TaskViewSchema, ...)`,
// so a key its schema does not name never reaches the output: here a decoded Task, its cut and its write reply carry an extra
// key on EVERY object at EVERY depth, and the bytes must be the same as without it, in JSON, Markdown and table.
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2030-01-01T00:00:00.000Z"));
});
afterEach(() => vi.useRealTimers());

const day = "2030-11-25";
const printed = (
  source: typeof task,
  around: typeof cut,
  reply: typeof write,
  format: "json" | "md" | "table",
) => renderTask(taskView(source, around, "record"), format, day, reply);

// The JSON of the fixture, in candidate 15's key order: the graph facts, the search spans, the attachments, the external id,
// the ids and Version, the title, `recurrence`, `series_id`, then `occurrence` (presentation.ts:116 TaskViewSchema), the
// scalars, and the tags last; the write's warnings first and its position last (TaskResponse).
const golden = `{
  "dependency_warnings": [
    {
      "code": "many_dependencies",
      "message": "This Task depends on 31 Tasks. That's a lot for one Task. It might be a whole Project, or it might be clearer to add a few intermediate Tasks that each depend on part of this work.",
      "dependent_id": "5c1f3a7e-0b1c-4d2e-9a3b-111111111111",
      "count": 31
    },
    {
      "code": "redundant_dependency",
      "message": "This Dependency is already implied by a longer path.",
      "dependent_id": "5c1f3a7e-0b1c-4d2e-9a3b-111111111111",
      "blocker_id": "5c1f3a7e-0b1c-4d2e-9a3b-222222222222",
      "path": [
        "5c1f3a7e-0b1c-4d2e-9a3b-111111111111",
        "5c1f3a7e-0b1c-4d2e-9a3b-333333333333",
        "5c1f3a7e-0b1c-4d2e-9a3b-222222222222"
      ]
    }
  ],
  "generated_at": "2030-01-01T00:00:00Z",
  "task": {
    "depends_on": [
      "5c1f3a7e-0b1c-4d2e-9a3b-222222222222"
    ],
    "blocks": [
      "5c1f3a7e-0b1c-4d2e-9a3b-333333333333"
    ],
    "ready": false,
    "blocked": true,
    "remaining_energy": {
      "energy": 4,
      "unweighted": 1
    },
    "search_matches": [
      {
        "field": "title",
        "start": 0,
        "end": 7
      },
      {
        "field": "description",
        "start": 10,
        "end": 19
      }
    ],
    "attachments": [
      {
        "id": "attachment-1",
        "name": "notes.txt",
        "label": "notes",
        "added_at": "2030-11-20T12:01:00.000Z",
        "kind": "file",
        "path": "/tmp/fixture-notes.txt",
        "exists": null
      },
      {
        "id": "attachment-2",
        "added_at": "2030-11-20T12:02:00.000Z",
        "kind": "image",
        "path": "/tmp/fixture-image.png",
        "byte_size": 2048,
        "exists": null
      },
      {
        "id": "attachment-3",
        "label": "ticket",
        "added_at": "2030-11-20T12:03:00.000Z",
        "kind": "link",
        "url": "https://example.test/ticket/27",
        "exists": null
      }
    ],
    "external_id": "release-planning-27",
    "id": "5c1f3a7e-0b1c-4d2e-9a3b-111111111111",
    "user_id": "profile-1",
    "version": 3,
    "title": "Prepare launch notes",
    "recurrence": {
      "dtstart": {
        "kind": "instant",
        "utc": "2030-11-24T14:00:00.000Z",
        "time_zone": "America/Bogota"
      },
      "rrule": "FREQ=WEEKLY;BYDAY=MO",
      "exdate": [
        {
          "kind": "date",
          "date": "2030-12-01"
        }
      ]
    },
    "series_id": "series-1",
    "occurrence": {
      "id": "occurrence-1",
      "series_id": "series-1",
      "date": "2030-11-24",
      "time": {
        "kind": "date",
        "date": "2030-11-24"
      }
    },
    "description": "Summarize the headline changes",
    "status": "open",
    "project": "Launch",
    "priority": "P1",
    "scheduled_at": "2030-11-24T14:00:00Z",
    "due_at": "2030-11-25",
    "energy": 2,
    "estimate_min": 45,
    "source": "manual",
    "created_at": "2030-11-20T12:00:00Z",
    "updated_at": "2030-11-21T12:30:15Z",
    "tags": [
      "ops",
      "writing"
    ]
  },
  "operation_position": {
    "generation": "g-1",
    "seq": 42
  }
}
`;

it("has the extra key on every object the printer could copy", () => {
  const injected = withExtras(task);
  expect(JSON.stringify(injected).split(extra).length - 1).toBe(
    objectCount(task),
  );
  // The Task, three attachments, the Occurrence and its time, the remaining energy, two search spans, the two times.
  expect(objectCount(task)).toBe(11);
});

it("prints a Task, with its warnings and position, in candidate 15's key order", () => {
  expect(printed(task, cut, write, "json")).toBe(golden);
});

it.each(["json", "md", "table"] as const)(
  "prints the same %s bytes for a Task, its cut and its write reply with an extra key on every object",
  (format) => {
    expect(
      printed(withExtras(task), withExtras(cut), withExtras(write), format),
    ).toBe(printed(task, cut, write, format));
  },
);

it.each(["json", "md", "table"] as const)(
  "prints the same %s bytes for a List of Tasks with an extra key on every object",
  (format) => {
    const rows = (source: typeof task, around: typeof cut) =>
      renderList(taskOutputRows([source], around), format, { status: "open" });
    expect(rows(withExtras(task), withExtras(cut))).toBe(rows(task, cut));
  },
);

it("prints a List row as the Task view `show` prints, key for key", () => {
  const list = JSON.parse(
    renderList(taskOutputRows([task], cut), "json", {}),
  ) as { tasks: unknown[] };
  const shown = JSON.parse(printed(task, cut, write, "json")) as {
    task: unknown;
  };
  expect(JSON.stringify(list.tasks[0])).toBe(JSON.stringify(shown.task));
});

it("prints the same Review and Export JSON for a Task with an extra key on every object", () => {
  const rows = (source: typeof task, around: typeof cut) =>
    taskOutputRows([source], around);
  expect(
    renderReviewRows(
      rows(withExtras(task), withExtras(cut)),
      "daily",
      "json",
      "now",
    ),
  ).toBe(renderReviewRows(rows(task, cut), "daily", "json", "now"));
  expect(
    renderExport(
      rows(withExtras(task), withExtras(cut)),
      "json",
      "now",
      "all",
      "default",
    ),
  ).toBe(renderExport(rows(task, cut), "json", "now", "all", "default"));
});
