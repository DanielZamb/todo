import { it } from "@effect/vitest";
import { ChangeEvent, Event, OperationEvent } from "@todo/contract";
import { Schema } from "effect";
import { expect } from "vitest";
import { before, instant, rejected } from "./fixture/data.ts";

it("round-trips a c15 TaskCreated snapshot and distinguishes committed from rejected frames", () => {
  const created = {
    entity_version: 1,
    occurred_at: instant,
    kind: "TaskCreated",
    task: before,
    series: null,
    project: null,
    tags: [],
  };
  expect(
    Schema.encodeSync(Event)(Schema.decodeUnknownSync(Event)(created)),
  ).toEqual(created);

  const operation = {
    id: "1",
    event: "operation",
    data: JSON.stringify({
      seq: 1,
      actor: "owner",
      profile: "work",
      from_version: null,
      to_version: 1,
      outcome: "committed",
      reason: null,
      event: created,
    }),
  };
  const encoded = Schema.encodeSync(ChangeEvent)(
    Schema.decodeUnknownSync(ChangeEvent)(operation),
  );
  expect(encoded).toMatchObject({ id: "1", event: "operation" });
  expect(JSON.parse(encoded.data)).toEqual(JSON.parse(operation.data));
  expect(() =>
    Schema.decodeUnknownSync(OperationEvent)({
      id: "3",
      event: "operation",
      data: JSON.stringify(rejected),
    }),
  ).toThrow();
});
