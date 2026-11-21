import { Schema } from "effect";
import { ProfileId, ProjectId } from "./ids.ts";
import { Instant } from "./time.ts";

export const Project = Schema.Struct({
  id: ProjectId,
  profile_id: ProfileId,
  name: Schema.NonEmptyString,
  created_at: Instant,
  updated_at: Instant,
});
export type Project = typeof Project.Type;
