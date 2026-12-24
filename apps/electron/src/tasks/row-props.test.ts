import { expect, it } from "@effect/vitest";
import type { Task } from "./commands.ts";
import { transitionTask } from "./commands.ts";
import type { RowSignals } from "./list-signals.ts";
import {
  comparedRowProps,
  type ListContext,
  latestCallback,
  type RowProps,
  rowPropsFor,
  sameRowProps,
  sameSignals,
} from "./row-props.ts";
import { fixtureTask } from "./task-fixture.ts";
import { idleWriteState, type WriteState } from "./task-write.ts";

// When a list row is drawn again (P1 569ddbd0 / P1 e7527dc7), from literal props.
const id = (name: string) => name as Task["id"];
const launch = fixtureTask({
  id: id("launch"),
  title: "Launch",
  version: 2 as never,
});
const signals: RowSignals = {
  closed: false,
  urgency: undefined,
  blocked: 0,
  unblocks: 0,
  project: "Work",
  date: {
    dateTime: "2026-11-21" as never,
    text: "Due Today",
    description: "Due 2026-11-21",
  },
  tags: ["ops", "home"],
};
const open = () => undefined;
const submitWrite: RowProps["submitWrite"] = () => true;
const copyId: RowProps["copyId"] = () => undefined;
const onMenuClick: RowProps["onMenuClick"] = () => undefined;
const onMenuKeyDown: RowProps["onMenuKeyDown"] = () => undefined;
const copyStatus = { current: null };

const base: RowProps = {
  task: launch,
  signals,
  selected: false,
  pending: false,
  canWrite: true,
  writeState: idleWriteState,
  menuOpen: false,
  copyMessage: undefined,
  copyStatus: undefined,
  open,
  submitWrite,
  copyId,
  onMenuClick,
  onMenuKeyDown,
  canDrag: false,
  dragging: false,
  dropTarget: false,
  onDragStart: undefined,
  onDragOver: undefined,
  onDragLeave: undefined,
  onDrop: undefined,
  onDragEnd: undefined,
};

it("is not drawn again when nothing it shows changed, even for fresh but equal signals", () => {
  expect(sameRowProps(base, { ...base })).toBe(true);
  expect(
    sameRowProps(base, {
      ...base,
      signals: {
        ...signals,
        date: { ...(signals.date as NonNullable<RowSignals["date"]>) },
        tags: [...signals.tags],
      },
    }),
  ).toBe(true);
});

const changed: readonly (readonly [string, Partial<RowProps>])[] = [
  [
    "the Task object",
    {
      task: fixtureTask({
        id: id("launch"),
        title: "Launch",
        version: 2 as never,
      }),
    },
  ],
  ["the selection", { selected: true }],
  ["the pending write", { pending: true }],
  ["whether writes are possible", { canWrite: false }],
  ["the row writeState", { writeState: { kind: "pending" } }],
  ["whether the row menu is open", { menuOpen: true }],
  ["the row copy confirmation message", { copyMessage: "Task id copied" }],
  ["the row copy status ref", { copyStatus }],
  ["the open function", { open: () => undefined }],
  ["the submitWrite function", { submitWrite: () => false }],
  ["the copyId function", { copyId: () => undefined }],
  ["the onMenuClick function", { onMenuClick: () => undefined }],
  ["the onMenuKeyDown function", { onMenuKeyDown: () => undefined }],
  ["canDrag", { canDrag: true }],
  ["dragging", { dragging: true }],
  ["dropTarget", { dropTarget: true }],
  ["the onDragStart function", { onDragStart: () => undefined }],
  ["the onDragOver function", { onDragOver: () => undefined }],
  ["the onDragLeave function", { onDragLeave: () => undefined }],
  ["the onDrop function", { onDrop: () => undefined }],
  ["the onDragEnd function", { onDragEnd: () => undefined }],
  ["closed", { signals: { ...signals, closed: true } }],
  ["the urgency", { signals: { ...signals, urgency: "overdue" } }],
  ["what blocks it", { signals: { ...signals, blocked: 1 } }],
  ["what it unblocks", { signals: { ...signals, unblocks: 2 } }],
  ["the Project's name", { signals: { ...signals, project: "Home" } }],
  [
    "the date's text",
    {
      signals: {
        ...signals,
        date: {
          ...(signals.date as NonNullable<RowSignals["date"]>),
          text: "Due Tomorrow",
        },
      },
    },
  ],
  [
    "the date's instant",
    {
      signals: {
        ...signals,
        date: {
          ...(signals.date as NonNullable<RowSignals["date"]>),
          dateTime: "2026-11-22" as never,
        },
      },
    },
  ],
  [
    "the date's description",
    {
      signals: {
        ...signals,
        date: {
          ...(signals.date as NonNullable<RowSignals["date"]>),
          description: "Due 2026-11-22",
        },
      },
    },
  ],
  ["having no date", { signals: { ...signals, date: undefined } }],
  ["a tag's name", { signals: { ...signals, tags: ["ops", "office"] } }],
  ["a tag added", { signals: { ...signals, tags: ["ops", "home", "x"] } }],
  ["the tags' order", { signals: { ...signals, tags: ["home", "ops"] } }],
];
it.each(changed)("is drawn again when %s changes", (_name, change) => {
  expect(sameRowProps(base, { ...base, ...change })).toBe(false);
});

