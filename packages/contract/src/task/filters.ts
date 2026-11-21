import { CalendarDate, TaskPriority } from "@todo/domain";
import { Schema } from "effect";
import { inputLimits, TaskIdPrefix } from "./input-limits.ts";

const dateFilter = Schema.String.check(
  Schema.isPattern(/^(none|\d{4}-\d{2}-\d{2})$/u),
  Schema.makeFilter(
    (value) => value === "none" || Schema.is(CalendarDate)(value),
  ),
).annotate({
  description:
    "A valid ISO calendar date (YYYY-MM-DD) in the Task's stored time zone, or none for a missing date.",
});
export const TaskFilters = Schema.Struct({
  ready: Schema.optionalKey(
    Schema.Literal(true).annotate({
      description:
        "Only Ready Tasks. Use --blocked or --status for another set; false is invalid.",
    }),
  ),
  blocked: Schema.optionalKey(
    Schema.Literal(true).annotate({
      description:
        "Only Blocked Tasks. Use --status for terminal Tasks; false is invalid.",
    }),
  ),
  order: Schema.optionalKey(Schema.Literals(["topo", "lightest"])),
  text: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(inputLimits.searchText)).annotate({
      description:
        "Search title and description with word prefixes, typo tolerance, quoted phrases and exclusions. Blank text returns empty search_matches.",
    }),
  ),
  prefix: Schema.optionalKey(TaskIdPrefix),
  project: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "A Project name, compared exactly with the stored name, whitespace included.",
    }),
  ),
  tag: Schema.optionalKey(
    Schema.String.check(Schema.isPattern(/\S/u)).annotate({
      description:
        "A Tag name, compared by its stored form (trimmed, lowercase). A blank name is not a filter value and is refused as invalid_args.",
    }),
  ),
  status: Schema.optionalKey(
    Schema.Literals(["open", "done", "cancelled", "snoozed", "closed"]),
  ),
  priority: Schema.optionalKey(TaskPriority),
  due: Schema.optionalKey(dateFilter),
  scheduled: Schema.optionalKey(dateFilter),
  attachment: Schema.optionalKey(Schema.String),
  energy: Schema.optionalKey(
    Schema.Literals(["1", "2", "3", "4", "5", "none"]),
  ),
  estimate: Schema.optionalKey(
    Schema.String.check(Schema.isPattern(/^(none|[1-9]\d*)$/u)),
  ),
});
export type TaskFilters = typeof TaskFilters.Type;
