import type { ProfileSnapshot } from "@todo/client-core";
import { createMenuController } from "@ui-sdk/react/menu";
import {
  type KeyboardEvent,
  memo,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import type { CatalogSearchResult } from "../search/use-search-results.ts";
import type { ShellProfiler } from "../shell/interaction.ts";
import { useCopyListTaskId } from "../shell/task-id.tsx";
import type { Task } from "./commands.ts";
import { listSignals } from "./list-signals.ts";
import { createRowMenuCoordinator } from "./row-menu-state.ts";
import {
  type ListContext,
  latestCallback,
  type RowProps,
  rowPropsFor,
} from "./row-props.ts";
import { TaskRow } from "./task-row.tsx";
import { SharedRowMenu } from "./task-row-actions.tsx";
import { useTaskListWrites } from "./task-write.ts";
import "./task-list.css";

export const TaskList = memo(function TaskList({
  result,
  snapshot,
  selected,
  pending,
  canWrite,
  bridge,
  session,
  profiler,
  open,
}: {
  result: CatalogSearchResult;
  snapshot: ProfileSnapshot;
  selected: Task["id"] | undefined;
  pending: ReadonlySet<Task["id"] | undefined>;
  canWrite: boolean;
  bridge: DesktopBridge;
  session: DesktopSession;
  profiler?: ShellProfiler;
  open: (task: Task, trigger: HTMLElement, event: Event) => void;
}) {
  const { groups, tasks } = result;
  const byId = useMemo(
    () => new Map(tasks.map((task) => [task.id, task])),
    [tasks],
  );
  const groupedRows = useMemo(
    () =>
      groups.flatMap(({ name, task_ids }) => {
        const rows = task_ids.flatMap((id) => byId.get(id) ?? []);
        return rows.length ? [{ name, rows }] : [];
      }),
    [groups, byId],
  );
  const byIdRef = useRef(byId);
  const listSurface = useRef<HTMLElement>(null);
  const signals = useMemo(() => listSignals(snapshot), [snapshot]);

  const [menu] = useState(() => createMenuController<Task>());
  const [menuTaskId, setMenuTaskId] = useState<Task["id"]>();
  const [coordinator] = useState(() =>
    createRowMenuCoordinator({
      menu,
      taskById: (id) => byIdRef.current.get(id),
      onActiveChange: setMenuTaskId,
    }),
  );
  useLayoutEffect(() => () => coordinator.dispose(), [coordinator]);

  const copy = useCopyListTaskId({ copyText: bridge.copyText, profiler });
  const writes = useTaskListWrites(session, profiler, listSurface);

  const [openRow] = useState(() => latestCallback(open));
  const [submitRowWrite] = useState(() => latestCallback(writes.submit));
  const [copyRowId] = useState(() =>
    latestCallback((taskId: Task["id"], event: Event) => {
      void copy.copy(taskId, event);
    }),
  );
  const [menuClick] = useState(() =>
    latestCallback(coordinator.onTriggerClick),
  );
  const [menuKeyDown] = useState(() =>
    latestCallback((task: Task, trigger: HTMLButtonElement, e: KeyboardEvent) =>
      coordinator.onTriggerKeyDown(task, trigger, {
        key: e.key,
        preventDefault: () => e.preventDefault(),
        event: e.nativeEvent,
      }),
    ),
  );

  useLayoutEffect(() => {
    byIdRef.current = byId;
    openRow.update(open);
    submitRowWrite.update(writes.submit);
    copyRowId.update((taskId, event) => {
      void copy.copy(taskId, event);
    });
    menuClick.update(coordinator.onTriggerClick);
    menuKeyDown.update((task, trigger, e) =>
      coordinator.onTriggerKeyDown(task, trigger, {
        key: e.key,
        preventDefault: () => e.preventDefault(),
        event: e.nativeEvent,
      }),
    );
  });

  const context: ListContext = {
    signals,
    selected,
    pending,
    canWrite,
    writeStateFor: writes.stateFor,
    menuTaskId,
    copyTaskId: copy.activeId,
    copyMessageFor: copy.messageFor,
    copyStatus: copy.status,
    open: openRow.call as RowProps["open"],
    submitWrite: submitRowWrite.call,
    copyId: copyRowId.call,
    onMenuClick: menuClick.call,
    onMenuKeyDown: menuKeyDown.call,
  };
  return (
    <>
      {tasks.length === 0 && (
        <p className="task-list-empty">No Tasks in this view.</p>
      )}
      {groupedRows.map(({ name, rows }) => (
        <section key={name} aria-label={name} className="task-group">
          <div className="task-group-heading">
            <h2>{name}</h2>
            <span>
              {rows.length} {rows.length === 1 ? "task" : "tasks"}
            </span>
          </div>
          <ul>
            {rows.map((task) => (
              <TaskRow key={task.id} {...rowPropsFor(task, context)} />
            ))}
          </ul>
        </section>
      ))}
      <footer ref={listSurface} className="task-list-total">
        {tasks.length} {tasks.length === 1 ? "task" : "tasks"} total
      </footer>
      <SharedRowMenu
        controller={menu}
        onOpenChange={coordinator.onOpenChange}
        finalFocus={coordinator.finalFocus}
        copyMessageFor={copy.messageFor}
        onCopy={(taskId, event) => {
          void copy.copy(taskId, event);
        }}
      />
    </>
  );
});
