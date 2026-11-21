import { Schema } from "effect";
import { sseData } from "../http/sse-data.ts";
import { Bootstrap, Patch, Reset } from "./envelopes.ts";
import { Cursor } from "./view.ts";

export const PatchEvent = Schema.Union([
  Schema.Struct({
    event: Schema.Literal("bootstrap"),
    id: Cursor,
    data: sseData(Bootstrap),
  }),
  Schema.Struct({
    event: Schema.Literal("patch"),
    id: Cursor,
    data: sseData(Patch),
  }),
  Schema.Struct({
    event: Schema.Literal("reset"),
    data: sseData(Reset),
  }),
]);
export type PatchEvent = typeof PatchEvent.Type;
