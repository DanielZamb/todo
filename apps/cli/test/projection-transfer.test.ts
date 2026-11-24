import { Schema } from "effect";
import { afterAll, expect, it, vi } from "vitest";
import {
  cutDetails,
  detailKeys,
  detailSources,
  RowDetails,
} from "../src/error-shape.ts";
import { mapStructs } from "../src/freeze-shape.ts";
import type { Format } from "../src/output.ts";
import { renderTransfer } from "../src/task-transfer.ts";
import { TransferPrint, TransferRow } from "../src/transfer-schema.ts";
import { extra, withExtras } from "./extras.ts";
import { removed } from "./projection-fixtures.ts";
import { transferGoldens } from "./transfer-goldens.ts";
import {
  build,
  dependencyErrors,
  lookupDetails,
} from "./transfer-scenarios.ts";

// P2 56ed3610, the Transfer family (`todo move` and `todo copy`): candidate 15 prints the batch through `encodeResponse
// (TransferResponse, report)` (main.ts:1158), whose rows and `details` are closed schemas (transfer-schema.ts:14, 34).
// Every object the command meets (the reply that moved a Task, the reply that previewed a Copy, a refusal's body with a
// Dependency error or an `external_id` conflict, the Task that changed) carries an extra key here, at every depth, and the
// bytes must be the same, in JSON, Markdown and table.
// The reports are stamped when they are built, so both sets are built on the same clock.
vi.useFakeTimers();
vi.setSystemTime(new Date("2030-01-01T00:00:00.000Z"));
const clean = build(false);
const dirty = build(true);
const names = Object.keys(clean);
afterAll(() => vi.useRealTimers());

it("builds a report for each kind of row, and the extra key reaches the objects the command keeps", () => {
  expect(names).toEqual([
    "moved",
    "previewed",
    "conflict",
    "conflict without attachments",
    "not found",
    "not listed",
    "external id",
    "unknown details",
    ...Object.keys(dependencyErrors).map((name) => `dependency ${name}`),
  ]);
  // The reply's edges and Version changes are kept as they came, so they still hold the key; the printer is what drops it.
  for (const name of ["moved", "previewed"])
    expect(JSON.stringify(dirty[name]?.rows)).toContain(extra);
  expect(JSON.stringify(clean.moved?.rows)).not.toContain(extra);
});

const printed = (scenarios: typeof clean, name: string, format: Format) => {
  const scenario = scenarios[name];
  if (!scenario) throw new Error(`no scenario called ${name}`);
  return renderTransfer(scenario.report, scenario.failed, format);
};

it.each(names)(
  "prints the same JSON bytes for %s with an extra key on every object",
  (name) => {
    expect(printed(dirty, name, "json")).toBe(printed(clean, name, "json"));
  },
);

it.each(names)(
  "prints the same Markdown and table text for %s with an extra key on every object",
  (name) => {
    for (const format of ["md", "table"] as const)
      expect(printed(dirty, name, format)).toBe(printed(clean, name, format));
  },
);

// Candidate 15's lines (main.ts:1160): one per Task, the lines of the Dependencies a move removed under it, and, for a failed
// batch, the exit line. Markdown and table print the same.
it.each(["md", "table"] as const)(
  "prints candidate 15's lines in %s",
  (format) => {
    const task = "5c1f3a7e-0b1c-4d2e-9a3b-111111111111";
    expect(printed(clean, "moved", format)).toBe(
      `${task}: moved -> ${task} (Occurrence becomes a plain Task)\n${task} depended on 5c1f3a7e-0b1c-4d2e-9a3b-222222222222\n5c1f3a7e-0b1c-4d2e-9a3b-333333333333 depended on ${task}\n`,
    );
    expect(printed(clean, "conflict", format)).toBe(
      `${task}: moved -> ${task} (Occurrence becomes a plain Task)\n${task} depended on 5c1f3a7e-0b1c-4d2e-9a3b-222222222222\n5c1f3a7e-0b1c-4d2e-9a3b-333333333333 depended on ${task}\n${task}: conflict (current Version 3)\nerror 4 - Conflict\n`,
    );
    expect(printed(clean, "previewed", format)).toBe(
      `${task}: dry-run (2 managed images, 70 bytes)\n${task} depended on 5c1f3a7e-0b1c-4d2e-9a3b-222222222222\n5c1f3a7e-0b1c-4d2e-9a3b-333333333333 depended on ${task}\n`,
    );
  },
);

