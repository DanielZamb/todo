import type { ProfileScope } from "@todo/client-core";
import {
  HistoricalTask,
  type OpLogEntry,
  type PurgeReport,
  Task,
} from "@todo/contract";
import { Option, Schema } from "effect";
import type { CommandHost } from "./command-context.ts";
import { type Format, generatedAt, invalidArgs, printJson } from "./output.ts";
import { StatusResponse } from "./reference.ts";
import { taskCut, withCurrent } from "./task-scope.ts";

const missingVersion =
  "--expected-version is required and must be > 0; read the Task's current Version";

/** The text and JSON of a Purge. The CLI's own clock stamps the JSON, as candidate 15's does. */
export function renderPurge(report: typeof PurgeReport.Type, format: Format) {
  if (report.status === "would_purge")
    return format === "json"
      ? printJson(StatusResponse, {
          dry_run: true,
          generated_at: generatedAt(),
          status: "would_purge",
        })
      : "Dry run: would Purge Task\n";
  return format === "json"
    ? printJson(StatusResponse, {
        generated_at: generatedAt(),
        status: "deleted",
      })
    : "deleted\n";
}

const decodeHistorical = Schema.decodeUnknownOption(HistoricalTask);

/**
 * The deleted Task's current Version and its latest record, from the scoped
 * History read (the 2026-11-21 21:42 ruling): the last committed row's
 * `to_version`, and the Task that row left behind.
 */
export function currentFromHistory(
  entries: readonly (typeof OpLogEntry.Type)[],
  id: string,
) {
  for (const entry of [...entries].reverse()) {
    if (entry.outcome !== "committed" || entry.to_version === null) continue;
    const after = decodeHistorical(
      "after" in entry.event ? entry.event.after : undefined,
    );
    if (Option.isNone(after) || after.value.id !== id) continue;
    const {
      entity_version: _entity,
      row_version: version,
      ...rest
    } = after.value;
    return {
      version,
      latest: Schema.decodeUnknownSync(Task)({ ...rest, version }),
    };
  }
  return undefined;
}

/**
 * The Version to purge from: the caller's, or the failure candidate 15 gives
 * for a missing one, naming the current Version read from History.
 */
export async function purgeVersion(
  host: CommandHost,
  scope: ProfileScope,
  task: Task["id"],
  expected: number,
) {
  if (Number.isSafeInteger(expected) && expected > 0) return expected;
  const entries = await scope.request(
    (api, profile) => api.reads.history({ params: { profile, task } }),
    host.trace.request(),
  );
  const current = currentFromHistory(entries, task);
  if (!current) throw invalidArgs(missingVersion);
  throw versionRequired(current, await taskCut(host, scope));
}

/** Candidate 15's refusal of a Purge with no Version: it names the current one and shows the Task as its store holds it. */
export const versionRequired = (
  current: NonNullable<ReturnType<typeof currentFromHistory>>,
  cut: Parameters<typeof withCurrent>[4],
) =>
  withCurrent(
    2,
    "invalid_args",
    `--expected-version is required; pass --expected-version ${current.version}`,
    current.latest,
    cut,
    "sparse",
  );
