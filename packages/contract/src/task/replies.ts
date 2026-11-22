import { Task, TaskId } from "@todo/domain";
import { Schema } from "effect";
import { operationPositionField } from "../history/position.ts";
import { DependencyWarning, Edge, VersionChange } from "./dependencies.ts";
import { DeleteConfirmationVersion } from "./intents.ts";

const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const RemainingEnergySchema = Schema.Struct({
  energy: count,
  unweighted: count,
});
const SearchMatch = Schema.Struct({
  field: Schema.Literals(["title", "description"]),
  start: count,
  end: Schema.Int.check(Schema.isGreaterThan(0)),
}).annotate({
  description:
    "Whole matched word in the same response's original title or description. start is inclusive and end exclusive, in UTF-16 code units on grapheme boundaries. Ordered, deduplicated and overlap-merged; exclusions and id prefixes have no spans.",
});
const SearchMatches = Schema.Array(SearchMatch);
export const DependencyReadFields = {
  depends_on: Schema.optionalKey(Schema.Array(TaskId)),
  blocks: Schema.optionalKey(Schema.Array(TaskId)),
  ready: Schema.optionalKey(Schema.Boolean),
  blocked: Schema.optionalKey(Schema.Boolean),
  remaining_energy: Schema.optionalKey(RemainingEnergySchema),
};
export const TaskWrite = Schema.Struct({
  ...operationPositionField,
  ...Task.fields,
  dependency_warnings: Schema.optionalKey(Schema.Array(DependencyWarning)),
  removed_dependencies: Schema.optionalKey(Schema.Array(Edge)),
  affected_versions: Schema.optionalKey(Schema.Array(VersionChange)),
  dependency_fingerprint: Schema.optionalKey(Schema.String),
  confirm_from_version: Schema.optionalKey(DeleteConfirmationVersion),
  dry_run: Schema.optionalKey(Schema.Boolean),
  managed_image_count: Schema.optionalKey(
    count.annotate({
      description:
        "A Copy preview only: how many managed images the Copy would write for the new Task.",
    }),
  ),
  managed_image_bytes: Schema.optionalKey(
    count.annotate({
      description:
        "A Copy preview only: the total size in bytes of those managed images.",
    }),
  ),
}).annotate({ identifier: "TaskWrite" });
export type TaskWrite = typeof TaskWrite.Type;
export const TaskRead = Schema.Struct({
  ...DependencyReadFields,
  ...Task.fields,
  search_matches: Schema.optionalKey(SearchMatches),
}).annotate({ identifier: "TaskRead" });
export type TaskRead = typeof TaskRead.Type;
