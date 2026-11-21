import type { Attachment } from "../entities/attachment.ts";
import type { TaskId, Version } from "../entities/ids.ts";
import type { Task, TaskDetails } from "../entities/task.ts";
import type { Instant } from "../entities/time.ts";
import type { DependencyEdge, TaskStatusRefusal } from "../graph/dependency.ts";

type AttachmentInput<A extends Attachment = Attachment> = A extends Attachment
  ? Omit<A, "id" | "added_at" | "byte_size">
  : never;

export type TaskChanges = Partial<
  Omit<TaskDetails, "source"> & {
    readonly source: "manual" | "agent" | "import";
    readonly external_id: string | null;
    readonly project_name: string;
    readonly tag_names: readonly string[];
  }
>;

export type CreateTaskInput = TaskChanges & {
  readonly title: string;
  readonly depends_on?: readonly TaskId[];
  readonly attachments?: readonly AttachmentInput[];
};

export type EditTaskInput = {
  readonly from_version: Version;
  readonly changes: TaskChanges;
};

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
  readonly changes: TaskChanges;
};
export type TransitionTaskCommand = Target & {
  readonly kind: "TransitionTask";
  readonly action: TransitionTaskInput["action"];
};
export type DeleteTaskCommand = Target &
  Omit<DeleteTaskInput, "from_version"> & { readonly kind: "DeleteTask" };

export type TaskWriteCommand =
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
  | DeleteDependencyRefusal
) & {
  readonly generated_at: Instant;
};

export type TaskInputRefusal =
  | "profile_mismatch"
  | "stale_generation"
  | "validation"
  | "invalid_args";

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
      | { readonly reason: TaskInputRefusal; readonly dependency_error?: never }
      | {
          readonly reason: TaskMutationWitness["code"];
          readonly dependency_error: TaskMutationWitness;
        }
    ))
  | Failure;

/** The server binds authorization, Generation, timestamps and wake to Append. */
export type TaskAppend = (
  command: TaskWriteCommand,
) => Promise<TaskWriteResult>;
