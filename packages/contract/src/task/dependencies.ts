import { Instant, ProfileId, Task, TaskId, Version } from "@todo/domain";
import { Schema } from "effect";
import { exitStatusFields } from "../http/exit-status.ts";

export const Edge = Schema.Struct({
  profile_id: ProfileId,
  dependent_id: TaskId,
  blocker_id: TaskId,
});
export type Edge = typeof Edge.Type;
export const VersionChange = Schema.Struct({
  id: TaskId,
  from_version: Version,
  to_version: Version,
  updated_at: Instant,
});
export type VersionChange = typeof VersionChange.Type;
export const DependencyChanges = Schema.Struct({
  added: Schema.Array(Edge),
  removed: Schema.Array(Edge),
  versions: Schema.Array(VersionChange),
});
export type DependencyChanges = typeof DependencyChanges.Type;

export const DependencyAdvice = Schema.String.check(
  Schema.isPattern(
    /^This Task depends on [0-9]+ Tasks[.] That's a lot for one Task[.] It might be a whole Project, or it might be clearer to add a few intermediate Tasks that each depend on part of this work[.]$/u,
  ),
);
const errorFields = {
  generated_at: Instant,
  message: Schema.NonEmptyString,
  ...exitStatusFields(2),
};
export const dependencyErrorVariants = <
  S extends Schema.Constraint,
  A extends Schema.Constraint,
>(
  task: S,
  advice: A,
) => ({
  cycle: Schema.Struct({
    ...errorFields,
    code: Schema.Literal("dependency_cycle"),
    details: Schema.Struct({
      dependent_id: TaskId,
      blocker_id: TaskId,
      path: Schema.Array(TaskId).check(Schema.isMinLength(2)),
    }),
  }),
  tooMany: Schema.Struct({
    ...errorFields,
    code: Schema.Literal("too_many_dependencies"),
    message: advice,
    details: Schema.Struct({
      dependent_id: TaskId,
      count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
      limit: Schema.Literal(13),
    }),
  }),
  blocked: Schema.Struct({
    ...errorFields,
    code: Schema.Literal("blocked"),
    details: Schema.Struct({
      task_id: TaskId,
      blockers: Schema.Array(task).check(Schema.isMinLength(1)),
    }),
  }),
  blocksDoneTask: Schema.Struct({
    ...errorFields,
    code: Schema.Literal("blocks_done_task"),
    details: Schema.Struct({
      task_id: TaskId,
      done_dependents: Schema.Array(task).check(Schema.isMinLength(1)),
      follow_up_depends_on: TaskId,
    }),
  }),
  hasDependencies: Schema.Struct({
    ...errorFields,
    code: Schema.Literal("has_dependencies"),
    details: Schema.Struct({
      task_id: TaskId,
      dependencies: Schema.Array(Edge),
      flag: Schema.Literal("--with-dependencies"),
    }),
  }),
  profileMismatch: Schema.Struct({
    ...errorFields,
    code: Schema.Literal("dependency_profile_mismatch"),
    details: Schema.Struct({
      dependent_id: TaskId,
      blocker_id: TaskId,
      profile_id: ProfileId,
    }),
  }),
});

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
