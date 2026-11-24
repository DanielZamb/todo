import { Schema } from "effect";
import { ProfileId, TaskId, Version } from "../entities/ids.ts";
import { Profile } from "../entities/profile.ts";
import { Project } from "../entities/project.ts";
import { Tag } from "../entities/tag.ts";
import { Instant } from "../entities/time.ts";
import { DependencyChanges } from "./dependencies.ts";
import { RejectionDetails } from "./rejection-details.ts";
import { ActorId, Sequence } from "./sequence.ts";
import {
  Event,
  eventFields,
  Series,
  TaskMutationKind,
  TaskRevertedV1,
} from "./task-events.ts";

export const RejectionViolation = Schema.Struct({
  field: Schema.NonEmptyString,
  received: Schema.Json,
  code: Schema.NonEmptyString,
});
export type RejectionViolation = typeof RejectionViolation.Type;

export const TaskAttemptRejected = Schema.Struct({
  ...eventFields,
  kind: Schema.Literal("TaskAttemptRejected"),
  attempted_kind: TaskMutationKind,
  task_id: Schema.NullOr(TaskId),
  violations: Schema.Array(RejectionViolation),
  details: Schema.optionalKey(RejectionDetails),
});
export type TaskAttemptRejected = typeof TaskAttemptRejected.Type;

export const ReminderFired = Schema.Struct({
  ...eventFields,
  kind: Schema.Literal("ReminderFired"),
  task_id: TaskId,
  due_at: Instant,
  task_version: Version,
  title: Schema.NonEmptyString,
});
export type ReminderFired = typeof ReminderFired.Type;

export const DatabaseRestored = Schema.Struct({
  ...eventFields,
  kind: Schema.Literal("DatabaseRestored"),
  generation: Schema.NonEmptyString,
  snapshot_id: Schema.NonEmptyString,
});

export const AuthAction = Schema.Literals([
  "setupOwner",
  "signIn",
  "authenticate",
  "issueToken",
  "listTokens",
  "revokeToken",
  "signOut",
  "read",
  "append",
  "revert",
  "mutate",
  "startSeries",
  "finishTask",
  "cleanupExpired",
  "deleteProfile",
  "resetPassphrase",
]);
export type AuthAction = typeof AuthAction.Type;

export const AuthChanged = Schema.Struct({
  ...eventFields,
  kind: Schema.Literal("AuthChanged"),
  action: AuthAction,
  credential_id: Schema.NullOr(Schema.NonEmptyString),
});
export const AuthAttemptRejected = Schema.Struct({
  ...eventFields,
  kind: Schema.Literal("AuthAttemptRejected"),
  action: AuthAction,
  code: Schema.Literal("auth"),
  detail: Schema.Literals([
    "invalid_request",
    "owner_exists",
    "invalid_passphrase",
    "invalid_credential",
    "expired",
    "revoked",
    "profile_scope",
    "write_scope",
    "owner_required",
    "profile_deleted",
    "sign_in_locked",
    "sign_in_busy",
  ]),
});
export type AuthAttemptRejected = typeof AuthAttemptRejected.Type;

export const TaskHistoryRedacted = Schema.Struct({
  ...eventFields,
  kind: Schema.Literal("TaskHistoryRedacted"),
  original_kind: Schema.Union([
    TaskMutationKind,
    Schema.Literals(["TaskAttemptRejected", "ReminderFired"]),
  ]),
  attempted_kind: Schema.NullOr(TaskMutationKind),
  task_ids: Schema.Array(TaskId),
  replay: Schema.Struct({
    dependencies: Schema.optionalKey(DependencyChanges),
    tasks: TaskRevertedV1.fields.tasks,
    series: TaskRevertedV1.fields.series,
    projects: Schema.Array(Project),
    tags: Schema.Array(Tag),
    versions: Schema.Array(Schema.Struct({ id: TaskId, version: Version })),
    series_versions: Schema.Array(
      Schema.Struct({ id: Series.fields.id, version: Version }),
    ),
  }),
});
export type TaskHistoryRedacted = typeof TaskHistoryRedacted.Type;

export const ProfileDeleted = Schema.Struct({
  ...eventFields,
  kind: Schema.Literal("ProfileDeleted"),
  profile: Profile,
  access_token_ids: Schema.Array(Schema.String),
});
export const ProfileDeletionRejected = Schema.Struct({
  ...eventFields,
  kind: Schema.Literal("ProfileDeletionRejected"),
  code: Schema.String,
  visible_task_count: Schema.Int,
});

const opLogFields = {
  seq: Sequence,
  actor: ActorId,
  profile: Schema.NullOr(ProfileId),
  from_version: Schema.NullOr(Version),
};

const committedFields = {
  event: Schema.Union([
    Event,
    AuthChanged,
    ProfileDeleted,
    ReminderFired,
    DatabaseRestored,
    TaskHistoryRedacted,
  ]),
  to_version: Schema.NullOr(Version),
  outcome: Schema.Literal("committed"),
  reason: Schema.Null,
};
const rejectedFields = {
  event: Schema.Union([
    TaskAttemptRejected,
    AuthAttemptRejected,
    ProfileDeletionRejected,
    TaskHistoryRedacted,
  ]),
  to_version: Schema.Null,
  outcome: Schema.Literal("rejected"),
  reason: Schema.NonEmptyString,
};

export const CommittedOperation = Schema.Struct({
  ...opLogFields,
  ...committedFields,
});
export const RejectedOperation = Schema.Struct({
  ...opLogFields,
  ...rejectedFields,
});
export const OpLogEntry = Schema.Union([
  CommittedOperation,
  RejectedOperation,
]).annotate({ identifier: "OpLogEntry" });
export type OpLogEntry = typeof OpLogEntry.Type;

/**
 * What kind of actor wrote an Operation log row, recorded when it was written.
 * `unknown` is a row written before the kind was recorded, or by a trusted
 * caller that named no credential.
 */
export const ActorKind = Schema.Literals([
  "session",
  "token",
  "owner",
  "scheduler",
  "anonymous",
  "unknown",
]);
export type ActorKind = typeof ActorKind.Type;

const actorFields = {
  actor_kind: ActorKind,
  actor_label: Schema.optionalKey(
    Schema.NonEmptyString.annotate({
      description:
        "A Token's name when the row was written, kept if the Token is later renamed or deleted. Absent for every other kind.",
    }),
  ),
};

/**
 * A History entry as candidate 15 reports it plus who acted. The extra fields
 * are an additive extension; `OpLogEntry` is unchanged.
 */
export const ActedCommittedOperation = Schema.Struct({
  seq: Sequence,
  actor: ActorId,
  ...actorFields,
  profile: opLogFields.profile,
  from_version: opLogFields.from_version,
  ...committedFields,
});
export const ActedRejectedOperation = Schema.Struct({
  seq: Sequence,
  actor: ActorId,
  ...actorFields,
  profile: opLogFields.profile,
  from_version: opLogFields.from_version,
  ...rejectedFields,
});
export const ActedOpLogEntry = Schema.Union([
  ActedCommittedOperation,
  ActedRejectedOperation,
]).annotate({ identifier: "ActedOpLogEntry" });
export type ActedOpLogEntry = typeof ActedOpLogEntry.Type;
