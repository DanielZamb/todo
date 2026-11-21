import { compareNames, type ProfileId } from "@todo/domain";
import { Schema } from "effect";
import { liveProfiles } from "../authority/profiles.ts";
import {
  materializeProjects,
  readProjectRows,
} from "../projection/task-definitions.ts";
import type { ReadLease } from "../sqlite/transactions.ts";

const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const decodeCounts = Schema.decodeUnknownSync(
  Schema.Struct({
    open_task_count: count,
    inbox_task_count: count,
    visible_task_count: count,
  }),
);
const storageMetadata = {
  operation: "profiles",
  statement: "store.read",
} as const;

const compareCodeUnits = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
type Named = { readonly name: string; readonly id: string };
const compareDirectoryNames = (a: Named, b: Named) =>
  compareCodeUnits(a.name, b.name) || compareCodeUnits(a.id, b.id);

export function readProfileList(
  reader: ReadLease,
  scope: ProfileId | null,
  includeProjects: boolean,
) {
  const rows = reader.measureRead(
    { stage: "database", metadata: storageMetadata },
    () =>
      liveProfiles(reader, scope).map((profile) => {
        const [counts] = reader.all(
          `SELECT
           count(*) FILTER (WHERE json_extract(payload, '$.status') = 'open') AS open_task_count,
           count(*) FILTER (WHERE json_extract(payload, '$.status') = 'open'
             AND json_extract(payload, '$.due_at') IS NULL
             AND json_extract(payload, '$.scheduled_at') IS NULL) AS inbox_task_count,
           count(*) AS visible_task_count
         FROM tasks WHERE profile_id = ? AND json_extract(payload, '$.deleted_at') IS NULL`,
          profile.id,
        );
        return {
          profile,
          counts,
          projectRows: includeProjects
            ? readProjectRows(reader, profile.id)
            : [],
        };
      }),
  );
  return reader.measureRead(
    { stage: "task_materialization", metadata: storageMetadata },
    () => {
      const summaries = rows.map(({ profile, counts, projectRows }) => ({
        summary: { ...profile, ...decodeCounts(counts) },
        projectRows,
      }));
      if (!includeProjects)
        return summaries.map(({ summary }) => summary).sort(compareNames);
      return summaries
        .map(({ summary, projectRows }) => ({
          ...summary,
          projects: materializeProjects(projectRows)
            .map(({ id, name }) => ({ id, name }))
            .sort(compareDirectoryNames),
        }))
        .sort(compareDirectoryNames);
    },
  );
}
