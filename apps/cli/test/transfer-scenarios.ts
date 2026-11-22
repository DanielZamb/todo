import { HttpRefusal } from "@todo/client-core";
import { DependencyRejected, Task, TaskRead, TaskWrite } from "@todo/contract";
import { Schema } from "effect";
import { CliFailure } from "../src/output.ts";
import {
  conflictDetails,
  missingResult,
  refusedResult,
  type TransferResult,
  transferReport,
  transferredRow,
} from "../src/task-transfer.ts";
import { withExtras } from "./extras.ts";
import {
  attachments,
  cut,
  ids,
  removal,
  removed,
  taskFields,
} from "./projection-fixtures.ts";

// The reports `todo move` and `todo copy` build from decoded server objects (P2 56ed3610), each from the objects a command
// meets: the reply that moved a Task, the reply that previewed a Copy, the refusals (a Task that changed, a Task that is
// not there, a Dependency error with Tasks in it, an `external_id` conflict, a body the CLI does not know). `build(true)`
// puts an extra key on every object of every server object, at every depth, before the command reads it.
const task = Schema.decodeUnknownSync(Task)(removal);
const latest = Schema.decodeUnknownSync(TaskRead)({
  ...taskFields,
  attachments,
  depends_on: [ids.blockerId],
  ready: false,
  blocked: true,
});
const sparse = Schema.decodeUnknownSync(TaskRead)({
  ...taskFields,
  attachments: [],
});
const preview = Schema.decodeUnknownSync(TaskWrite)({
  ...removal,
  dry_run: true,
  managed_image_count: 2,
  managed_image_bytes: 70,
});

const advice =
  "This Task depends on 14 Tasks. That's a lot for one Task. It might be a whole Project, or it might be clearer to add a few intermediate Tasks that each depend on part of this work.";
const dependencyBodies = {
  dependency_cycle: {
    code: "dependency_cycle",
    message: "Adding this Dependency would make a cycle.",
    details: {
      dependent_id: ids.taskId,
      blocker_id: ids.blockerId,
      path: [ids.taskId, ids.dependentId, ids.blockerId],
    },
  },
  too_many_dependencies: {
    code: "too_many_dependencies",
    message: advice,
    details: { dependent_id: ids.taskId, count: 14, limit: 13 },
  },
  blocked: {
    code: "blocked",
    message: "A Task that is blocked cannot be started.",
    details: { task_id: ids.taskId, blockers: [task] },
  },
  blocks_done_task: {
    code: "blocks_done_task",
    message: "A done Task cannot be blocked.",
    details: {
      task_id: ids.taskId,
      done_dependents: [task],
      follow_up_depends_on: ids.blockerId,
    },
  },
  has_dependencies: {
    code: "has_dependencies",
    message: "This Task has Dependencies.",
    details: {
      task_id: ids.taskId,
      dependencies: [
        {
          profile_id: ids.profile,
          dependent_id: ids.taskId,
          blocker_id: ids.blockerId,
        },
      ],
      flag: "--with-dependencies",
    },
  },
  dependency_profile_mismatch: {
    code: "dependency_profile_mismatch",
    message: "A Dependency must stay inside one Profile.",
    details: {
      dependent_id: ids.taskId,
      blocker_id: ids.blockerId,
      profile_id: ids.profile,
    },
  },
} as const;
const status = { exit_code: 2, exit_meaning: "validation or usage" };
const generated = { generated_at: "2030-01-01T00:00:00Z" };

/** The six Dependency errors as the server's body carries them, decoded through the contract. */
export const dependencyErrors = Object.fromEntries(
  Object.entries(dependencyBodies).map(([name, body]) => [
    name,
    Schema.decodeUnknownSync(DependencyRejected)({
      ...generated,
      ...status,
      ...body,
    }),
  ]),
) as Record<keyof typeof dependencyBodies, typeof DependencyRejected.Type>;

/** The Task lookup details, as the CLI itself puts them in a refusal. */
export const lookupDetails = {
  profile: { id: ids.profile, name: "Work" },
  task_id: "5c1f3a7e",
  recovery:
    "Run todo list --profile profile-1 --prefix 5c1f3a7e for this Profile.",
};
const lookup = () =>
  new CliFailure(
    3,
    "not_found",
    "Task not found in Profile Work (profile-1).",
    lookupDetails as never,
  );
const refusal = (status: number, body: object) => new HttpRefusal(status, body);
const notFoundBody = {
  _tag: "NotFound",
  message: "Task not found",
  exit_code: 3,
  exit_meaning: "not found or auth missing",
};
const conflictBody = (value: unknown) => ({
  _tag: "Conflict",
  exit_code: 4,
  exit_meaning: "Conflict",
  latest: value,
});
const invalid = (details: unknown) => ({
  _tag: "InvalidTask",
  exit_code: 2,
  exit_meaning: "validation or usage",
  message: "external_id already used",
  ...(details === undefined ? {} : { details }),
});

export type Scenario = {
  readonly rows: readonly TransferResult[];
  readonly failed: boolean;
  readonly report: ReturnType<typeof transferReport>["report"];
};

/** Every report the commands build, from objects that carry (or do not carry) an extra key on every object. */
export const build = (extras: boolean): Record<string, Scenario> => {
  const wrap = <T>(value: T): T => (extras ? withExtras(value) : value);
  const finish = (
    rows: readonly TransferResult[],
    dryRun: boolean,
    conflict?: ReturnType<typeof conflictDetails>,
    position?: typeof removed.operation_position,
  ): Scenario => {
    const { report, failed } = transferReport(rows, dryRun, conflict, position);
    return { rows, failed, report };
  };
  const moved = transferredRow("move", false, ids.taskId, true, wrap(removed));
  const refused = (status: number, body: object) =>
    refusedResult(refusal(status, wrap(body)), ids.taskId, false, lookup, 3);
  const previewed = transferredRow(
    "copy",
    true,
    ids.taskId,
    false,
    wrap(preview),
  );
  const rowOf = (result: TransferResult | undefined) => {
    if (!result) throw new Error("the refusal is not one a row reports");
    return result;
  };
  const scenarios: Record<string, Scenario> = {
    moved: finish([moved], false, undefined, removed.operation_position),
    previewed: finish([previewed], true),
    conflict: finish(
      [
        moved,
        rowOf(refused(409, conflictBody(Schema.encodeSync(TaskRead)(latest)))),
      ],
      false,
      conflictDetails(wrap(latest), cut),
      removed.operation_position,
    ),
    "conflict without attachments": finish(
      [rowOf(refused(409, { _tag: "Conflict" }))],
      false,
      conflictDetails(wrap(sparse), cut),
    ),
    "not found": finish(
      [
        rowOf(
          refusedResult(
            refusal(404, wrap(notFoundBody)),
            ids.taskId,
            true,
            lookup,
            3,
          ),
        ),
      ],
      false,
    ),
    "not listed": finish([missingResult(ids.taskId, lookup)], false),
    "external id": finish(
      [
        rowOf(
          refused(
            422,
            invalid({
              external_id: "release-planning-27",
              profile_id: "profile-1",
            }),
          ),
        ),
      ],
      false,
    ),
    "unknown details": finish(
      [rowOf(refused(422, invalid({ unheard_of: true })))],
      false,
    ),
  };
  for (const [name, error] of Object.entries(dependencyErrors))
    scenarios[`dependency ${name}`] = finish(
      [rowOf(refused(422, Schema.encodeSync(DependencyRejected)(error)))],
      false,
    );
  return scenarios;
};
