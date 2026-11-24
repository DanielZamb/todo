import { parseTaskFilter } from "@todo/client-core";
import { CliFailure } from "../src/output.ts";
import { taskNotFound, withCurrent } from "../src/task-scope.ts";
import { withExtras } from "./extras.ts";
import { cut, ids, task } from "./projection-fixtures.ts";
import { dependencyErrors } from "./transfer-scenarios.ts";

// The failures the commands raise from decoded server objects (P2 56ed3610): the Task that changed, the Task that is not
// there, the six Dependency errors (a Task in two of them) and the words of a `--filter` that name no filter. `failures(true)`
// puts an extra key on every object of every server object, at every depth, before the CLI reads it.
export const failures = (extras: boolean): Record<string, CliFailure> => {
  const wrap = <T>(value: T): T => (extras ? withExtras(value) : value);
  const parsed = parseTaskFilter("zzz-unknown");
  if (parsed.ok) throw new Error("the fixture word is not a filter word");
  const out: Record<string, CliFailure> = {
    "task changed": withCurrent(
      4,
      "occ_conflict",
      "A Task changed. Retry with its current Version.",
      wrap(task),
      cut,
    ),
    "task changed, no attachments": withCurrent(
      4,
      "occ_conflict",
      "A Task changed. Retry with its current Version.",
      wrap({ ...task, attachments: [] }),
      cut,
      "sparse",
    ),
    "task not found": taskNotFound(
      {
        db: { _tag: "None" } as never,
        profile: "Work",
        credentialProfile: { _tag: "None" } as never,
      },
      wrap({ id: ids.profile as never, name: "Work" }),
      "5c1f3a7e",
    ),
    "filter words": new CliFailure(
      2,
      "invalid_args",
      "Invalid --filter words: zzz-unknown.",
      wrap({ errors: parsed.errors }) as never,
    ),
    "profile not empty": new CliFailure(
      2,
      "profile_not_empty",
      "Profile has 1 visible Task; use --with-tasks to delete it recoverably first",
      wrap({ visible_task_count: 1 }) as never,
    ),
  };
  for (const [name, error] of Object.entries(dependencyErrors))
    out[`dependency ${name}`] = new CliFailure(
      2,
      error.code,
      error.message,
      wrap(error.details) as never,
    );
  return out;
};
