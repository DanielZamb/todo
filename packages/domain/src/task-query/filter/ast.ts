import { Schema } from "effect";
import type { ProjectId, TagId } from "../../entities/ids.ts";
import type { TaskPriority, TaskStatus } from "../../entities/task.ts";
import type { CalendarDate } from "../../entities/time.ts";
import type { TaskIdPrefix } from "../../task-input/limits.ts";

export const EstimateFilterMinutes = Schema.String.check(
  Schema.isPattern(/^[1-9][0-9]*$/u),
).pipe(Schema.brand("EstimateFilterMinutes"));
export type EstimateFilterMinutes = typeof EstimateFilterMinutes.Type;

export const FilterEnergy = Schema.Literals([1, 2, 3, 4, 5]);
export type FilterEnergy = typeof FilterEnergy.Type;

export const weekdays = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
] as const;

export type FilterDay =
  | { readonly kind: "missing" }
  | { readonly kind: "date"; readonly day: CalendarDate }
  | { readonly kind: "today" }
  | { readonly kind: "tomorrow" }
  | { readonly kind: "weekday"; readonly weekday: (typeof weekdays)[number] };

export type FilterComparison = "<" | "<=" | ">" | ">=";

export type FilterNumber<Value> =
  | { readonly kind: "missing" }
  | { readonly kind: "equal"; readonly value: Value }
  | {
      readonly kind: "comparison";
      readonly operator: FilterComparison;
      readonly value: Value;
    };

export type TaskPredicate =
  | { readonly kind: "ProjectName"; readonly name: string }
  | { readonly kind: "ProjectId"; readonly id: ProjectId }
  | { readonly kind: "TagName"; readonly name: string }
  | { readonly kind: "TagId"; readonly id: TagId }
  | { readonly kind: "Status"; readonly status: TaskStatus | "closed" }
  | { readonly kind: "Priority"; readonly priority: TaskPriority }
  | { readonly kind: "Energy"; readonly number: FilterNumber<FilterEnergy> }
  | {
      readonly kind: "Estimate";
      readonly number: FilterNumber<EstimateFilterMinutes>;
    }
  | { readonly kind: "Due"; readonly day: FilterDay }
  | { readonly kind: "Scheduled"; readonly day: FilterDay }
  | { readonly kind: "Ready" }
  | { readonly kind: "Blocked" }
  | { readonly kind: "Attachment"; readonly substring: string }
  | { readonly kind: "IdPrefix"; readonly prefix: typeof TaskIdPrefix.Type };

export type TaskFilter = {
  readonly kind: "And";
  readonly predicates: readonly TaskPredicate[];
};
