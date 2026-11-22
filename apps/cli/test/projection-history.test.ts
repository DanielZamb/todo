import { OpLogEntry } from "@todo/contract";
import { Schema } from "effect";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { freezeShape, mapStructs } from "../src/freeze-shape.ts";
import { historyKeys, OpLogEntry15 } from "../src/history-shape.ts";
import { renderHistory } from "../src/task-output.ts";
import { extra, objectCount, withExtras } from "./extras.ts";
import { entries } from "./history-fixtures.ts";

// P2 56ed3610, the History family (`todo history`): candidate 15 prints the entries through `encodeResponse(HistoryResponse)`
// (presentation.ts:212): a schema encode of `OpLogEntry` (events.ts:348), so a key it does not name is dropped and every
// nested object comes out in its order. An entry of every kind (committed and rejected), with an extra key on EVERY object at
// EVERY depth, must print the same bytes as without it, in JSON, Markdown and table.
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2030-01-01T00:00:00.000Z"));
});
afterEach(() => vi.useRealTimers());

it("has an entry of every kind and the extra key on every object of each", () => {
  const kinds = new Set(entries.map(({ event }) => event.kind));
  expect([...kinds].sort()).toEqual(
    [
      "AttachmentAdded",
      "AttachmentRemoved",
      "AuthAttemptRejected",
      "AuthChanged",
      "DatabaseRestored",
      "DependencyAdded",
      "DependencyRemoved",
      "ProfileDeleted",
      "ProfileDeletionRejected",
      "ReminderFired",
      "TaskAttemptRejected",
      "TaskCancelled",
      "TaskCompleted",
      "TaskCreated",
      "TaskDeleted",
      "TaskEdited",
      "TaskHistoryRedacted",
      "TaskMovedIn",
      "TaskMovedOut",
      "TaskPurged",
      "TaskReopened",
      "TaskReverted",
    ].sort(),
  );
  expect(JSON.stringify(withExtras(entries)).split(extra).length - 1).toBe(
    objectCount(entries),
  );
});

it.each(["json", "md", "table"] as const)(
  "prints the same %s bytes for entries with an extra key on every object",
  (format) => {
    expect(renderHistory(withExtras(entries), format)).toBe(
      renderHistory(entries, format),
    );
  },
);

// An entry that carries every nested shape, in candidate 15's key order: the Dependency changes, then the event's keys, and a
// Task snapshot whose `entity_version` and `row_version` follow `profile_id` (entities.ts:93).
const golden = `{
  "generated_at": "2030-01-01T00:00:00Z",
  "entries": [
    {
      "seq": 2,
      "actor": "0123456789abcdef0123456789abcdef",
      "profile": "profile-1",
      "from_version": 3,
      "event": {
        "dependencies": {
          "added": [
            {
              "profile_id": "profile-1",
              "dependent_id": "5c1f3a7e-0b1c-4d2e-9a3b-111111111111",
              "blocker_id": "5c1f3a7e-0b1c-4d2e-9a3b-222222222222"
            }
          ],
          "removed": [
            {
              "profile_id": "profile-1",
              "dependent_id": "5c1f3a7e-0b1c-4d2e-9a3b-111111111111",
              "blocker_id": "5c1f3a7e-0b1c-4d2e-9a3b-333333333333"
            }
          ],
          "versions": [
            {
              "id": "5c1f3a7e-0b1c-4d2e-9a3b-111111111111",
              "from_version": 1,
              "to_version": 2,
              "updated_at": "2030-11-24T14:00:00.000Z"
            }
          ]
        },
        "entity_version": 2,
        "occurred_at": "2030-11-24T14:00:00.000Z",
        "kind": "TaskCreated",
        "task": {
          "title": "Prepare launch notes",
          "description": "Summarize the headline changes",
          "project_id": "project-1",
          "priority": "P1",
          "scheduled_at": {
            "kind": "instant",
            "utc": "2030-11-24T14:00:00.000Z",
            "time_zone": "America/Bogota"
          },
          "due_at": {
            "kind": "date",
            "date": "2030-11-25"
          },
          "energy": 2,
          "estimate_min": 45,
          "source": "manual",
          "tags": [
            "tag-1"
          ],
          "attachments": [
            {
              "id": "attachment-1",
              "name": "notes.txt",
              "label": "notes",
              "added_at": "2030-11-24T14:00:00.000Z",
              "kind": "file",
              "path": "/tmp/fixture-notes.txt"
            },
            {
              "id": "attachment-2",
              "added_at": "2030-11-24T14:00:00.000Z",
              "kind": "image",
              "path": "/tmp/fixture-image.png",
              "byte_size": 2048
            },
            {
              "id": "attachment-3",
              "label": "ticket",
              "added_at": "2030-11-24T14:00:00.000Z",
              "kind": "link",
              "url": "https://example.test/ticket/27"
            }
          ],
          "external_id": "release-planning-27",
          "id": "5c1f3a7e-0b1c-4d2e-9a3b-111111111111",
          "profile_id": "profile-1",
          "entity_version": 1,
          "row_version": 3,
          "status": "open",
          "occurrence": null,
          "created_at": "2030-11-24T14:00:00.000Z",
          "updated_at": "2030-11-24T14:00:00.000Z",
          "completed_at": null,
          "deleted_at": null
        },
        "series": {
          "id": "series-1",
          "profile_id": "profile-1",
          "entity_version": 1,
          "row_version": 2,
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
                "date": "2030-11-25"
              }
            ]
          },
          "task": {
            "title": "Prepare launch notes",
            "description": null,
            "project_id": "project-1",
            "priority": "P1",
            "scheduled_at": {
              "kind": "instant",
              "utc": "2030-11-24T14:00:00.000Z",
              "time_zone": "America/Bogota"
            },
            "due_at": null,
            "energy": null,
            "estimate_min": null,
            "source": "manual",
            "tags": [
              "tag-1"
            ]
          },
          "created_at": "2030-11-24T14:00:00.000Z",
          "updated_at": "2030-11-24T14:00:00.000Z",
          "deleted_at": null
        },
        "project": {
          "id": "project-1",
          "profile_id": "profile-1",
          "name": "Launch",
          "created_at": "2030-11-24T14:00:00.000Z",
          "updated_at": "2030-11-24T14:00:00.000Z"
        },
        "tags": [
          {
            "id": "tag-1",
            "profile_id": "profile-1",
            "name": "writing"
          }
        ]
      },
      "to_version": 4,
      "outcome": "committed",
      "reason": null
    }
  ]
}
`;

