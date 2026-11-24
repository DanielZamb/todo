import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import type { CatalogSearchResult } from "../search/use-search-results.ts";
import type { ShellProfiler } from "../shell/interaction.ts";
import type { Task } from "./commands.ts";
import type { RowSignals } from "./list-signals.ts";

// What a list row is given, and when a published model needs it drawn again (P1 569ddbd0). A Task edit publishes a model in which
// one Task is new and the other 479 are the same objects; a row that compares what it was given with what it would be given draws
// only when something it shows changed, so the work for an edit is the edited row, not the list.
export type RowProps = {
  readonly task: CatalogSearchResult["tasks"][number];
  readonly signals: RowSignals;
  readonly selected: boolean;
  readonly pending: boolean;
  readonly canWrite: boolean;
  readonly open: (task: Task, trigger: HTMLElement, event: Event) => void;
  readonly copyText: DesktopBridge["copyText"];
  readonly session: DesktopSession;
  readonly profiler?: ShellProfiler | undefined;
};

type Compare<Value> = (left: Value, right: Value) => boolean;
const same = <Value>(left: Value, right: Value) => Object.is(left, right);
const sameList = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length &&
  left.every((value, index) => value === right[index]);
const sameDate = (left: RowSignals["date"], right: RowSignals["date"]) =>
  left === right ||
  (left !== undefined &&
    right !== undefined &&
    left.dateTime === right.dateTime &&
    left.text === right.text &&
    left.description === right.description);

// Every field of the signals, and every prop of a row, is named here: a field or prop added to its type and left out of its table is
// a type error, so a row can never keep drawing a value it is no longer given.
const signalFields = {
  closed: same,
  urgency: same,
  blocked: same,
  unblocks: same,
  project: same,
  date: sameDate,
  tags: sameList,
} satisfies { [Field in keyof RowSignals]-?: Compare<RowSignals[Field]> };

export function sameSignals(left: RowSignals, right: RowSignals) {
  return (Object.keys(signalFields) as (keyof RowSignals)[]).every((field) =>
    (signalFields[field] as Compare<unknown>)(left[field], right[field]),
  );
}

// The Task is compared as the object, never by its id or Version alone: the object is what a publication replaces, so it is what
// carries the Version a write from the row must send.
const rowFields = {
  task: same,
  signals: sameSignals,
  selected: same,
  pending: same,
  canWrite: same,
  open: same,
  copyText: same,
  session: same,
  profiler: same,
} satisfies { [Prop in keyof RowProps]-?: Compare<RowProps[Prop]> };

export const comparedRowProps = Object.keys(rowFields) as (keyof RowProps)[];

export function sameRowProps(previous: RowProps, next: RowProps) {
  return comparedRowProps.every((prop) =>
    (rowFields[prop] as Compare<unknown>)(previous[prop], next[prop]),
  );
}

/** What the list knows once for all its rows. */
export type ListContext = {
  readonly signals: (task: RowProps["task"]) => RowSignals;
  readonly selected: Task["id"] | undefined;
  readonly pending: ReadonlySet<Task["id"] | undefined>;
  readonly canWrite: boolean;
  readonly open: RowProps["open"];
  readonly copyText: RowProps["copyText"];
  readonly session: RowProps["session"];
  readonly profiler: RowProps["profiler"];
};

/** The props of the row for `task`: the one place a row's props are made, so the table above and the list cannot disagree. */
export const rowPropsFor = (
  task: RowProps["task"],
  context: ListContext,
): RowProps => ({
  task,
  signals: context.signals(task),
  selected: context.selected === task.id,
  pending: context.pending.has(task.id),
  canWrite: context.canWrite,
  open: context.open,
  copyText: context.copyText,
  session: context.session,
  profiler: context.profiler,
});

/**
 * A function with one identity for the life of a list that always calls the latest one it was given. The workspace makes `open`
 * again on every render and it closes over what is selected, so rows are given this instead of it: a row is not drawn again because
 * `open` was remade, and it never calls an old `open`.
 */
export function latestCallback<Args extends readonly unknown[], Result>(
  initial: (...args: Args) => Result,
) {
  let latest = initial;
  return {
    call: (...args: Args) => latest(...args),
    update(next: (...args: Args) => Result) {
      latest = next;
    },
  };
}
