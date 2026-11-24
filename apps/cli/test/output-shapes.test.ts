import {
  OperationPosition,
  SeriesRule,
  Task,
  TaskRead,
  TaskWrite,
} from "@todo/contract";
import { Schema } from "effect";
import { expect, it } from "vitest";
import {
  attachmentView15,
  DependencyWarning15,
  dependencyWarning15,
  frozen,
  Occurrence15,
  OperationPosition15,
  occurrence15,
  operationPosition15,
  Recurrence15,
  RemainingEnergy15,
  recurrence15,
  remainingEnergy15,
  SearchMatch15,
  searchMatch15,
  TaskTime15,
  taskTime15,
} from "../src/output-shapes.ts";

// P2 56ed3610: the shapes the CLI prints name their keys, in candidate 15's order, so a field the contract GAINS is not
// printed. A test cannot add a field to the contract, so each shape is built here from structs that have GROWN: the contract's
// own struct with one more optional field, as the server adds one. A shape that kept the whole struct would print it.
const added = "zz_added";
const grow = <Fields extends Schema.Struct.Fields>(struct: {
  readonly fields: Fields;
}) =>
  Schema.Struct({
    ...struct.fields,
    [added]: Schema.optionalKey(Schema.String),
  });
const printed = (schema: Schema.Constraint, value: unknown) =>
  JSON.stringify(Schema.encodeSync(schema as never)(value as never));
const grownValue = <T extends object>(value: T) => ({ ...value, [added]: "x" });

const [zoned, dated] = Task.fields.scheduled_at.members[0].members;
const [file, image, link] = Task.fields.attachments.schema.value.members;
const [many, redundant] =
  TaskWrite.fields.dependency_warnings.schema.value.members;
const energy = TaskRead.fields.remaining_energy.schema;
const match = TaskRead.fields.search_matches.schema.value;
const occurrence = TaskRead.fields.occurrence.members[0];
const recurrence = SeriesRule.fields.recurrence;

const instant = {
  kind: "instant",
  utc: "2030-11-24T14:00:00.000Z",
  time_zone: "America/Bogota",
};
const date = { kind: "date", date: "2030-11-24" };

// The key lists candidate 15's schemas have, in order (commit d9a9ef9a), as literals: each shape's keys must equal them.
it.each([
  [
    "TaskTime, an instant (time.ts:29)",
    Object.keys(zoned.fields),
    ["kind", "utc", "time_zone"],
  ],
  [
    "TaskTime, a date (time.ts:36)",
    Object.keys(dated.fields),
    ["kind", "date"],
  ],
  [
    "OccurrenceOrigin (entities.ts:85)",
    Object.keys(Occurrence15.fields),
    ["id", "series_id", "date", "time"],
  ],
  [
    "Recurrence (entities.ts:49)",
    Object.keys(Recurrence15.fields),
    ["dtstart", "rrule", "exdate"],
  ],
  [
    "RemainingEnergy (graph-contract.ts:8)",
    Object.keys(RemainingEnergy15.fields),
    ["energy", "unweighted"],
  ],
  [
    "SearchMatch (task-search.ts:4)",
    Object.keys(SearchMatch15.fields),
    ["field", "start", "end"],
  ],
  [
    "OperationPosition (committed-operations.ts:15)",
    Object.keys(OperationPosition15.fields),
    ["generation", "seq"],
  ],
] as const)(
  "keeps candidate 15's keys, in order, for %s",
  (_name, keys, expected) => {
    expect(keys).toEqual(expected);
  },
);

it("keeps candidate 15's keys for the time members, the warnings and the attachments", () => {
  expect(
    TaskTime15.members.map((member) => Object.keys(member.fields)),
  ).toEqual([
    ["kind", "utc", "time_zone"],
    ["kind", "date"],
  ]);
  expect(
    DependencyWarning15.members.map((member) => Object.keys(member.fields)),
  ).toEqual([
    ["code", "message", "dependent_id", "count"],
    ["code", "message", "dependent_id", "blocker_id", "path"],
  ]);
  const view = attachmentView15({ file, image, link }, { exists: Schema.Null });
  expect(view.members.map((member) => Object.keys(member.fields))).toEqual([
    ["id", "name", "label", "added_at", "kind", "path", "exists"],
    ["id", "name", "label", "added_at", "kind", "path", "byte_size", "exists"],
    ["id", "name", "label", "added_at", "kind", "url", "exists"],
  ]);
});

