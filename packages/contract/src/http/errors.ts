import { ProfileId, Task } from "@todo/domain";
import {
  RecordingBadRequestReason,
  RecordingConflictReason,
  RecordingUnavailableReason,
} from "@todo/profiler";
import { Schema, Struct } from "effect";
import { DependencyError } from "../task/dependencies.ts";
import { exitStatusFields } from "./exit-status.ts";

const TaskLookupDetails = Schema.Struct({
  profile: Schema.Struct({ id: ProfileId, name: Schema.String }),
  task_id: Schema.String,
  recovery: Schema.String,
});
const ExternalIdConflictDetails = Schema.Struct({
  external_id: Schema.String,
  profile_id: ProfileId,
});

export const ProfileNotFound = Schema.Struct({
  ...exitStatusFields(3),
  generated_at: Schema.String,
  code: Schema.Literal("not_found"),
  message: Schema.String,
}).annotate({ httpApiStatus: 404 });

export const SearchTooBroadResponse = Schema.Struct({
  ...exitStatusFields(2),
  generated_at: Schema.String,
  code: Schema.Literal("search_too_broad"),
  message: Schema.String,
}).annotate({ httpApiStatus: 422 });

export class Unauthorized extends Schema.TaggedError<Unauthorized>()(
  "Unauthorized",
  { message: Schema.String, ...exitStatusFields(3) },
  { httpApiStatus: 401 },
) {}
export class Forbidden extends Schema.TaggedError<Forbidden>()(
  "Forbidden",
  { message: Schema.String, ...exitStatusFields(3) },
  { httpApiStatus: 403 },
) {}
export class NotFound extends Schema.TaggedError<NotFound>()(
  "NotFound",
  {
    message: Schema.String,
    details: Schema.optionalKey(TaskLookupDetails),
    ...exitStatusFields(3),
  },
  { httpApiStatus: 404 },
) {}
export class Conflict extends Schema.TaggedError<Conflict>()(
  "Conflict",
  { latest: Schema.NullOr(Task), ...exitStatusFields(4) },
  { httpApiStatus: 409 },
) {}
export const CreateConflict = Schema.Struct({
  ...Conflict.fields,
  latest: Schema.Null,
}).annotate({ httpApiStatus: 409, identifier: "CreateConflict" });

export const TaskConflict = Schema.Struct({
  ...Conflict.fields,
  latest: Task,
}).annotate({ httpApiStatus: 409, identifier: "TaskConflict" });

export class InvalidTask extends Schema.TaggedError<InvalidTask>()(
  "InvalidTask",
  {
    ...exitStatusFields(2),
    message: Schema.String,
    details: Schema.optionalKey(ExternalIdConflictDetails),
  },
  { httpApiStatus: 422 },
) {}
export const InvalidTaskInput = Schema.Struct(
  Struct.omit(InvalidTask.fields, ["details"]),
).annotate({ httpApiStatus: 422, identifier: "InvalidTaskInput" });
// Sign-in refused without checking the passphrase: locked after 10 wrong
// passphrases in a row (locked_until says when it reopens), or busy.
export class TooManySignIns extends Schema.TaggedError<TooManySignIns>()(
  "TooManySignIns",
  {
    message: Schema.String,
    locked_until: Schema.NullOr(Schema.String),
    ...exitStatusFields(3),
  },
  { httpApiStatus: 429 },
) {}
export class InternalError extends Schema.TaggedError<InternalError>()(
  "InternalError",
  { message: Schema.String, ...exitStatusFields(1) },
  { httpApiStatus: 500 },
) {}
export class BadRequest extends Schema.TaggedError<BadRequest>()(
  "BadRequest",
  { message: Schema.String, ...exitStatusFields(2) },
  { httpApiStatus: 400 },
) {}

export const DependencyRejected = DependencyError.annotate({
  httpApiStatus: 422,
  identifier: "DependencyError",
});
export const FilterUsageError = Schema.Struct({
  ...exitStatusFields(2),
  generated_at: Schema.String,
  code: Schema.Literal("invalid_args"),
  message: Schema.String,
}).annotate({ httpApiStatus: 400, identifier: "FilterUsageError" });

export const QueryRejected = Schema.Union([
  Schema.Struct({
    generated_at: Schema.String,
    code: Schema.Literal("invalid_args"),
    message: Schema.String,
  }),
  Schema.Struct({
    ...exitStatusFields(2),
    generated_at: Schema.String,
    code: Schema.Literal("invalid_query"),
    message: Schema.String,
  }),
]).annotate({ httpApiStatus: 400, identifier: "QueryRejected" });

export class RecordingBadRequest extends Schema.TaggedError<RecordingBadRequest>()(
  "RecordingBadRequest",
  {
    reason: RecordingBadRequestReason,
    message: Schema.String,
    ...exitStatusFields(2),
  },
  { httpApiStatus: 400 },
) {}

export class RecordingConflict extends Schema.TaggedError<RecordingConflict>()(
  "RecordingConflict",
  {
    reason: RecordingConflictReason,
    message: Schema.String,
    recovery: Schema.optionalKey(Schema.String),
    ...exitStatusFields(4),
  },
  { httpApiStatus: 409 },
) {}

export class ServiceUnavailable extends Schema.TaggedError<ServiceUnavailable>()(
  "ServiceUnavailable",
  {
    reason: RecordingUnavailableReason,
    message: Schema.String,
    ...exitStatusFields(1),
  },
  { httpApiStatus: 503 },
) {}
