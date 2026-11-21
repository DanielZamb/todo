import {
  definitionSummaries,
  type ProfileId,
  ProjectId,
  TagId,
  TaskStatus,
} from "@todo/domain";
import { Schema } from "effect";
import {
  materializeProjects,
  materializeTags,
  readProjectRows,
  readTagRows,
} from "../projection/task-definitions.ts";
import type { ReadLease } from "../sqlite/transactions.ts";

const projectCountRow = Schema.decodeUnknownSync(
  Schema.Struct({
    status: TaskStatus,
    project_id: ProjectId,
  }),
);
const tagCountRow = Schema.decodeUnknownSync(
  Schema.Struct({
    status: TaskStatus,
    tags: Schema.fromJsonString(Schema.Array(TagId)),
  }),
);
const visible =
  "FROM tasks WHERE profile_id = ? AND json_extract(payload, '$.deleted_at') IS NULL";
const status = "json_extract(payload, '$.status') AS status";

export function readProjectSummaries(lease: ReadLease, profile: ProfileId) {
  const metadata = {
    operation: "reads.projects",
    statement: "store.read",
  } as const;
  const { definitions, tasks } = lease.measureRead(
    { stage: "database", metadata },
    () => ({
      definitions: readProjectRows(lease, profile),
      tasks: lease.all(
        `SELECT ${status}, json_extract(payload, '$.project_id') AS project_id ${visible}
       AND json_extract(payload, '$.project_id') IS NOT NULL`,
        profile,
      ),
    }),
  );
  return lease.measureRead({ stage: "task_materialization", metadata }, () =>
    definitionSummaries(
      profile,
      materializeProjects(definitions),
      tasks.map((row) => projectCountRow(row)),
      (task) => [task.project_id],
    ),
  );
}

export function readTagSummaries(lease: ReadLease, profile: ProfileId) {
  const metadata = {
    operation: "reads.tags",
    statement: "store.read",
  } as const;
  const { definitions, tasks } = lease.measureRead(
    { stage: "database", metadata },
    () => ({
      definitions: readTagRows(lease, profile),
      tasks: lease.all(
        `SELECT ${status}, json_extract(payload, '$.tags') AS tags ${visible}`,
        profile,
      ),
    }),
  );
  return lease.measureRead({ stage: "task_materialization", metadata }, () =>
    definitionSummaries(
      profile,
      materializeTags(definitions),
      tasks.map((row) => tagCountRow(row)),
      (task) => task.tags,
    ),
  );
}
