import { Schema } from "effect";
import { ProfileId, Version } from "../entities/ids.ts";
import { Sequence } from "../history/sequence.ts";

export const MoveTask = Schema.Struct({
  from_version: Version,
  destination_profile: ProfileId,
});

export const RevertTask = Schema.Struct({
  from_version: Version,
  seq: Sequence,
});

export const PurgeTask = Schema.Struct({
  from_version: Version,
  dry_run: Schema.optionalKey(Schema.Boolean),
});
