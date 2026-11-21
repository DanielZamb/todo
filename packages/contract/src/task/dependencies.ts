import { Task, TaskId } from "@todo/domain";
import {
  DependencyAdvice,
  dependencyErrorVariants,
} from "@todo/domain/history";
import { Schema } from "effect";

export { Edge, VersionChange } from "@todo/domain/history";

export const taskDependencyErrors = dependencyErrorVariants(
  Task,
  DependencyAdvice,
);
export const DependencyError = Schema.Union(
  Object.values(taskDependencyErrors),
);
export const DependencyWarning = Schema.Union([
  Schema.Struct({
    code: Schema.Literal("many_dependencies"),
    message: DependencyAdvice,
    dependent_id: TaskId,
    count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  }),
  Schema.Struct({
    code: Schema.Literal("redundant_dependency"),
    message: Schema.NonEmptyString,
    dependent_id: TaskId,
    blocker_id: TaskId,
    path: Schema.Array(TaskId).check(Schema.isMinLength(3)),
  }),
]);
export type DependencyWarning = typeof DependencyWarning.Type;
