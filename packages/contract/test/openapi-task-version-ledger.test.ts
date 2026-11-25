import { readFileSync } from "node:fs";
import { describe, expect, it } from "@effect/vitest";
import document from "@todo/contract/openapi.json";
import { describeErrorResponse, type ErrorResponse } from "./error-bodies.ts";

type SchemaNode = {
  readonly $ref?: string;
  readonly anyOf?: readonly SchemaNode[];
  readonly oneOf?: readonly SchemaNode[];
  readonly type?: string;
  readonly const?: unknown;
  readonly enum?: readonly unknown[];
  readonly items?: SchemaNode;
  readonly properties?: Readonly<Record<string, SchemaNode>>;
};

const components = document.components.schemas as Readonly<
  Record<string, SchemaNode>
>;

function resolveSchema(node: SchemaNode | undefined): SchemaNode | undefined {
  let current = node;
  while (current?.$ref) {
    const prefix = "#/components/schemas/";
    if (!current.$ref.startsWith(prefix)) {
      throw new Error(`Unsupported OpenAPI $ref: ${current.$ref}`);
    }
    const name = current.$ref.slice(prefix.length);
    const target = Object.hasOwn(components, name)
      ? components[name]
      : undefined;
    if (!target) {
      throw new Error(`Unresolved OpenAPI $ref: ${current.$ref}`);
    }
    current = target;
  }
  return current;
}

function alternatives(node: SchemaNode | undefined): readonly SchemaNode[] {
  const resolved = resolveSchema(node);
  if (!resolved) return [];
  if (resolved.anyOf) return resolved.anyOf.flatMap(alternatives);
  if (resolved.oneOf) return resolved.oneOf.flatMap(alternatives);
  return [resolved];
}

function collectSchemasAtPath(
  root: SchemaNode | undefined,
  segments: readonly string[],
): readonly SchemaNode[] {
  let current: readonly (SchemaNode | undefined)[] = [root];
  for (const seg of segments) {
    const next: SchemaNode[] = [];
    for (const candidate of current) {
      for (const alt of alternatives(candidate)) {
        if (seg === "item") {
          if (alt.items) next.push(alt.items);
        } else {
          const propKey = seg.replace(/-/g, "_");
          const props = alt.properties;
          if (props && Object.hasOwn(props, seg)) {
            const prop = props[seg];
            if (prop) next.push(prop);
          } else if (props && Object.hasOwn(props, propKey)) {
            const prop = props[propKey];
            if (prop) next.push(prop);
          }
        }
      }
    }
    current = next;
  }
  return current.flatMap(alternatives);
}

const operationResponses = new Map<
  string,
  Readonly<Record<string, ErrorResponse | undefined>>
>();
for (const methods of Object.values(document.paths)) {
  for (const op of Object.values(methods as Record<string, unknown>)) {
    const operation = op as {
      readonly operationId?: string;
      readonly responses?: Readonly<Record<string, ErrorResponse | undefined>>;
    };
    if (operation.operationId && operation.responses) {
      operationResponses.set(operation.operationId, operation.responses);
    }
  }
}

describe("M7-1 OpenAPI task-version & delete-422 ledger verification", () => {
  it("verifies all 96 http-openapi-error-* rows are absent or narrowed in openapi.json", () => {
    const tsvPath = new URL(
      "../../../harness/ledger/data/task-version.tsv",
      import.meta.url,
    );
    const lines = readFileSync(tsvPath, "utf8").trim().split("\n").slice(1);
    const rows = lines
      .map((line) => line.split("\t"))
      .filter(
        ([id, , , scenario]) =>
          Boolean(id?.startsWith("http.")) &&
          Boolean(scenario?.startsWith("http-openapi-error-")),
      );

    expect(rows).toHaveLength(96);
    expect(new Set(rows.map((cols) => cols[3])).size).toBe(61);

    let statusAbsent = 0;
    let propertyAbsent = 0;
    let latestNullOnly = 0;

    for (const cols of rows) {
      const id = cols[0];
      expect(id).toBeDefined();
      const parts = id?.split(".") ?? [];
      const opSlug = parts[2] ?? "";
      const status = parts[3] ?? "";
      const segments = parts.slice(4);

      const matches = [...operationResponses.keys()].filter(
        (opId) => opId.toLowerCase().replace(".", "-") === opSlug,
      );
      expect(matches).toHaveLength(1);
      const responses = operationResponses.get(matches[0] ?? "");
      expect(responses).toBeDefined();

      const response = responses?.[status];
      if (!response) {
        statusAbsent++;
        continue;
      }

      const jsonSchema = response.content?.["application/json"]?.schema;
      expect(jsonSchema).toBeDefined();
      const resolved = collectSchemasAtPath(jsonSchema, segments);

      if (resolved.length === 0) {
        propertyAbsent++;
      } else {
        expect(segments[segments.length - 1]).toBe("latest");
        expect(resolved.every((node) => node.type === "null")).toBe(true);
        latestNullOnly++;
      }
    }

    expect(statusAbsent).toBe(52);
    expect(propertyAbsent).toBe(42);
    expect(latestNullOnly).toBe(2);
    expect(statusAbsent + propertyAbsent + latestNullOnly).toBe(96);
  });

  it("verifies Q2 Option A: tasks.delete 422 declares exactly [has_dependencies, InvalidTaskInput] without Task-bearing fields", () => {
    const deleteResponses = operationResponses.get("tasks.delete");
    expect(deleteResponses).toBeDefined();
    const delete422 = deleteResponses?.["422"];
    expect(delete422).toBeDefined();
    if (!delete422) throw new Error("Missing tasks.delete 422 response");

    const variants = describeErrorResponse(delete422);
    expect(variants).toHaveLength(2);

    const schema = delete422.content?.["application/json"]?.schema;
    const rawRefs =
      schema && "$ref" in schema
        ? alternatives(schema)
        : (schema?.anyOf ?? schema?.oneOf ?? []);
    const refNames = (rawRefs as readonly SchemaNode[])
      .map((node) => node.$ref?.replace("#/components/schemas/", "") ?? null)
      .filter((name): name is string => name !== null);
    expect(refNames).toContain("InvalidTaskInput");

    const leafVariants = alternatives(schema);
    expect(leafVariants).toHaveLength(2);
    expect(
      leafVariants.some((variant) =>
        alternatives(variant.properties?.code).some(
          (c) =>
            c.const === "has_dependencies" ||
            c.enum?.includes("has_dependencies") === true,
        ),
      ),
    ).toBe(true);

    expect(collectSchemasAtPath(schema, ["latest"])).toHaveLength(0);
    expect(
      collectSchemasAtPath(schema, ["details", "blockers", "item"]),
    ).toHaveLength(0);
    expect(
      collectSchemasAtPath(schema, ["details", "done-dependents", "item"]),
    ).toHaveLength(0);
  });
});