it("names only the keys it is given, in that order, with the struct's own annotations", () => {
  const source = Schema.Struct({
    c: Schema.Number,
    b: Schema.Number,
    a: Schema.Number,
    [added]: Schema.optionalKey(Schema.Number),
  }).annotate({ identifier: "Source", description: "A source" });
  const picked = frozen(source, ["a", "c"]);
  expect(Object.keys(picked.fields)).toEqual(["a", "c"]);
  expect(printed(picked, { c: 1, b: 2, a: 3, [added]: 4 })).toBe(
    '{"a":3,"c":1}',
  );
  expect(picked.ast.annotations).toEqual({
    identifier: "Source",
    description: "A source",
  });
});

const instantValue = grownValue(instant);
const dateValue = grownValue(date);

it("is a positive control: a struct that has grown prints its new key when nothing freezes it", () => {
  expect(printed(grow(zoned), instantValue)).toContain(added);
});

it("drops a key a time member has gained", () => {
  const shape = taskTime15(grow(zoned), grow(dated));
  expect(printed(shape, instantValue)).toBe(JSON.stringify(instant));
  expect(printed(shape, dateValue)).toBe(JSON.stringify(date));
});

it("drops a key an Occurrence and a Recurrence, and the times in them, have gained", () => {
  const time = taskTime15(grow(zoned), grow(dated));
  const origin = occurrence15(grow(occurrence), time);
  const first = {
    id: "o-1",
    series_id: "s-1",
    date: "2030-11-24",
    time: grownValue(date),
  };
  expect(printed(origin, grownValue(first))).toBe(
    JSON.stringify({
      id: "o-1",
      series_id: "s-1",
      date: "2030-11-24",
      time: date,
    }),
  );
  const rule = recurrence15(grow(recurrence), time);
  expect(
    printed(
      rule,
      grownValue({
        dtstart: grownValue(instant),
        rrule: "FREQ=DAILY",
        exdate: [grownValue(date)],
      }),
    ),
  ).toBe(
    JSON.stringify({ dtstart: instant, rrule: "FREQ=DAILY", exdate: [date] }),
  );
});

it("drops a key an attachment of each kind has gained", () => {
  const view = attachmentView15(
    { file: grow(file), image: grow(image), link: grow(link) },
    { exists: Schema.NullOr(Schema.Boolean) },
  );
  const common = { id: "a-1", added_at: "2030-11-20T12:00:00.000Z" };
  for (const member of [
    { ...common, kind: "file", path: "/tmp/a", exists: null },
    { ...common, kind: "image", path: "/tmp/a", byte_size: 9, exists: null },
    { ...common, kind: "link", url: "https://example.test/a", exists: null },
  ])
    expect(printed(view, grownValue(member))).toBe(JSON.stringify(member));
});

it("drops a key the remaining energy, a search match, a warning and the position have gained", () => {
  expect(
    printed(
      remainingEnergy15(grow(energy)),
      grownValue({ energy: 1, unweighted: 0 }),
    ),
  ).toBe('{"energy":1,"unweighted":0}');
  expect(
    printed(
      searchMatch15(grow(match)),
      grownValue({ field: "title", start: 0, end: 3 }),
    ),
  ).toBe('{"field":"title","start":0,"end":3}');
  const warning = dependencyWarning15(grow(many), grow(redundant));
  const advice =
    "This Task depends on 31 Tasks. That's a lot for one Task. It might be a whole Project, or it might be clearer to add a few intermediate Tasks that each depend on part of this work.";
  const count = {
    code: "many_dependencies",
    message: advice,
    dependent_id: "t-1",
    count: 31,
  };
  const path = {
    code: "redundant_dependency",
    message: "This Dependency is already implied by a longer path.",
    dependent_id: "t-1",
    blocker_id: "t-2",
    path: ["t-1", "t-3", "t-2"],
  };
  expect(printed(warning, grownValue(count))).toBe(JSON.stringify(count));
  expect(printed(warning, grownValue(path))).toBe(JSON.stringify(path));
  expect(
    printed(
      operationPosition15(grow(OperationPosition)),
      grownValue({ generation: "g", seq: 1 }),
    ),
  ).toBe('{"generation":"g","seq":1}');
});
