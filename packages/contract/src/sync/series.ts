import { Recurrence, SeriesId } from "@todo/domain";
import { Schema } from "effect";

export const SeriesRule = Schema.Struct({
  id: SeriesId,
  recurrence: Recurrence,
});
export type SeriesRule = typeof SeriesRule.Type;

export const SeriesDelta = Schema.Struct({
  upserted: Schema.Array(SeriesRule),
  removed: Schema.Array(SeriesId),
});
export type SeriesDelta = typeof SeriesDelta.Type;
