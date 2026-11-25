import type { ProfileSnapshot } from "@todo/client-core";
import { type ProfileSummary, Task, TaskFilters } from "@todo/contract";
import { Schema } from "effect";
import { type CliFailure, invalidArgs, terminalSafe } from "./output.ts";

export const CANONICAL_UUID_LOWER =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
export const MAX_AMBIGUOUS_IDS = 10;

const HEX_DIGIT = /[0-9A-Fa-f]/u;
const isTaskIdPrefix = Schema.is(TaskFilters.fields.prefix.schema);

type TaskId = typeof Task.fields.id.Type;
type ShowProfile = Pick<typeof ProfileSummary.Type, "id" | "name">;

export type ShowIdInput =
  | { readonly kind: "empty" }
  | { readonly kind: "direct"; readonly id: TaskId }
  | {
      readonly kind: "prefix";
      readonly raw: string;
      readonly prefix: string;
    };

export type ResolvedShowInput = Exclude<
  ShowIdInput,
  { readonly kind: "empty" }
>;

export type PrefixShowInput = Extract<
  ResolvedShowInput,
  { readonly kind: "prefix" }
>;

/** Classify `todo show <task-id>` input into empty refusal, 1-RPC direct id, or hex prefix lookup. */
export function classifyShowInput(rawId: string): ShowIdInput {
  if (rawId.trim().length === 0) return { kind: "empty" };
  if (CANONICAL_UUID_LOWER.test(rawId))
    return { kind: "direct", id: Task.fields.id.make(rawId) };
  if (isTaskIdPrefix(rawId) && HEX_DIGIT.test(rawId))
    return { kind: "prefix", raw: rawId, prefix: rawId.toLowerCase() };
  return { kind: "direct", id: Task.fields.id.make(rawId) };
}

/** Validate `todo show <task-id>` input locally before opening a transport connection. */
export function requireShowInput(rawId: string): ResolvedShowInput {
  const classified = classifyShowInput(rawId);
  if (classified.kind === "empty")
    throw invalidArgs("Task id must not be empty.");
  return classified;
}

const singleLine = (value: string) =>
  terminalSafe(value).replace(/[\t\r\n]+/gu, " ");

function compareIds(left: string, right: string) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

/** Format a deterministic single-line `invalid_args` refusal listing matching canonical Task ids. */
export function ambiguousPrefixFailure(
  rawId: string,
  profile: ShowProfile,
  matches: readonly Pick<Task, "id">[],
): CliFailure {
  const sortedIds = matches.map(({ id }) => singleLine(id)).sort(compareIds);
  const shown = sortedIds.slice(0, MAX_AMBIGUOUS_IDS);
  const remaining = sortedIds.length - shown.length;
  const listed =
    remaining > 0
      ? `${shown.join(", ")}, and ${remaining} more`
      : shown.join(", ");
  return invalidArgs(
    `Ambiguous Task id prefix "${singleLine(rawId)}" matched ${sortedIds.length} Tasks in Profile ${singleLine(profile.name)} (${singleLine(profile.id)}): ${listed}. Pass a longer prefix or the full Task id.`,
  );
}

/**
 * Resolve a unique hex Task id prefix against a Profile Bootstrap snapshot (`taskCut`).
 * Defensively excludes any non-visible Task (`deleted_at !== null`) and falls through on
 * zero matches so `api.tasks.show` keeps server `NotFound` / `taskNotFound` semantics intact.
 */
export function resolvePrefixInCut(
  cut: Pick<ProfileSnapshot, "tasks">,
  profile: ShowProfile,
  input: PrefixShowInput,
): TaskId {
  const matches: Task[] = [];
  for (const candidate of cut.tasks.values()) {
    if (
      candidate.deleted_at === null &&
      candidate.id.toLowerCase().startsWith(input.prefix)
    ) {
      matches.push(candidate);
    }
  }
  if (matches.length === 0) return Task.fields.id.make(input.raw);
  const [only] = matches;
  if (matches.length === 1 && only !== undefined) return only.id;
  const exact = matches.find((match) => match.id === input.raw);
  if (exact !== undefined) return exact.id;
  throw ambiguousPrefixFailure(input.raw, profile, matches);
}
