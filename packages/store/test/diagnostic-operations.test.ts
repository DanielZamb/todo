import { expect, it } from "@effect/vitest";
import { Instant } from "@todo/domain";
import {
  readNewestSeq,
  readOperationCounts,
  readOperationsSince,
  readRecentOperations,
} from "../src/diagnostics/operations.ts";
import { readProfileNames } from "../src/diagnostics/profiles.ts";
import { diagnosticDatabase } from "./diagnostic-database.ts";

const at = (utc: string) => ({ occurred_at: utc });

it("counts the rows, the committed ones and the rejected ones, and nothing in an empty log", () => {
  const { lease, profile, operation } = diagnosticDatabase();
  expect(readOperationCounts(lease)).toEqual({
    total: 0,
    committed: 0,
    rejected: 0,
  });
  profile("work");
  operation(
    { kind: "TaskCreated", ...at("2026-11-21T10:00:00.000Z") },
    { profile: "work" },
  );
  operation(
    { kind: "TaskCreated", ...at("2026-11-21T10:01:00.000Z") },
    { profile: "work" },
  );
  operation(
    {
      kind: "TaskAttemptRejected",
      attempted_kind: "TaskEdited",
      ...at("2026-11-21T10:02:00.000Z"),
    },
    { profile: "work", outcome: "rejected" },
  );
  expect(readOperationCounts(lease)).toEqual({
    total: 3,
    committed: 2,
    rejected: 1,
  });
});

it("counts the rows that happened after an Instant, not at it, by their own time", () => {
  const { lease, operation } = diagnosticDatabase();
  operation({ kind: "TaskCreated", ...at("2026-11-21T10:00:00.000Z") });
  operation({ kind: "TaskCreated", ...at("2026-11-21T10:00:30.000Z") });
  operation({ kind: "TaskCreated", ...at("2026-11-21T10:00:30.5Z") });
  operation({ kind: "TaskCreated", ...at("2026-11-21T10:01:00.000Z") });
  // Equal in time to the Instant below, but "...:30Z" sorts after "...:30.000Z" as text.
  operation({ kind: "TaskCreated", ...at("2026-11-21T10:00:30Z") });
  operation({ kind: "AuthChanged" });
  expect(
    readOperationsSince(lease, Instant.make("2026-11-21T10:00:30.000Z")),
  ).toBe(2);
  expect(
    readOperationsSince(lease, Instant.make("2026-11-21T09:00:00.000Z")),
  ).toBe(5);
  expect(
    readOperationsSince(lease, Instant.make("2026-11-21T11:00:00.000Z")),
  ).toBe(0);
});

it("reads the newest seq, 0 when the log is empty", () => {
  const { lease, operation } = diagnosticDatabase();
  expect(readNewestSeq(lease)).toBe(0);
  operation({ kind: "TaskCreated" });
  const last = operation({ kind: "TaskCreated" });
  expect(readNewestSeq(lease)).toBe(last);
});

it("lists the newest operations first, at most the limit, with the profile, outcome and time", () => {
  const { lease, profile, operation } = diagnosticDatabase();
  profile("work");
  const first = operation(
    { kind: "TaskCreated", ...at("2026-11-21T10:00:00.000Z") },
    { profile: "work" },
  );
  const second = operation(
    { kind: "TaskEdited", ...at("2026-11-21T10:01:00.000Z") },
    { profile: "work" },
  );
  const third = operation({
    kind: "AuthChanged",
    ...at("2026-11-21T10:02:00.000Z"),
  });
  expect(readRecentOperations(lease)).toEqual([
    {
      seq: third,
      type: "AuthChanged",
      profile: null,
      outcome: "committed",
      time: "2026-11-21T10:02:00.000Z",
    },
    {
      seq: second,
      type: "TaskEdited",
      profile: "work",
      outcome: "committed",
      time: "2026-11-21T10:01:00.000Z",
    },
    {
      seq: first,
      type: "TaskCreated",
      profile: "work",
      outcome: "committed",
      time: "2026-11-21T10:00:00.000Z",
    },
  ]);
  expect(readRecentOperations(lease, 2).map(({ seq }) => seq)).toEqual([
    third,
    second,
  ]);
});

it("names a rejected attempt and a redacted row by the kind that was attempted, or else the kind it was", () => {
  const { lease, profile, operation } = diagnosticDatabase();
  profile("work");
  operation(
    {
      kind: "TaskAttemptRejected",
      attempted_kind: "TaskMoved",
      ...at("2026-11-21T10:00:00.000Z"),
    },
    { profile: "work", outcome: "rejected" },
  );
  operation(
    {
      kind: "TaskHistoryRedacted",
      attempted_kind: "TaskPurged",
      original_kind: "TaskEdited",
      ...at("2026-11-21T10:01:00.000Z"),
    },
    { profile: "work" },
  );
  operation(
    {
      kind: "TaskHistoryRedacted",
      attempted_kind: null,
      original_kind: "ReminderFired",
      ...at("2026-11-21T10:02:00.000Z"),
    },
    { profile: "work" },
  );
  expect(readRecentOperations(lease).map(({ type }) => type)).toEqual([
    "ReminderFired",
    "TaskPurged",
    "TaskMoved",
  ]);
});

it("calls a row that names no kind Unknown, and leaves its time empty, rather than failing the read", () => {
  const { lease, operation } = diagnosticDatabase();
  operation({ note: "no kind" });
  expect(readRecentOperations(lease)).toEqual([
    {
      seq: 1,
      type: "Unknown",
      profile: null,
      outcome: "committed",
      time: null,
    },
  ]);
});

it("lists the Profiles in use and the deleted ones by name, each list limited and counting what it left out", () => {
  const { lease, profile, operation } = diagnosticDatabase();
  // The ids sort the other way round from the names.
  profile("y", "Beta");
  profile("z", "Alpha");
  profile("x", "Gamma");
  profile("q", "Delta");
  profile("p", "Epsilon");
  operation(
    { kind: "ProfileDeleted", ...at("2026-11-21T10:00:00.000Z") },
    { profile: "q" },
  );
  operation(
    { kind: "ProfileDeleted", ...at("2026-11-21T10:00:00.000Z") },
    { profile: "p" },
  );
  operation(
    { kind: "ProfileDeleted", ...at("2026-11-21T10:00:00.000Z") },
    { profile: "x", outcome: "rejected" },
  );
  expect(readProfileNames(lease)).toEqual({
    active: [
      { id: "z", name: "Alpha" },
      { id: "y", name: "Beta" },
      { id: "x", name: "Gamma" },
    ],
    omittedActive: 0,
    deleted: [
      { id: "q", name: "Delta" },
      { id: "p", name: "Epsilon" },
    ],
    omittedDeleted: 0,
  });
  const limited = readProfileNames(lease, 1);
  expect(limited.active).toEqual([{ id: "z", name: "Alpha" }]);
  expect(limited.omittedActive).toBe(2);
  expect(limited.deleted).toEqual([{ id: "q", name: "Delta" }]);
  expect(limited.omittedDeleted).toBe(1);
});