it("compares every prop of a row, and exactly the props the list passes", () => {
  const context: ListContext = {
    signals: () => signals,
    selected: undefined,
    pending: new Set<Task["id"] | undefined>(),
    canWrite: true,
    writeStateFor: () => idleWriteState,
    menuTaskId: undefined,
    copyTaskId: undefined,
    copyMessageFor: () => undefined,
    copyStatus,
    open,
    submitWrite,
    copyId,
    onMenuClick,
    onMenuKeyDown,
  };
  expect([...comparedRowProps].sort()).toEqual([
    "canDrag",
    "canWrite",
    "copyId",
    "copyMessage",
    "copyStatus",
    "dragging",
    "dropTarget",
    "menuOpen",
    "onDragEnd",
    "onDragLeave",
    "onDragOver",
    "onDragStart",
    "onDrop",
    "onMenuClick",
    "onMenuKeyDown",
    "open",
    "pending",
    "position",
    "selected",
    "setSize",
    "signals",
    "submitWrite",
    "task",
    "writeState",
  ]);
  expect(Object.keys(rowPropsFor(launch, context)).sort()).toEqual(
    [...comparedRowProps].sort(),
  );
});

it("gives each row its own selection, pending, writeState, menuOpen, and copy status while sharing the singleton idleWriteState for idle rows", () => {
  const other = fixtureTask({ id: id("other"), title: "Other" });
  const writeMap = new Map<Task["id"], WriteState>([
    [id("launch"), { kind: "pending" }],
  ]);
  const context: ListContext = {
    signals: (task: RowProps["task"]) => ({ ...signals, project: task.title }),
    selected: id("other"),
    pending: new Set<Task["id"] | undefined>([id("launch")]),
    canWrite: false,
    writeStateFor: (taskId) => writeMap.get(taskId) ?? idleWriteState,
    menuTaskId: id("other"),
    copyTaskId: id("other"),
    copyMessageFor: (taskId) =>
      taskId === id("other") ? "Task id copied" : undefined,
    copyStatus,
    open,
    submitWrite,
    copyId,
    onMenuClick,
    onMenuKeyDown,
  };
  expect(rowPropsFor(launch, context)).toEqual({
    task: launch,
    signals: { ...signals, project: "Launch" },
    selected: false,
    pending: true,
    canWrite: false,
    writeState: { kind: "pending" },
    menuOpen: false,
    copyMessage: undefined,
    copyStatus: undefined,
    open,
    submitWrite,
    copyId,
    onMenuClick,
    onMenuKeyDown,
    canDrag: false,
    dragging: false,
    dropTarget: false,
    onDragStart: undefined,
    onDragOver: undefined,
    onDragLeave: undefined,
    onDrop: undefined,
    onDragEnd: undefined,
  });
  const otherProps = rowPropsFor(other, context);
  expect(otherProps).toMatchObject({
    selected: true,
    pending: false,
    menuOpen: true,
    copyMessage: "Task id copied",
    copyStatus,
  });
  expect(otherProps.writeState).toBe(idleWriteState);
});

it("compares signals field by field and short-circuits identical RowSignals references", () => {
  expect(sameSignals(signals, { ...signals })).toBe(true);
  expect(sameSignals(signals, { ...signals, blocked: 3 })).toBe(false);

  let reads = 0;
  const tracked = {} as RowSignals;
  for (const key of Object.keys(signals) as (keyof RowSignals)[]) {
    Object.defineProperty(tracked, key, {
      enumerable: true,
      get() {
        reads += 1;
        return signals[key];
      },
    });
  }
  expect(sameSignals(tracked, tracked)).toBe(true);
  expect(reads).toBe(0);
});

// The Writes rule under memo: a row sends the Version it shows, and it shows the Version the published model holds.
const writtenVersion = (task: Task) => {
  let sent: { payload: { from_version: number } } | undefined;
  transitionTask(task, "complete")(
    {
      tasks: {
        transition: (request: never) => {
          sent = request;
          return undefined;
        },
      },
    } as never,
    "profile-1" as never,
  );
  return sent?.payload.from_version;
};

it("draws the edited row again when only its Version changed, and the next write sends the new Version; the neighbour keeps its own", () => {
  const draft = fixtureTask({
    id: id("draft"),
    title: "Plan",
    version: 5 as never,
  });
  const before = (task: Task): RowProps => ({ ...base, task });
  const edited = fixtureTask({
    id: id("launch"),
    title: "Launch",
    version: 3 as never,
  });
  // What React keeps for a row: the old props when the comparison says nothing changed, the new ones otherwise.
  const kept = (previous: RowProps, next: RowProps) =>
    sameRowProps(previous, next) ? previous : next;
  const edit = kept(before(launch), before(edited));
  const neighbour = kept(before(draft), before(draft));
  expect(sameRowProps(before(launch), before(edited))).toBe(false);
  expect(writtenVersion(edit.task)).toBe(3);
  expect(sameRowProps(before(draft), before(draft))).toBe(true);
  expect(writtenVersion(neighbour.task)).toBe(5);
  expect(writtenVersion(launch)).toBe(2);
});

it("keeps one identity for a callback that always calls the latest one it was given", () => {
  const calls: string[] = [];
  const first = (text: string) => calls.push(`first ${text}`);
  const callback = latestCallback(first);
  const identity = callback.call;
  callback.call("a");
  callback.update((text: string) => calls.push(`second ${text}`));
  expect(callback.call).toBe(identity);
  callback.call("b");
  callback.update((text: string) => calls.push(`third ${text}`));
  identity("c");
  expect(calls).toEqual(["first a", "second b", "third c"]);
});
