import { Schema } from "effect";
import { AttachmentId } from "./ids.ts";
import { Instant } from "./time.ts";

/**
 * An absolute path on the machine that holds the file: `/…`, or `C:\…` and `C:/…` on Windows. Every platform reads
 * both, because History moves between machines with the database. A drive-relative `C:name` is not absolute, and a
 * `\\server` path is refused: opening one sends the Owner's credentials to that server.
 */
export const absoluteFilePath = /^(?:\/|[A-Za-z]:[\\/])[^\0]*$/;

const AttachmentPath = Schema.NonEmptyString.check(
  Schema.isPattern(absoluteFilePath),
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
