import type { ProfileSnapshot } from "@todo/client-core";
import { Button } from "@ui-sdk/react/button";
import { createMenuController } from "@ui-sdk/react/menu";
import {
  type DragEvent,
  type KeyboardEvent,
  memo,
  type RefObject,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import type { CatalogSearchResult } from "../search/use-search-results.ts";
import {
  EmptyState,
  type EmptyViewKind,
  emptyViewCopy,
} from "../shell/empty-state.tsx";
import {
  commitLayout,
  type ShellInteraction,
  type ShellProfiler,
} from "../shell/interaction.ts";
import {
  layoutInteraction,
  toggleCollapsedGroup,
} from "../shell/layout-interactions.ts";
import { useCopyListTaskId } from "../shell/task-id.tsx";
import { type Task, transitionTask } from "./commands.ts";
import { DependencyDialog } from "./dependency-dialog.tsx";
import { listSignals } from "./list-signals.ts";
import { createRowMenuCoordinator } from "./row-menu-state.ts";
import {
  type ListContext,
  latestCallback,
  type RowProps,
  rowPropsFor,
} from "./row-props.ts";
import { transitionInteraction } from "./task-editor-interactions.ts";
import type { TaskLifecycleTriggers } from "./task-editor-menu.tsx";
import { TaskRow } from "./task-row.tsx";
import { type RowMenuActions, SharedRowMenu } from "./task-row-actions.tsx";
import { taskInteraction, useTaskListWrites } from "./task-write.ts";
import { useDependencyDrag } from "./use-dependency-drag.ts";
import { useRowWindow } from "./use-row-window.ts";
import "./task-list.css";

export const TaskList = memo(function TaskList({
  result,
  snapshot,
  selected,
  pending,
  canWrite,
  writeBlocked = false,
  bridge,
  session,
  profiler,
  view = "all",
  hasProject = false,
  compact = false,
  lifecycle,
  returnTo,
  onOpenQuickAdd,
  onSelectView,
  open,
}: {
  result: CatalogSearchResult;
  snapshot: ProfileSnapshot;
  selected: Task["id"] | undefined;
  pending: ReadonlySet<Task["id"] | undefined>;
  canWrite: boolean;
  writeBlocked?: boolean;
  bridge: DesktopBridge;
  session: DesktopSession;
  profiler?: ShellProfiler;
  view?: EmptyViewKind;
  hasProject?: boolean;
  compact?: boolean;
  lifecycle?: {
    readonly triggersFor: (task: Task) => TaskLifecycleTriggers;
  };
  /** The Task whose row gets the focus back when the editor closes: a long list must draw it. */
  returnTo?: RefObject<{ readonly id: Task["id"] } | null>;
  onOpenQuickAdd?: (event: Event) => void;
  onSelectView?: (view: EmptyViewKind, event?: Event) => void;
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
  const [dependencyTaskId, setDependencyTaskId] = useState<Task["id"]>();
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const groupReceipt = useRef<ShellInteraction | undefined>(undefined);
  const [coordinator] = useState(() =>
    createRowMenuCoordinator({
      menu,
      taskById: (id) => byIdRef.current.get(id),
      onActiveChange: setMenuTaskId,
    }),
  );
  useLayoutEffect(() => () => coordinator.dispose(), [coordinator]);
  useLayoutEffect(() => {
    const current = groupReceipt.current;
    if (!current) return;
    groupReceipt.current = undefined;
    listSurface.current?.getBoundingClientRect();
    commitLayout(current, "completed");
  });
  useLayoutEffect(
    () => () => {
      groupReceipt.current?.end("superseded");
      groupReceipt.current = undefined;
    },
    [],
  );

  function onToggleGroup(name: string, event: Event) {
    groupReceipt.current?.end("superseded");
    groupReceipt.current = taskInteraction(
      profiler,
      layoutInteraction.toggleGroup,
      event,
    );
    setCollapsedGroups((previous) => toggleCollapsedGroup(previous, name));
  }

  const copy = useCopyListTaskId({
    copyText: bridge.clipboard?.copyTaskId ?? bridge.copyText,
    profiler,
  });
  const writes = useTaskListWrites(session, profiler, listSurface);
  const writeStateFor = (id: Task["id"]) =>
    writes.stateFor(id, (byId.get(id) ?? snapshot.tasks.get(id))?.version);
  const writeBlockedRef = useRef(writeBlocked);
  writeBlockedRef.current = writeBlocked;
  const submitGuard = (
    task: Task,
    call: Parameters<typeof writes.submit>[1],
    category: Parameters<typeof writes.submit>[2],
    event: Event,
    rowSurface: HTMLLIElement | null,
  ) =>
    writeBlockedRef.current
      ? false
      : writes.submit(task, call, category, event, rowSurface);
  const drag = useDependencyDrag({
    snapshot,
    byId,
    canWrite,
    pending,
    writeStateFor,
    profiler,
    submitWrite: submitGuard,
    listSurface,
  });

  const [openRow] = useState(() => latestCallback(open));
  const [submitRowWrite] = useState(() => latestCallback(submitGuard));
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
    submitRowWrite.update(submitGuard);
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

  const canDragFor = drag.canDrag;

  function rowHitFromEvent(target: EventTarget | null) {
    const row =
      target instanceof Element
        ? target.closest<HTMLLIElement>(".task-row")
        : null;
    const id = row?.getAttribute("data-task-id") as Task["id"] | null;
    const task = id ? byIdRef.current.get(id) : undefined;
    return row && task ? { row, task } : undefined;
  }

  const context: ListContext = {
    signals,
    selected,
    pending,
    canWrite,
    writeStateFor,
    menuTaskId,
    copyTaskId: copy.activeId,
    copyMessageFor: copy.messageFor,
    copyStatus: copy.status,
    open: openRow.call as RowProps["open"],
    submitWrite: submitRowWrite.call,
    copyId: copyRowId.call,
    onMenuClick: menuClick.call,
    onMenuKeyDown: menuKeyDown.call,
    canDragFor,
    draggingTaskId: drag.activeDragId,
    dropTargetTaskId: drag.dropTargetId,
  };
  const rowWindow = useRowWindow(groupedRows, collapsedGroups, listSurface, [
    selected,
    returnTo?.current?.id,
    menuTaskId,
    dependencyTaskId,
    copy.activeId,
    drag.activeDragId,
    drag.dropTargetId,
  ]);
  const dependencyTask = dependencyTaskId
    ? (byId.get(dependencyTaskId) ?? snapshot.tasks.get(dependencyTaskId))
    : undefined;
  const emptyCopy = emptyViewCopy(view, hasProject);
  const menuActions: RowMenuActions = {
    canWrite,
    busy: (task) =>
      pending.has(task.id) || writeStateFor(task.id).kind === "pending",
    onTransition: (task, action, event) => {
      writes.submit(
        task,
        transitionTask(task, action),
        transitionInteraction,
        event,
        null,
      );
    },
    onEditDependencies: (task) => setDependencyTaskId(task.id),
    onMove: lifecycle
      ? (task, event) => lifecycle.triggersFor(task).onMove(event)
      : undefined,
    onCopyToProfile: lifecycle
      ? (task, event) => lifecycle.triggersFor(task).onCopy(event)
      : undefined,
    onDelete: lifecycle
      ? (task, event) => lifecycle.triggersFor(task).onDelete(event)
      : undefined,
  };
  return (
    <>
      {drag.announcement && (
        <div
          className="task-drag-banner"
          role="status"
          data-testid={
            drag.activeSource
              ? "dependency-drag-banner"
              : "dependency-drag-status"
          }
        >
          <span>{drag.announcement}</span>
          {drag.activeSource && (
            <Button
              type="button"
              data-testid="dependency-drag-cancel"
              onClick={() => drag.cancelDrag()}
            >
              Cancel drag
            </Button>
          )}
        </div>
      )}
      {tasks.length === 0 && (
        <EmptyState
          title={emptyCopy.title}
          ctaLabel={emptyCopy.ctaLabel}
          compact={compact}
          onAction={(event) => {
            if (emptyCopy.ctaAction === "open-today")
              onSelectView?.("today", event);
            else if (emptyCopy.ctaAction === "open-inbox")
              onSelectView?.("inbox", event);
            else onOpenQuickAdd?.(event);
          }}
        />
      )}
      {groupedRows.map(({ name, rows }, groupIndex) => {
        const collapsed = collapsedGroups.has(name);
        return (
          <section key={name} aria-label={name} className="task-group">
            <div className="task-group-heading">
              <h2>
                <button
                  type="button"
                  className="task-group-toggle"
                  aria-expanded={!collapsed}
                  onClick={(event) => onToggleGroup(name, event.nativeEvent)}
                >
                  {name}
                </button>
              </h2>
              <span>
                {rows.length} {rows.length === 1 ? "task" : "tasks"}
              </span>
            </div>
            {!collapsed && (
              <ul
                onFocus={rowWindow.onFocus}
                onDragStart={(event: DragEvent<HTMLUListElement>) => {
                  const hit = rowHitFromEvent(event.target);
                  if (!hit) return;
                  if (writeBlockedRef.current) {
                    event.preventDefault();
                    return;
                  }
                  drag.onDragStart(
                    hit.task,
                    event as unknown as DragEvent<HTMLLIElement>,
                  );
                }}
                onDragOver={(event: DragEvent<HTMLUListElement>) => {
                  if (!drag.activeDragId) return;
                  const hit = rowHitFromEvent(event.target);
                  if (hit)
                    drag.onDragOver(
                      hit.task,
                      event as unknown as DragEvent<HTMLLIElement>,
                    );
                }}
                onDragLeave={(event: DragEvent<HTMLUListElement>) => {
                  if (!drag.activeDragId) return;
                  const hit = rowHitFromEvent(event.target);
                  if (!hit) return;
                  drag.onDragLeave(hit.task, {
                    currentTarget: hit.row,
                    relatedTarget: event.relatedTarget,
                  } as DragEvent<HTMLLIElement>);
                }}
                onDrop={(event: DragEvent<HTMLUListElement>) => {
                  if (!drag.activeDragId) return;
                  const hit = rowHitFromEvent(event.target);
                  if (!hit) return;
                  event.preventDefault();
                  drag.dropOnTarget(
                    hit.task,
                    event.nativeEvent,
                    hit.row,
                    event.dataTransfer,
                  );
                }}
                onDragEnd={() => {
                  if (drag.activeDragId) drag.onDragEnd();
                }}
              >
                {rowWindow
                  .itemsOf(groupIndex)
                  ?.map((item) =>
                    item.kind === "gap" ? (
                      <li
                        key={`gap-${item.after}`}
                        className="task-row-gap"
                        aria-hidden="true"
                        style={{ height: item.height }}
                      />
                    ) : (
                      <TaskRow
                        key={item.row.id}
                        {...rowPropsFor(item.row, context)}
                        position={item.position}
                        setSize={rows.length}
                      />
                    ),
                  ) ??
                  rows.map((task) => (
                    <TaskRow key={task.id} {...rowPropsFor(task, context)} />
                  ))}
              </ul>
            )}
          </section>
        );
      })}
      <footer ref={listSurface} className="task-list-total">
        {tasks.length} {tasks.length === 1 ? "task" : "tasks"}
      </footer>
      <SharedRowMenu
        controller={menu}
        onOpenChange={coordinator.onOpenChange}
        finalFocus={coordinator.finalFocus}
        copyMessageFor={copy.messageFor}
        onCopy={(taskId, event) => {
          void copy.copy(taskId, event);
        }}
        actions={menuActions}
        drag={{
          activeSource: drag.activeSource,
          canStart: drag.canDrag,
          canDrop: drag.canDropOn,
          onStart: (task, event) => drag.startDrag(task, "keyboard", event),
          onDrop: (task, event) => drag.dropOnTarget(task, event, null),
          onCancel: () => drag.cancelDrag(),
        }}
      />
      <DependencyDialog
        hideTrigger
        open={Boolean(dependencyTask)}
        onOpenChange={(isOpen) => {
          if (!isOpen) setDependencyTaskId(undefined);
        }}
        session={session}
        snapshot={snapshot}
        task={dependencyTask}
        canWrite={canWrite}
        busy={dependencyTask ? pending.has(dependencyTask.id) : false}
        profiler={profiler}
      />
    </>
  );
});
