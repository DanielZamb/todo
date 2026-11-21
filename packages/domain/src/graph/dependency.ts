import { Schema } from "effect";
import { ProfileId, TaskId } from "../entities/ids.ts";
import type { Task } from "../entities/task.ts";

export const DependencyEdge = Schema.Struct({
  profile_id: ProfileId,
  dependent_id: TaskId,
  blocker_id: TaskId,
});
export type DependencyEdge = typeof DependencyEdge.Type;

export type DependencyIntent = Pick<
  DependencyEdge,
  "dependent_id" | "blocker_id"
> & { readonly action: "add" | "remove" };

export type DependencyWarning =
  | {
      readonly code: "many_dependencies";
      readonly dependent_id: TaskId;
      readonly count: number;
      readonly message: string;
    }
  | {
      readonly code: "redundant_dependency";
      readonly dependent_id: TaskId;
      readonly blocker_id: TaskId;
      readonly path: readonly TaskId[];
      readonly message: string;
    };

type Refusal<Code extends string, Details> = {
  readonly code: Code;
  readonly message: string;
  readonly details: Details;
  readonly exit_code: 2;
  readonly exit_meaning: "validation or usage";
};

export type TaskStatusRefusal =
  | Refusal<
      "blocked",
      { readonly task_id: TaskId; readonly blockers: readonly Task[] }
    >
  | Refusal<
      "blocks_done_task",
      {
        readonly task_id: TaskId;
        readonly done_dependents: readonly Task[];
        readonly follow_up_depends_on: TaskId;
      }
    >;

export type DependencyRefusal =
  | Refusal<"dependency_profile_mismatch", DependencyEdge>
  | Refusal<
      "dependency_cycle",
      Omit<DependencyEdge, "profile_id"> & { readonly path: readonly TaskId[] }
    >
  | Refusal<
      "too_many_dependencies",
      {
        readonly dependent_id: TaskId;
        readonly count: number;
        readonly limit: 13;
      }
    >
  | Extract<TaskStatusRefusal, { code: "blocked" }>;

export type DependencyDecision =
  | {
      readonly kind: "added" | "removed";
      readonly edge: DependencyEdge;
      readonly warnings: readonly DependencyWarning[];
    }
  | {
      readonly kind: "unchanged";
      readonly warnings: readonly [];
    }
  | { readonly kind: "refused"; readonly error: DependencyRefusal };

export const validationExit = {
  exit_code: 2,
  exit_meaning: "validation or usage",
} as const;
