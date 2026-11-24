import { Schema } from "effect";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mapStructs } from "../src/freeze-shape.ts";
import {
  RemovePrint,
  RemoveResponse,
  removeBase,
  removeKeys,
  removeShape,
} from "../src/remove-shape.ts";
import { renderRemove } from "../src/task-output.ts";
import { extra, objectCount, withExtras } from "./extras.ts";
import { removed, removedNoPosition } from "./projection-fixtures.ts";

// P2 56ed3610, the Remove family (`todo rm`): candidate 15 prints its delete report as `JSON.stringify({ ...report, status:
// "deleted" })` (main.ts:1596), with the Task it holds: here the reply carries an extra key on EVERY object at EVERY depth
// (the Task, its attachments, its times and Occurrence, an edge, a Version change, the position), and the bytes must be the
// same, in JSON (pretty with a position, one line without it, as candidate 15's) and in Markdown and table.
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2030-01-01T00:00:00.000Z"));
});
afterEach(() => vi.useRealTimers());

it("has the extra key on every object of the reply", () => {
  expect(JSON.stringify(withExtras(removed)).split(extra).length - 1).toBe(
    objectCount(removed),
  );
  expect(objectCount(removed)).toBe(12);
});

it.each([
  ["with a position", removed],
  ["without one", removedNoPosition],
] as const)(
  "prints the same JSON bytes %s for a reply with an extra key on every object",
  (_name, reply) => {
    expect(renderRemove(withExtras(reply), "json")).toBe(
      renderRemove(reply, "json"),
    );
  },
);

it.each(["md", "table"] as const)(
  "prints the same %s bytes for a reply with an extra key on every object",
  (format) => {
    expect(renderRemove(withExtras(removed), format)).toBe(
      renderRemove(removed, format),
    );
  },
);

// The report in candidate 15's key order (the report, then `status`), the Task in the order of its schema, and, only when the
// reply has one, the position last.
const pretty = `{
  "generated_at": "2030-01-01T00:00:00Z",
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
      "tag-2",
      "tag-1"
    ],
    "attachments": [
      {
        "id": "attachment-1",
        "name": "notes.txt",
        "label": "notes",
        "added_at": "2030-11-20T12:01:00.000Z",
        "kind": "file",
        "path": "/tmp/fixture-notes.txt"
      },
      {
        "id": "attachment-2",
        "added_at": "2030-11-20T12:02:00.000Z",
        "kind": "image",
        "path": "/tmp/fixture-image.png",
        "byte_size": 2048
      },
      {
        "id": "attachment-3",
        "label": "ticket",
        "added_at": "2030-11-20T12:03:00.000Z",
        "kind": "link",
        "url": "https://example.test/ticket/27"
      }
    ],
    "external_id": "release-planning-27",
    "id": "5c1f3a7e-0b1c-4d2e-9a3b-111111111111",
    "profile_id": "profile-1",
    "version": 3,
    "status": "open",
    "occurrence": {
      "id": "occurrence-1",
      "series_id": "series-1",
      "date": "2030-11-24",
      "time": {
        "kind": "date",
        "date": "2030-11-24"
      }
    },
    "legacy_series_detached": true,
    "created_at": "2030-11-20T12:00:00.000Z",
    "updated_at": "2030-11-21T12:30:15.000Z",
    "completed_at": null,
    "deleted_at": "2030-11-22T10:00:00.000Z"
  },
  "removed_dependencies": [
    {
      "profile_id": "profile-1",
      "dependent_id": "5c1f3a7e-0b1c-4d2e-9a3b-111111111111",
      "blocker_id": "5c1f3a7e-0b1c-4d2e-9a3b-222222222222"
    },
    {
      "profile_id": "profile-1",
      "dependent_id": "5c1f3a7e-0b1c-4d2e-9a3b-333333333333",
      "blocker_id": "5c1f3a7e-0b1c-4d2e-9a3b-111111111111"
    }
  ],
  "affected_versions": [
    {
      "id": "5c1f3a7e-0b1c-4d2e-9a3b-333333333333",
      "from_version": 2,
      "to_version": 3,
      "updated_at": "2030-11-22T10:00:00.000Z"
    }
  ],
  "dependency_fingerprint": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "confirm_from_version": 3,
  "dry_run": false,
  "status": "deleted",
  "operation_position": {
    "generation": "g-1",
    "seq": 43
  }
}
`;
const compact = `{"generated_at":"2030-01-01T00:00:00Z","task":{"title":"Prepare launch notes","description":"Summarize the headline changes","project_id":"project-1","priority":"P1","scheduled_at":{"kind":"instant","utc":"2030-11-24T14:00:00.000Z","time_zone":"America/Bogota"},"due_at":{"kind":"date","date":"2030-11-25"},"energy":2,"estimate_min":45,"source":"manual","tags":["tag-2","tag-1"],"attachments":[{"id":"attachment-1","name":"notes.txt","label":"notes","added_at":"2030-11-20T12:01:00.000Z","kind":"file","path":"/tmp/fixture-notes.txt"},{"id":"attachment-2","added_at":"2030-11-20T12:02:00.000Z","kind":"image","path":"/tmp/fixture-image.png","byte_size":2048},{"id":"attachment-3","label":"ticket","added_at":"2030-11-20T12:03:00.000Z","kind":"link","url":"https://example.test/ticket/27"}],"external_id":"release-planning-27","id":"5c1f3a7e-0b1c-4d2e-9a3b-111111111111","profile_id":"profile-1","version":3,"status":"open","occurrence":{"id":"occurrence-1","series_id":"series-1","date":"2030-11-24","time":{"kind":"date","date":"2030-11-24"}},"legacy_series_detached":true,"created_at":"2030-11-20T12:00:00.000Z","updated_at":"2030-11-21T12:30:15.000Z","completed_at":null,"deleted_at":"2030-11-22T10:00:00.000Z"},"removed_dependencies":[{"profile_id":"profile-1","dependent_id":"5c1f3a7e-0b1c-4d2e-9a3b-111111111111","blocker_id":"5c1f3a7e-0b1c-4d2e-9a3b-222222222222"},{"profile_id":"profile-1","dependent_id":"5c1f3a7e-0b1c-4d2e-9a3b-333333333333","blocker_id":"5c1f3a7e-0b1c-4d2e-9a3b-111111111111"}],"affected_versions":[{"id":"5c1f3a7e-0b1c-4d2e-9a3b-333333333333","from_version":2,"to_version":3,"updated_at":"2030-11-22T10:00:00.000Z"}],"dependency_fingerprint":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","confirm_from_version":3,"dry_run":false,"status":"deleted"}
`;

