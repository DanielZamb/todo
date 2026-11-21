import { it } from "@effect/vitest";
import {
  ChangeEvent,
  Event,
  HistoricalTask,
  OperationEvent,
  OpLogEntry,
} from "@todo/contract";
import { Instant, TaskId } from "@todo/domain";
import {
  DependencyAdvice,
  Event as DomainEvent,
  HistoricalTask as DomainHistoricalTask,
  OpLogEntry as DomainOpLogEntry,
  dependencyErrorVariants,
} from "@todo/domain/history";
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

it("shares the persisted schemas and decodes legacy validation witnesses through either export", () => {
  expect(OpLogEntry).toBe(DomainOpLogEntry);
  expect(Event).toBe(DomainEvent);
  expect(HistoricalTask).toBe(DomainHistoricalTask);

  const witness = {
    code: "too_many_dependencies",
    generated_at: instant,
    message:
      "This Task depends on 14 Tasks. That's a lot for one Task. It might be a whole Project, or it might be clearer split under a few more parent Tasks.",
    details: { dependent_id: "task-1", count: 14, limit: 13 },
  };
  const legacy = {
    ...rejected,
    event: {
      ...rejected.event,
      details: { witness, truncated: false, total: 310 },
    },
  };
  const expected = {
    ...legacy,
    event: {
      ...legacy.event,
      details: {
        ...legacy.event.details,
        witness: {
          ...witness,
          exit_code: 2,
          exit_meaning: "validation or usage",
        },
      },
    },
  };
  expect(Schema.decodeUnknownSync(DomainOpLogEntry)(legacy)).toEqual(expected);
  expect(Schema.decodeUnknownSync(OpLogEntry)(legacy)).toEqual(expected);

  const cycle = dependencyErrorVariants(
    DomainHistoricalTask,
    DependencyAdvice,
  ).cycle;
  expect(
    cycle.make({
      code: "dependency_cycle",
      generated_at: Schema.decodeUnknownSync(Instant)(instant),
      message: "A loop",
      details: {
        dependent_id: TaskId.make("a"),
        blocker_id: TaskId.make("b"),
        path: [TaskId.make("a"), TaskId.make("b")],
      },
    }),
  ).toMatchObject({ exit_code: 2, exit_meaning: "validation or usage" });
});
