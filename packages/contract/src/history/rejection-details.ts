import { Effect, Schema } from "effect";
import {
  DependencyAdvice,
  dependencyErrorVariants,
} from "../task/dependencies.ts";
import { HistoricalTask } from "./task-snapshot.ts";

const historicalAdvice = Schema.Union([
  DependencyAdvice,
  Schema.String.check(
    Schema.isPattern(
      /^This Task depends on [0-9]+ Tasks[.] That's a lot for one Task[.] It might be a whole Project, or it might be clearer split under a few more parent Tasks[.]$/u,
    ),
  ),
]);

const StoredDependencyError = Schema.Union(
  Object.values(dependencyErrorVariants(HistoricalTask, historicalAdvice)).map(
    (member) =>
      Schema.Struct({
        ...member.fields,
        exit_code: Schema.Literal(2).pipe(
          Schema.withDecodingDefaultKey(Effect.succeed(2)),
        ),
        exit_meaning: Schema.Literal("validation or usage").pipe(
          Schema.withDecodingDefaultKey(Effect.succeed("validation or usage")),
        ),
      }),
  ),
).annotate({ identifier: "StoredDependencyError" });

export const RejectionDetails = Schema.Union([
  Schema.Struct({
    witness: StoredDependencyError,
    truncated: Schema.Literal(false),
    total: Schema.Int,
  }),
  Schema.Struct({
    witness: Schema.Null,
    truncated: Schema.Literal(true),
    total: Schema.Int,
  }),
]);