it("prints a TaskCreated entry, with its snapshot, Series, Project, Tags and Dependency changes, in candidate 15's key order", () => {
  expect(renderHistory([entries[1] as never], "json")).toBe(golden);
});

// The rebuilt schema's structs: every key list it prints is one of the table's, and every list of the table is used.
const printedLists = () => {
  const lists: string[][] = [];
  mapStructs(OpLogEntry15, (fields) => {
    lists.push(Object.keys(fields));
    return fields;
  });
  return lists.map((list) => JSON.stringify(list));
};

it("prints every struct of an entry with one of candidate 15's key lists, and uses each of them", () => {
  const table = historyKeys.map((list) => JSON.stringify(list));
  expect(new Set(table).size).toBe(table.length);
  const used = printedLists();
  expect(used.filter((list) => !table.includes(list))).toEqual([]);
  expect(table.filter((list) => !used.includes(list))).toEqual([]);
});

it("keeps a Task snapshot's `entity_version` and `row_version` after `profile_id`, as candidate 15's Task does", () => {
  const snapshot = historyKeys.find(
    (list) =>
      list.includes("row_version") && list.includes("legacy_series_detached"),
  );
  expect(snapshot?.slice(11, 17)).toEqual([
    "external_id",
    "id",
    "profile_id",
    "entity_version",
    "row_version",
    "status",
  ]);
});

// A contract that has GROWN: every struct of OpLogEntry with one more optional field, as the server adds one. Cut to the
// table, it must print nothing new; uncut, it prints the field (the positive control).
const added = "zz_added";
const grown = mapStructs(OpLogEntry, (fields) => ({
  ...fields,
  [added]: Schema.optionalKey(Schema.String),
}));
const frozenGrown = freezeShape(grown, historyKeys);
const encoded = (schema: Schema.Constraint, value: unknown) =>
  JSON.stringify(Schema.encodeSync(schema as never)(value as never));

it("is a positive control: the grown contract prints its new key when nothing cuts it", () => {
  expect(encoded(grown, withExtras(entries[1], added))).toContain(added);
});

it.each(entries.map((entry) => [entry.event.kind, entry.seq, entry] as const))(
  "drops a key every struct of the %s entry (seq %d) has gained",
  (_kind, _seq, entry) => {
    expect(encoded(frozenGrown, withExtras(entry, added))).toBe(
      encoded(OpLogEntry15, entry),
    );
  },
);
