import { EditTask } from "@todo/contract";
import { Option, Schema } from "effect";
import { invalidArgs } from "./output.ts";

/** Validates optional `--append-desc` against `--desc` and emptiness rules before IO. */
export function validateAppendDesc(
  desc: Option.Option<string>,
  appendDesc: Option.Option<string>,
): string | undefined {
  if (Option.isNone(appendDesc)) return undefined;
  if (Option.isSome(desc)) {
    throw invalidArgs("--append-desc cannot be combined with --desc");
  }
  if (appendDesc.value.trim().length === 0) {
    throw invalidArgs("--append-desc must not be empty");
  }
  return appendDesc.value;
}

/** Appends text to an existing Task description with single-newline separation. */
export function appendDescription(
  existing: string | null,
  addition: string,
): string {
  if (existing === null || existing.length === 0) return addition;
  if (existing.endsWith("\n") || addition.startsWith("\n")) {
    return `${existing}${addition}`;
  }
  return `${existing}\n${addition}`;
}

/** Merges an appended description and enforces DescriptionInput max length when Version matches. */
export function resolveAppendedDescription(
  existing: string | null,
  addition: string,
  versionMatches: boolean,
): string {
  const merged = appendDescription(existing, addition);
  if (
    versionMatches &&
    !Schema.is(EditTask.fields.changes)({ description: merged })
  ) {
    throw invalidArgs(
      "Description exceeds maximum length of 100000 characters.",
    );
  }
  return merged;
}