it("prints the report, then status, then the position, with the Task in candidate 15's key order", () => {
  expect(renderRemove(removed, "json")).toBe(pretty);
});

it("prints one line, with no position, as candidate 15 does", () => {
  expect(renderRemove(removedNoPosition, "json")).toBe(compact);
});

// The cut schema's structs: each of its key lists is one of the table's, each is used, and the response is not the base.
it("cuts the response to candidate 15's lists", () => {
  const lists: string[] = [];
  mapStructs(RemoveResponse, (fields) => {
    lists.push(JSON.stringify(Object.keys(fields)));
    return fields;
  });
  const table = removeKeys.map((list) => JSON.stringify(list));
  const foreign = lists.filter(
    (list) =>
      !table.includes(list) && list.startsWith('["generated_at"') === false,
  );
  expect(foreign).toEqual([]);
  expect(table.filter((list) => !lists.includes(list))).toEqual([]);
  expect(RemoveResponse).not.toBe(removeBase);
  expect(Object.keys(RemovePrint.fields)).toEqual([
    "generated_at",
    "task",
    "removed_dependencies",
    "affected_versions",
    "dependency_fingerprint",
    "confirm_from_version",
    "dry_run",
    "status",
    "operation_position",
  ]);
});

// A reply that has GROWN: every struct of the response with one more optional field, as the server adds one.
const added = "zz_added";
// (The response struct itself is the CLI's own, not the contract's: only the structs inside it grow.)
const grown = mapStructs(removeBase, (fields) =>
  "generated_at" in fields
    ? fields
    : { ...fields, [added]: Schema.optionalKey(Schema.String) },
);
const encoded = (schema: Schema.Constraint, value: unknown) =>
  JSON.stringify(Schema.encodeSync(schema as never)(value as never));
const report = (reply: typeof removed) => ({
  generated_at: "2030-01-01T00:00:00Z",
  task: reply,
  removed_dependencies: reply.removed_dependencies,
  affected_versions: reply.affected_versions,
  dependency_fingerprint: "a".repeat(64),
  dry_run: false,
  status: "deleted",
});

it("is a positive control: the grown response prints its new key when nothing cuts it", () => {
  expect(encoded(grown, withExtras(report(removed), added))).toContain(added);
});

it("drops a key every struct of the response has gained", () => {
  expect(encoded(removeShape(grown), withExtras(report(removed), added))).toBe(
    encoded(RemoveResponse, report(removed)),
  );
});
