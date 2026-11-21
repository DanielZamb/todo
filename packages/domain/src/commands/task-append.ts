import type { TaskId, Version } from "../entities/ids.ts";
import type { Recurrence } from "../entities/series.ts";
import type { Task } from "../entities/task.ts";
import type { Instant } from "../entities/time.ts";
import type {
  DependencyEdge,
  DependencyRefusal,
  DependencyWarning,
  TaskStatusRefusal,
} from "../graph/dependency.ts";
import type { CreateTask, EditTask } from "../task-input/task.ts";

export type CreateTaskInput = CreateTask;
export type EditTaskInput = EditTask;

export type TransitionTaskInput = {
  readonly from_version: Version;
  readonly action: "complete" | "cancel" | "reopen";
};

export type DeleteTaskInput = {
  readonly from_version: Version;
  readonly with_dependencies?: boolean;
  readonly dry_run?: boolean;
  readonly dependency_fingerprint?: string;
};

type Target = { readonly id: TaskId; readonly expectedVersion: Version };
export type CreateTaskCommand = CreateTaskInput & {
  readonly kind: "CreateTask";
  readonly id: TaskId;
};
export type EditTaskCommand = Target & {
  readonly kind: "EditTask";
  readonly changes: EditTaskInput["changes"];
};
export type TransitionTaskCommand = Target & {
  readonly kind: "TransitionTask";
  readonly action: TransitionTaskInput["action"];
};
export type DeleteTaskCommand = Target &
  Omit<DeleteTaskInput, "from_version"> & { readonly kind: "DeleteTask" };

export type CreateSeriesCommand = Omit<CreateTaskCommand, "kind"> & {
  readonly kind: "CreateSeries";
  readonly recurrence: Recurrence;
};
export type EditSeriesCommand = Omit<EditTaskCommand, "kind"> & {
  readonly kind: "EditSeries";
  readonly recurrence: Recurrence;
};
export type SetRecurrenceCommand = Omit<
  EditSeriesCommand,
  "kind" | "recurrence"
> & {
  readonly kind: "SetRecurrence";
  readonly recurrence: Recurrence | null;
};
export type SkipOccurrenceCommand = Target & {
  readonly kind: "SkipOccurrence";
};

export type TaskWriteCommand =
  | CreateSeriesCommand
  | EditSeriesCommand
  | SetRecurrenceCommand
  | SkipOccurrenceCommand
  | CreateTaskCommand
  | EditTaskCommand
  | TransitionTaskCommand
  | DeleteTaskCommand;

export type TaskVersionChange = {
  readonly id: TaskId;
  readonly from_version: Version;
  readonly to_version: Version;
  readonly updated_at: Instant;
};

export type DeleteReport = {
  readonly removed_dependencies: readonly DependencyEdge[];
  readonly affected_versions: readonly TaskVersionChange[];
  readonly dependency_fingerprint: string;
};

export type DeleteDependencyRefusal = {
  readonly code: "has_dependencies";
  readonly message: string;
  readonly exit_code: 2;
  readonly exit_meaning: "validation or usage";
  readonly details: {
    readonly task_id: TaskId;
    readonly dependencies: readonly DependencyEdge[];
    readonly flag: "--with-dependencies";
  };
};

export type TaskMutationWitness = (
  | TaskStatusRefusal
  | DependencyRefusal
  | DeleteDependencyRefusal
) & {
  readonly generated_at: Instant;
};

export type TaskInputRefusal =
  | "profile_mismatch"
  | "stale_generation"
  | "validation"
  | "external_id_conflict";

type Failure = {
  readonly kind: "Failed";
  readonly stage: "command" | "write" | "refusal";
  readonly cause: unknown;
};

export type TaskWriteResult =
  | ({
      readonly kind: "Committed";
      readonly seq: number;
      readonly task: Task;
      readonly dependency_warnings?: readonly DependencyWarning[];
      readonly wake: "not_requested" | "delivered" | "failed";
    } & (
      | (DeleteReport & { readonly dry_run: false })
      | { readonly dry_run?: never }
    ))
  | (DeleteReport & {
      readonly kind: "Preview";
      readonly seq: null;
      readonly task: Task;
      readonly dry_run: true;
      readonly confirm_from_version: Version;
    })
  | {
      readonly kind: "Conflict";
      readonly seq: number | null;
      readonly latest: Task | null;
    }
  | ({
      readonly kind: "Refused";
      readonly seq: number | null;
    } & (
      | {
          readonly reason: TaskInputRefusal;
          readonly message?: string;
          readonly dependency_error?: never;
        }
      | {
          readonly reason: TaskMutationWitness["code"];
          readonly dependency_error: TaskMutationWitness;
          readonly message?: never;
        }
    ))
  | Failure;

/** The server binds authorization, Generation, timestamps and wake to Append. */
export type TaskAppend<Result = TaskWriteResult> = (
  command: TaskWriteCommand,
) => Promise<Result>;
