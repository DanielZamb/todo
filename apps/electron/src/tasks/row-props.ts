import type { DragEvent, KeyboardEvent, Ref } from "react";
import type { CatalogSearchResult } from "../search/use-search-results.ts";
import type { Task } from "./commands.ts";
import type { RowSignals } from "./list-signals.ts";
import type { RowWriteSubmit, WriteState } from "./task-write.ts";

// What a list row is given, and when a published model needs it drawn again (P1 569ddbd0). A Task edit publishes a model in which
// one Task is new and the other 479 are the same objects; a row that compares what it was given with what it would be given draws
// only when something it shows changed, so the work for an edit is the edited row, not the list.
export type RowProps = {
  readonly task: CatalogSearchResult["tasks"][number];
  readonly signals: RowSignals;
  readonly selected: boolean;
  readonly pending: boolean;
  readonly canWrite: boolean;
  readonly writeState: WriteState;
  readonly menuOpen: boolean;
  readonly copyMessage: string | undefined;
  readonly copyStatus: Ref<HTMLSpanElement> | undefined;
  readonly open: (task: Task, trigger: HTMLElement, event: Event) => void;
  readonly submitWrite: RowWriteSubmit;
  readonly copyId: (taskId: Task["id"], event: Event) => void;
  readonly onMenuClick: (
    task: Task,
    trigger: HTMLButtonElement,
    event: Event,
  ) => void;
  readonly onMenuKeyDown: (
    task: Task,
    trigger: HTMLButtonElement,
    event: KeyboardEvent,
  ) => void;
  readonly canDrag: boolean;
  readonly dragging: boolean;
  readonly dropTarget: boolean;
  readonly onDragStart:
    | ((task: Task, event: DragEvent<HTMLLIElement>) => void)
    | undefined;
  readonly onDragOver:
    | ((task: Task, event: DragEvent<HTMLLIElement>) => void)
    | undefined;
  readonly onDragLeave:
    | ((task: Task, event: DragEvent<HTMLLIElement>) => void)
    | undefined;
  readonly onDrop:
    | ((
        task: Task,
        event: DragEvent<HTMLLIElement>,
        surface: HTMLLIElement,
      ) => void)
    | undefined;
  readonly onDragEnd: (() => void) | undefined;
  /** The row's place in its group and the size of the group, said only when a long list leaves rows out of the page. */
  readonly position?: number | undefined;
  readonly setSize?: number | undefined;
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

const comparedSignalFields = Object.keys(signalFields) as (keyof RowSignals)[];

export function sameSignals(left: RowSignals, right: RowSignals) {
  if (left === right) return true;
  for (let index = 0; index < comparedSignalFields.length; index++) {
    const field = comparedSignalFields[index];
    if (
      field !== undefined &&
      !(signalFields[field] as Compare<unknown>)(left[field], right[field])
    )
      return false;
  }
  return true;
}

// The Task is compared as the object, never by its id or Version alone: the object is what a publication replaces, so it is what
// carries the Version a write from the row must send.
const rowFields = {
  task: same,
  signals: sameSignals,
  selected: same,
  pending: same,
  canWrite: same,
  writeState: same,
  menuOpen: same,
  copyMessage: same,
  copyStatus: same,
  open: same,
  submitWrite: same,
  copyId: same,
  onMenuClick: same,
  onMenuKeyDown: same,
  canDrag: same,
  dragging: same,
  dropTarget: same,
  onDragStart: same,
  onDragOver: same,
  onDragLeave: same,
  onDrop: same,
  onDragEnd: same,
  position: same,
  setSize: same,
} satisfies { [Prop in keyof RowProps]-?: Compare<RowProps[Prop]> };

export const comparedRowProps = Object.keys(rowFields) as (keyof RowProps)[];

export function sameRowProps(previous: RowProps, next: RowProps) {
  for (let index = 0; index < comparedRowProps.length; index++) {
    const prop = comparedRowProps[index];
    if (
      prop !== undefined &&
      !(rowFields[prop] as Compare<unknown>)(previous[prop], next[prop])
    )
      return false;
  }
  return true;
}

/** What the list knows once for all its rows. */
export type ListContext = {
  readonly signals: (task: RowProps["task"]) => RowSignals;
  readonly selected: Task["id"] | undefined;
  readonly pending: ReadonlySet<Task["id"] | undefined>;
  readonly canWrite: boolean;
  readonly writeStateFor: (id: Task["id"]) => WriteState;
  readonly menuTaskId: Task["id"] | undefined;
  readonly copyTaskId: string | undefined;
  readonly copyMessageFor: (id: string) => string | undefined;
  readonly copyStatus: Ref<HTMLSpanElement>;
  readonly open: RowProps["open"];
  readonly submitWrite: RowProps["submitWrite"];
  readonly copyId: RowProps["copyId"];
  readonly onMenuClick: RowProps["onMenuClick"];
  readonly onMenuKeyDown: RowProps["onMenuKeyDown"];
  readonly canDragFor?: (task: Task) => boolean;
  readonly draggingTaskId?: Task["id"];
  readonly dropTargetTaskId?: Task["id"];
  readonly onDragStart?: RowProps["onDragStart"];
  readonly onDragOver?: RowProps["onDragOver"];
  readonly onDragLeave?: RowProps["onDragLeave"];
  readonly onDrop?: RowProps["onDrop"];
  readonly onDragEnd?: RowProps["onDragEnd"];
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
  writeState: context.writeStateFor(task.id),
  menuOpen: context.menuTaskId === task.id,
  copyMessage: context.copyMessageFor(task.id),
  copyStatus: context.copyTaskId === task.id ? context.copyStatus : undefined,
  open: context.open,
  submitWrite: context.submitWrite,
  copyId: context.copyId,
  onMenuClick: context.onMenuClick,
  onMenuKeyDown: context.onMenuKeyDown,
  canDrag: context.canDragFor ? context.canDragFor(task) : false,
  dragging: context.draggingTaskId === task.id,
  dropTarget: context.dropTargetTaskId === task.id,
  onDragStart: context.onDragStart,
  onDragOver: context.onDragOver,
  onDragLeave: context.onDragLeave,
  onDrop: context.onDrop,
  onDragEnd: context.onDragEnd,
  position: undefined,
  setSize: undefined,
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
