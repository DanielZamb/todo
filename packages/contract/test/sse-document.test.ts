import { it } from "@effect/vitest";
import document from "@todo/contract/openapi.json";
import { JsonSchema, Schema, SchemaRepresentation } from "effect";
import { expect } from "vitest";
import { after, committed, rejected } from "./fixture/data.ts";

const definitions = Object.fromEntries(
  Object.entries(document.components.schemas).map(([name, schema]) => [
    name,
    JsonSchema.fromSchemaOpenApi3_1(schema).schema,
  ]),
);

const events =
  document.paths["/profiles/{profile}/events"].get.responses[200].content[
    "text/event-stream"
  ];
const patches =
  document.paths["/profiles/{profile}/patches"].get.responses[200].content[
    "text/event-stream"
  ];

function payload(
  kind: string,
  alternatives: typeof events.schema.anyOf | typeof patches.schema.anyOf,
) {
  const match = alternatives.find((entry) =>
    entry.properties.event.enum.includes(kind),
  );
  if (!match) throw new Error(`Missing event ${kind}`);
  if (!match.properties.data.contentSchema)
    throw new Error(`Missing contentSchema for ${kind}`);
  const root = JsonSchema.fromSchemaOpenApi3_1(
    match.properties.data.contentSchema,
  );
  const schema = SchemaRepresentation.fromJsonSchemaDocument(
    { ...root, definitions: { ...definitions, ...root.definitions } },
    { patterns: "apply" },
  );
  const validate = Schema.decodeUnknownOption(
    Schema.make<Schema.Codec<unknown, unknown>>(schema.ast),
    { onExcessProperty: "error" },
  );
  return (value: unknown) => validate(value)._tag === "Some";
}

it("serves exact inner JSON schemas for ready, reload and raw committed operations", () => {
  const ready = payload("ready", events.schema.anyOf);
  const reload = payload("reload", events.schema.anyOf);
  const operation = payload("operation", events.schema.anyOf);
  expect([ready(null), ready({}), ready("null")]).toEqual([true, false, false]);
  expect([
    reload({ generation: "initial", seq: 0 }),
    reload({ generation: "initial" }),
    reload({ generation: "initial", seq: -1 }),
    reload({ generation: "initial", seq: 0, extra: false }),
  ]).toEqual([true, false, false, false]);
  const { row_version, ...withoutRowVersion } = after;
  expect([
    operation(committed),
    operation(rejected),
    operation({
      ...committed,
      event: {
        ...committed.event,
        after: { ...withoutRowVersion, version: row_version },
      },
    }),
    operation({
      ...committed,
      event: { ...committed.event, after: { ...after, entity_version: 2 } },
    }),
  ]).toEqual([true, false, false, false]);
});

it("distinguishes the additive legacy stream from the closed Patch event set", () => {
  expect(events["x-effect-stream"].failureEvent).toBe(
    "effect/http-api/stream/failure",
  );
  expect(patches).not.toHaveProperty("x-effect-stream");
  expect(
    patches.schema.anyOf.map(({ properties, required }) => [
      properties.event.enum[0],
      required,
    ]),
  ).toEqual([
    ["bootstrap", ["event", "id", "data"]],
    ["patch", ["event", "id", "data"]],
    ["reset", ["event", "data"]],
  ]);
  const reset = payload("reset", patches.schema.anyOf);
  expect([
    reset({ kind: "reset", reason: "scope_changed" }),
    reset({ kind: "reset", reason: "revoked" }),
    reset({ kind: "reset", reason: "scope_changed", cursor: "hidden" }),
  ]).toEqual([true, false, false]);
});
