import { Profile, Project } from "@todo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint } from "effect/http-api";
import { InternalError, QueryRejected } from "./errors.ts";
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
