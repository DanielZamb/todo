import { Schema } from "effect";
import { ProfileId } from "./ids.ts";
import { Instant } from "./time.ts";

export const Profile = Schema.Struct({
  id: ProfileId,
  name: Schema.NonEmptyString,
  created_at: Instant,
  updated_at: Instant,
});
export type Profile = typeof Profile.Type;
