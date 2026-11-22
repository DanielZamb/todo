import { Profile, ProfileId, Project, TaskIdPrefix } from "@todo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint } from "effect/http-api";
import {
  DeleteProfile,
  LookupMatches,
  ProfileDeleteError,
  ProfileDeletionReport,
} from "../profile/lifecycle.ts";
import {
  Forbidden,
  InternalError,
  ProfileNotFound,
  QueryRejected,
} from "./errors.ts";
import { RequestDecoding } from "./middleware.ts";

const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
export const ProfileSummary = Schema.Struct({
  ...Profile.fields,
  open_task_count: count,
  inbox_task_count: count,
  visible_task_count: Schema.optionalKey(count),
  projects: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        id: Project.fields.id,
        name: Project.fields.name,
      }),
    ).annotate({
      description:
        "Present with --projects or include_projects=true. Includes defined Projects even without visible Tasks; an empty Profile has [].",
    }),
  ),
});

export const ProfileList = Schema.Array(ProfileSummary);

export const listProfiles = HttpApiEndpoint.get("profiles", "/profiles", {
  query: {
    include_projects: Schema.optionalKey(Schema.Literals(["true", "false"])),
  },
  success: ProfileList,
  error: [QueryRejected, InternalError],
}).middleware(RequestDecoding);

/** Tasks across the Profiles this credential can read, found by the start of their id. */
export const lookupTasks = HttpApiEndpoint.get("lookup", "/tasks/lookup", {
  query: { prefix: TaskIdPrefix },
  success: LookupMatches,
  error: [QueryRejected, InternalError],
}).middleware(RequestDecoding);

/** Owner only. Dry run reports what would happen; otherwise a Snapshot comes first. */
export const deleteProfile = HttpApiEndpoint.delete(
  "deleteProfile",
  "/profiles/:profile",
  {
    params: { profile: ProfileId },
    payload: DeleteProfile,
    success: ProfileDeletionReport,
    error: [
      QueryRejected,
      Forbidden,
      ProfileNotFound,
      ProfileDeleteError,
      InternalError,
    ],
  },
).middleware(RequestDecoding);
