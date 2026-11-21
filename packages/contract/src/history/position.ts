import { Schema } from "effect";

export const OperationPosition = Schema.Struct({
  generation: Schema.String,
  seq: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
}).annotate({
  description:
    "Present: everything this request committed to History is at or below seq in generation (the generation that was current from the request's first commit until its reply). Compare it with a Catalog position or a stream id only when the generations are equal: then a Catalog whose position.seq is at least this seq reflects all of it. When the generations differ, or the field is absent, read to find out. Absence never means nothing changed; a dry run, a refusal, a concurrent Purge or restore, and History written outside the request (such as a sign-in) all leave it out.",
});
export type OperationPosition = typeof OperationPosition.Type;
export const operationPositionField = {
  operation_position: Schema.optionalKey(OperationPosition),
};
