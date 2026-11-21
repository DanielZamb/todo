import {
  JsonPointer,
  JsonSchema,
  Schema,
  SchemaIssue,
  SchemaRepresentation,
} from "effect";

export const fields = Schema.Record(Schema.String, Schema.Unknown);
export const schemaNode = Schema.Union([fields, Schema.Boolean]);
export type SchemaNode = typeof schemaNode.Type;

const scalar = Schema.Union([
  Schema.String,
  Schema.Finite,
  Schema.Boolean,
  Schema.Null,
]);
const primitiveType = Schema.Literals([
  "object",
  "array",
  "string",
  "number",
  "integer",
  "boolean",
  "null",
]);
const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const alternative = Schema.Array(schemaNode).check(Schema.isNonEmpty());
const keywords = Schema.Struct({
  $ref: Schema.optional(Schema.String),
  type: Schema.optional(
    Schema.Union([
      primitiveType,
      Schema.Array(primitiveType).check(Schema.isNonEmpty()),
    ]),
  ),
  const: Schema.optional(scalar),
  enum: Schema.optional(Schema.Array(scalar).check(Schema.isNonEmpty())),
  properties: Schema.optional(Schema.Record(Schema.String, schemaNode)),
  required: Schema.optional(Schema.Array(Schema.String)),
  additionalProperties: Schema.optional(schemaNode),
  items: Schema.optional(schemaNode),
  prefixItems: Schema.optional(alternative),
  anyOf: Schema.optional(alternative),
  oneOf: Schema.optional(alternative),
  allOf: Schema.optional(alternative),
  not: Schema.optional(Schema.Struct({})),
  minimum: Schema.optional(Schema.Finite),
  maximum: Schema.optional(Schema.Finite),
  exclusiveMinimum: Schema.optional(Schema.Finite),
  exclusiveMaximum: Schema.optional(Schema.Finite),
  minLength: Schema.optional(count),
  maxLength: Schema.optional(count),
  minItems: Schema.optional(count),
  maxItems: Schema.optional(count),
  pattern: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  examples: Schema.optional(Schema.Array(Schema.Json)),
  default: Schema.optional(Schema.Json),
  readOnly: Schema.optional(Schema.Boolean),
  writeOnly: Schema.optional(Schema.Boolean),
  deprecated: Schema.optional(Schema.Boolean),
});

const readKeywords = Schema.decodeUnknownSync(keywords, {
  onExcessProperty: "error",
});

function asObject(node: SchemaNode): JsonSchema.JsonSchema {
  return typeof node === "boolean" ? (node ? {} : { not: {} }) : node;
}

function checkKeywords(node: JsonSchema.JsonSchema) {
  for (const keyword of Object.keys(node)) {
    if (!Object.hasOwn(keywords.fields, keyword))
      throw new Error(`Unsupported response schema keyword "${keyword}"`);
  }
  readKeywords(node);
  return node;
}

const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1({
  leafHook: () => "Invalid value",
  checkHook: () => "Invalid value",
});

export function validateSchema(
  schema: Schema.Top,
  value: unknown,
  pointer: string,
) {
  try {
    // The pinned JSON Schema importer builds only synchronous, service-free checks.
    const decoder = Schema.make<Schema.Codec<unknown, unknown>>(schema.ast);
    Schema.decodeUnknownSync(decoder, { onExcessProperty: "error" })(value);
  } catch (cause) {
    if (!(cause instanceof Schema.SchemaError)) throw cause;
    const seen = new Set(
      formatIssues(cause.issue).issues.map(({ path }) =>
        (path ?? [])
          .map((token) => `/${JsonPointer.escapeToken(String(token))}`)
          .join(""),
      ),
    );
    const paths = [...seen].map((path) => pointer + path).join(", ");
    throw new Error(`${paths || pointer} does not satisfy served schema`);
  }
}

export function schemaCompiler(
  components: Readonly<Record<string, SchemaNode>>,
) {
  const definitions = Object.fromEntries(
    Object.entries(components).map(([name, schema]) => [
      name,
      JsonSchema.fromSchemaOpenApi3_1(asObject(schema)).schema,
    ]),
  );
  return (schema: SchemaNode) => {
    const root = JsonSchema.fromSchemaOpenApi3_1(asObject(schema));
    return SchemaRepresentation.fromJsonSchemaDocument(
      { ...root, definitions: { ...definitions, ...root.definitions } },
      { patterns: "apply", onEnter: checkKeywords },
    );
  };
}
