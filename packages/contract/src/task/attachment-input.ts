import { Schema } from "effect";
import { inputLimits, NonEmptyNameInput } from "./input-limits.ts";

const path = Schema.NonEmptyString.check(
  Schema.isPattern(/^\/[^\0]*$/),
  Schema.isMaxLength(inputLimits.path),
);
const url = Schema.NonEmptyString.check(
  Schema.isPattern(/^[a-z][a-z\d+.-]*:[^\s]*$/i),
  Schema.isMaxLength(inputLimits.url),
);
const fields = {
  label: Schema.optionalKey(NonEmptyNameInput),
  name: Schema.optionalKey(NonEmptyNameInput),
};

export const AttachmentInput = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("file"), path, ...fields }),
  Schema.Struct({ kind: Schema.Literal("image"), path, ...fields }),
  Schema.Struct({ kind: Schema.Literal("link"), url, ...fields }),
]);