// Each report in candidate 15's key order: a row (the keys of `TransferResult`), then the failure fields, then, for the
// rewrite, the position. One line each, read from the printed JSON.
it("lists exactly the scenarios it has goldens for", () => {
  expect(Object.keys(transferGoldens)).toEqual(names);
});

it.each(names)("prints %s in candidate 15's key order", (name) => {
  expect(JSON.stringify(JSON.parse(printed(clean, name, "json")))).toBe(
    transferGoldens[name],
  );
});

it("leaves out the details of a body that names none of candidate 15's, and still prints the row", () => {
  const [row] = JSON.parse(printed(clean, "unknown details", "json")).results;
  expect(Object.keys(row)).toEqual([
    "source_id",
    "target_id",
    "outcome",
    "occurrence_as_plain_task",
    "current_version",
    "message",
  ]);
});

// The schemas: a row is candidate 15's `TransferResult`, the response its `TransferResponse` and the position the rewrite's.
it("names the keys of a row and of the response in candidate 15's order", () => {
  expect(Object.keys(TransferRow.fields)).toEqual([
    "source_id",
    "target_id",
    "outcome",
    "occurrence_as_plain_task",
    "managed_image_count",
    "managed_image_bytes",
    "current_version",
    "message",
    "details",
    "removed_dependencies",
    "affected_versions",
  ]);
  expect(Object.keys(TransferPrint.fields)).toEqual([
    "generated_at",
    "dry_run",
    "results",
    "exit_code",
    "exit_meaning",
    "code",
    "message",
    "details",
    "operation_position",
  ]);
});

// The structs of a row's `details`: each key list is one of the table's. The table's other lists are the Version change and
// the position, which a row prints through `removed_dependencies`, `affected_versions` and the batch's position.
it("cuts the details of a row to candidate 15's lists", () => {
  const lists: string[] = [];
  mapStructs(RowDetails, (fields) => {
    lists.push(JSON.stringify(Object.keys(fields)));
    return fields;
  });
  const table = detailKeys.map((list) => JSON.stringify(list));
  expect(lists.filter((list) => !table.includes(list))).toEqual([]);
  expect(
    table.filter(
      (list) =>
        !lists.includes(list) &&
        list !== '["id","from_version","to_version","updated_at"]' &&
        list !== '["generation","seq"]',
    ),
  ).toEqual([]);
});

// A contract that has GROWN: every struct of the details with one more optional field, as the server adds one.
const added = "zz_added";
const grown = mapStructs(detailSources, (fields) => ({
  ...fields,
  [added]: Schema.optionalKey(Schema.String),
}));
const detailValues = {
  "external id": {
    external_id: "release-planning-27",
    profile_id: "profile-1",
  },
  lookup: lookupDetails,
  ...Object.fromEntries(
    Object.entries(dependencyErrors).map(([name, error]) => [
      name,
      error.details,
    ]),
  ),
} as Record<string, unknown>;
const encoded = (schema: Schema.Constraint, value: unknown) =>
  JSON.stringify(Schema.encodeSync(schema as never)(value as never));

it("is a positive control: the grown details print their new key when nothing cuts them", () => {
  expect(encoded(grown, withExtras(detailValues.blocked, added))).toContain(
    added,
  );
});

it.each(Object.keys(detailValues))(
  "drops a key every struct of the details %s has gained",
  (name) => {
    expect(
      encoded(cutDetails(grown), withExtras(detailValues[name], added)),
    ).toBe(encoded(RowDetails, detailValues[name]));
  },
);

it("prints the first transfer position the rewrite adds, after the failure fields", () => {
  const report = JSON.parse(printed(clean, "conflict", "json"));
  expect(Object.keys(report).slice(-2)).toEqual([
    "details",
    "operation_position",
  ]);
  expect(report.operation_position).toEqual(removed.operation_position);
});
