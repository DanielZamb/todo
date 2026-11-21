import { Schema } from "effect";
import { Version } from "../entities/ids.ts";
import { Recurrence } from "../entities/series.ts";
import { inputLimits, limitedItems, TaskTimeInput } from "./limits.ts";
import { CreateTask, TaskPatch } from "./task.ts";

const ruleFields = {
  ...Recurrence.fields,
  dtstart: TaskTimeInput,
  rrule: Schema.NonEmptyString.check(Schema.isMaxLength(inputLimits.rrule)),
};

export const RecurrenceInput = Schema.Struct({
  ...ruleFields,
  exdate: limitedItems(TaskTimeInput, inputLimits.exdates),
});

export const RecurrenceEditInput = Schema.Struct({
  ...ruleFields,
  exdate: Schema.Array(TaskTimeInput),
});

export const CreateSeries = Schema.Struct({
  task: CreateTask,
  recurrence: RecurrenceInput,
});
export type CreateSeries = typeof CreateSeries.Type;

export const EditSeries = Schema.Struct({
  from_version: Version,
  changes: TaskPatch,
  recurrence: RecurrenceEditInput,
});
export type EditSeries = typeof EditSeries.Type;

export const SetRecurrence = Schema.Struct({
  ...EditSeries.fields,
  recurrence: Schema.NullOr(RecurrenceEditInput),
});
export type SetRecurrence = typeof SetRecurrence.Type;

export const SkipOccurrence = Schema.Struct({ from_version: Version });
export type SkipOccurrence = typeof SkipOccurrence.Type;
