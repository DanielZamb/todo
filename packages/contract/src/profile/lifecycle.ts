import { Instant, Profile, ProfileId, TaskId } from "@todo/domain";
import { Schema } from "effect";
import { operationPositionField } from "../history/position.ts";
import { exitStatusFields } from "../http/exit-status.ts";

/** One live Task whose id starts with the prefix, with the Profile that holds it. */
export const LookupMatch = Schema.Struct({
  profile: Schema.Struct({
    id: ProfileId,
    name: Profile.fields.name,
  }),
  task_id: TaskId,
  title: Schema.String,
  project: Schema.NullOr(Schema.String),
});
export const LookupMatches = Schema.Array(LookupMatch);

/** Both flags are required: deleting Tasks is never implied. */
export const DeleteProfile = Schema.Struct({
  with_tasks: Schema.Boolean,
  dry_run: Schema.Boolean,
});

export const ProfileDeletionReport = Schema.Struct({
  ...operationPositionField,
  generated_at: Instant,
  profile: Profile,
  dry_run: Schema.Boolean,
  tasks_affected: Schema.Int,
  sessions_revoked: Schema.Literal(0),
  access_tokens_revoked: Schema.Int,
});

/** The last live Profile stays, and visible Tasks need "Delete Tasks too". */
export const ProfileDeleteError = Schema.Struct({
  ...exitStatusFields(2),
  generated_at: Schema.String,
  code: Schema.Literals(["last_profile", "profile_not_empty"]),
  message: Schema.String,
  details: Schema.Struct({ visible_task_count: Schema.Int }),
}).annotate({ httpApiStatus: 422, identifier: "ProfileDeleteError" });
