import { type ProfileId, Project, TaskId } from "@todo/domain";
import { Schema } from "effect";
import { liveProfiles } from "../authority/profiles.ts";
import {
  materializeProjects,
  readProjectRows,
} from "../projection/task-definitions.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import { compareDirectoryNames } from "./directory-order.ts";

const decodeRows = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      task_id: TaskId,
      title: Schema.String,
      project_id: Schema.NullOr(Project.fields.id),
    }),
  ),
);
const metadata = {
  operation: "profiles.lookup",
  statement: "store.read",
} as const;

/**
 * Live Tasks whose id starts with the prefix, case-insensitively, in the live
 * Profiles `scope` allows (null: all). Profiles come in directory order and
 * Tasks by id, so equal inputs answer in equal order.
 */
export function readTaskLookup(
  reader: ReadLease,
  scope: ProfileId | null,
  prefix: string,
) {
  const lowered = prefix.toLowerCase();
  const found = reader.measureRead({ stage: "database", metadata }, () =>
    liveProfiles(reader, scope)
      .sort(compareDirectoryNames)
      .map((profile) => ({
        profile,
        rows: reader.all(
          `SELECT id AS task_id, json_extract(payload, '$.title') AS title,
              json_extract(payload, '$.project_id') AS project_id
           FROM tasks
           WHERE profile_id = ? AND json_extract(payload, '$.deleted_at') IS NULL
             AND substr(lower(id), 1, ?) = ?
           ORDER BY id`,
          profile.id,
          lowered.length,
          lowered,
        ),
        projects: readProjectRows(reader, profile.id),
      }))
      .filter(({ rows }) => rows.length > 0),
  );
  return reader.measureRead({ stage: "task_materialization", metadata }, () =>
    found.flatMap(({ profile, rows, projects }) => {
      const names = new Map(
        materializeProjects(projects).map(({ id, name }) => [id, name]),
      );
      return decodeRows(rows).map(({ task_id, title, project_id }) => ({
        profile: { id: profile.id, name: profile.name },
        task_id,
        title,
        project: project_id === null ? null : (names.get(project_id) ?? null),
      }));
    }),
  );
}
