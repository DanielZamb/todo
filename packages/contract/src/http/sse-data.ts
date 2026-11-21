import { Schema } from "effect";

export function sseData<S extends Schema.Constraint>(schema: S) {
  return Schema.fromJsonString(schema).pipe(
    Schema.annotateEncoded({
      contentSchema: Schema.decodeUnknownSync(Schema.Json)(
        Schema.toJsonSchemaDocument(schema, {
          referencePolicy: () => undefined,
        }).schema,
      ),
    }),
  );
}
