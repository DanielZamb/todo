import { Schema } from "effect";
import { ProfileId, TagId } from "./ids.ts";

export const Tag = Schema.Struct({
  id: TagId,
  profile_id: ProfileId,
  name: Schema.NonEmptyString,
});
export type Tag = typeof Tag.Type;
