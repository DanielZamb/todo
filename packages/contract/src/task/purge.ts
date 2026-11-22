import { Instant, Task } from "@todo/domain";
import { Schema } from "effect";
import { operationPositionField } from "../history/position.ts";
import { InvalidTaskInput } from "../http/errors.ts";

export const PurgeReport = Schema.Union([
  Schema.Struct({
    generated_at: Instant,
    status: Schema.Literal("would_purge"),
    dry_run: Schema.Literal(true),
  }),
  Schema.Struct({
    generated_at: Instant,
    status: Schema.Literal("deleted"),
    ...operationPositionField,
  }),
]).annotate({ identifier: "PurgeReport" });

export const PurgeRequiresDelete = Schema.Struct({
  ...InvalidTaskInput.fields,
  message: Schema.Literal("validation"),
  latest: Task,
}).annotate({ httpApiStatus: 422, identifier: "PurgeRequiresDelete" });
