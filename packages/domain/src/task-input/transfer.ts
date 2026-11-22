import { Schema } from "effect";
import { ProfileId, Version } from "../entities/ids.ts";
import { Sequence } from "../history/sequence.ts";

/** The payload of Move and of Copy. `dry_run` previews the real rules and writes nothing. */
export const MoveTask = Schema.Struct({
  from_version: Version,
  destination_profile: ProfileId,
  dry_run: Schema.optionalKey(Schema.Boolean),
});

export const RevertTask = Schema.Struct({
  from_version: Version,
  seq: Sequence,
});

export const PurgeTask = Schema.Struct({
  from_version: Version,
  dry_run: Schema.optionalKey(Schema.Boolean),
});
