import {
  Conflict,
  DependencyRejected,
  InvalidTask,
  InvalidTaskInput,
  PurgeRequiresDelete,
  PurgeStoppedBySnapshot,
} from "@todo/contract";
import { Option, Schema } from "effect";

export type ConflictBody = typeof Conflict.Type;
export type DependencyRefusal = typeof DependencyRejected.Type;
export type HasDependenciesRefusal = Extract<
  DependencyRefusal,
  { readonly code: "has_dependencies" }
>;
export type RevertDependencyRefusal = Exclude<
  DependencyRefusal,
  { readonly code: "has_dependencies" }
>;
export type PurgeRequiresDeleteRefusal = typeof PurgeRequiresDelete.Type;
export type PurgeStoppedBySnapshotRefusal = typeof PurgeStoppedBySnapshot.Type;
export type InvalidTaskInputRefusal = typeof InvalidTaskInput.Type;
export type ExternalIdConflictRefusal = typeof InvalidTask.Type & {
  readonly details: NonNullable<(typeof InvalidTask.Type)["details"]>;
};

const conflictSchema = Schema.decodeUnknownOption(Conflict);
const dependencySchema = Schema.decodeUnknownOption(DependencyRejected);
const purgeRequiresDeleteSchema =
  Schema.decodeUnknownOption(PurgeRequiresDelete);
const purgeStoppedBySnapshotSchema = Schema.decodeUnknownOption(
  PurgeStoppedBySnapshot,
);
const invalidTaskSchema = Schema.decodeUnknownOption(InvalidTask);
const invalidTaskInputSchema = Schema.decodeUnknownOption(InvalidTaskInput);

export function decodeConflictBody(body: unknown): ConflictBody | undefined {
  const parsed = conflictSchema(body);
  return Option.isSome(parsed) ? parsed.value : undefined;
}

export function decodeDependencyRefusal(
  body: unknown,
): DependencyRefusal | undefined {
  const parsed = dependencySchema(body);
  return Option.isSome(parsed) ? parsed.value : undefined;
}

export function decodeHasDependenciesRefusal(
  body: unknown,
): HasDependenciesRefusal | undefined {
  const parsed = decodeDependencyRefusal(body);
  return parsed?.code === "has_dependencies" ? parsed : undefined;
}

export function decodeRevertDependencyRefusal(
  body: unknown,
): RevertDependencyRefusal | undefined {
  const parsed = decodeDependencyRefusal(body);
  return parsed && parsed.code !== "has_dependencies" ? parsed : undefined;
}

export function decodePurgeRequiresDelete(
  body: unknown,
): PurgeRequiresDeleteRefusal | undefined {
  const parsed = purgeRequiresDeleteSchema(body);
  return Option.isSome(parsed) ? parsed.value : undefined;
}

export function decodePurgeStoppedBySnapshot(
  body: unknown,
): PurgeStoppedBySnapshotRefusal | undefined {
  const parsed = purgeStoppedBySnapshotSchema(body);
  return Option.isSome(parsed) ? parsed.value : undefined;
}

export function decodeExternalIdConflict(
  body: unknown,
): ExternalIdConflictRefusal | undefined {
  const parsed = invalidTaskSchema(body);
  if (Option.isNone(parsed) || parsed.value.details === undefined) {
    return undefined;
  }
  return parsed.value as ExternalIdConflictRefusal;
}

export function decodeInvalidTaskMessage(body: unknown): string | undefined {
  const parsed = invalidTaskInputSchema(body);
  return Option.isSome(parsed) ? parsed.value.message : undefined;
}
