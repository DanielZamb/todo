import { Schema } from "effect";
import { AttachmentId } from "./ids.ts";
import { Instant } from "./time.ts";

const AttachmentPath = Schema.NonEmptyString.check(
  Schema.isPattern(/^\/[^\0]*$/),
);

const fields = {
  id: AttachmentId,
  name: Schema.optionalKey(Schema.NonEmptyString),
  label: Schema.optionalKey(Schema.NonEmptyString),
  added_at: Instant,
};

export const Attachment = Schema.Union([
  Schema.Struct({
    ...fields,
    kind: Schema.Literal("file"),
    path: AttachmentPath,
  }),
  Schema.Struct({
    ...fields,
    kind: Schema.Literal("image"),
    path: AttachmentPath,
    byte_size: Schema.optionalKey(
      Schema.Number.check(Schema.isInt(), Schema.isGreaterThan(0)),
    ),
  }),
  Schema.Struct({
    ...fields,
    kind: Schema.Literal("link"),
    url: Schema.NonEmptyString.check(
      Schema.isPattern(/^[a-z][a-z\d+.-]*:[^\s]*$/i),
    ),
  }),
]).annotate({ identifier: "Attachment" });
export type Attachment = typeof Attachment.Type;
