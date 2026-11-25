import type { ProfileSnapshot } from "@todo/client-core";
import type { BatchEditReport } from "@todo/contract";
import { Button } from "@ui-sdk/react/button";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import { Label } from "@ui-sdk/react/label";
import { type ReactNode, useMemo, useState } from "react";
import type { DesktopSession } from "../App.tsx";
import type { CatalogSearchResult } from "../search/use-search-results.ts";
import { Icon } from "../shell/icons.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import { BatchEditPanelBody } from "./batch-edit-dialog.tsx";
import {
  type BatchCompactStage,
  type BatchDrawnState,
  batchRowOutcomeLabel,
  batchRowsById,
  captureBatchDrawn,
  retainSelectedTaskIds,
} from "./batch-edit-state.ts";
import { batchInteraction } from "./bulk-interactions.ts";
import type { Task } from "./commands.ts";
import { listSignals } from "./list-signals.ts";
import { taskInteraction, useTaskWrite } from "./task-write.ts";

export function BatchTaskList({
  result,
  snapshot,
  drawn,
  selectedIds,
  report,
  busy,
  applied,
  compact,
  onToggleTask,
  onSelectAll,
}: {
  readonly result: CatalogSearchResult;
  readonly snapshot: ProfileSnapshot;
  readonly drawn: BatchDrawnState;
  readonly selectedIds: ReadonlySet<Task["id"]>;
  readonly report: BatchEditReport | undefined;
  readonly busy: boolean;
  readonly applied: boolean;
  readonly compact: boolean;
  readonly onToggleTask: (
    taskId: Task["id"],
    checked: boolean,
    event: Event | undefined,
  ) => void;
  readonly onSelectAll: (select: boolean, event: Event | undefined) => void;
}) {
  const rowsSnapshot = snapshot;
  const signals = useMemo(() => listSignals(rowsSnapshot), [rowsSnapshot]);
  const reportRows = batchRowsById(report);
  const byId = useMemo(
    () => new Map(drawn.tasks.map((task) => [task.id, task])),
    [drawn.tasks],
  );

  const visibleTasks = useMemo(() => {
    return result.groups.flatMap((group) =>
      group.task_ids.flatMap((id) => {
        const found = byId.get(id) ?? rowsSnapshot.tasks.get(id);
        return found ? [found] : [];
      }),
    );
  }, [result, byId, rowsSnapshot]);

  const groupedRows = useMemo(() => {
    return result.groups.flatMap(({ name, task_ids }) => {
      const rows = task_ids.flatMap((id) => {
        const found = byId.get(id) ?? rowsSnapshot.tasks.get(id);
        return found ? [found] : [];
      });
      return rows.length > 0 ? [{ name, rows }] : [];
    });
  }, [result, byId, rowsSnapshot]);

  const visibleIds = visibleTasks.map((t) => t.id);
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));

  return (
    <div className="batch-task-list" data-testid="batch-task-list">
      {!compact && (
        <div className="batch-list-toolbar">
          <span>
            {selectedIds.size} of {drawn.tasks.length} selected
          </span>
          <div className="batch-list-toolbar-actions">
            <Button
              type="button"
              disabled={busy || applied || visibleIds.length === 0}
              onClick={(event) =>
                onSelectAll(!allVisibleSelected, event.nativeEvent)
              }
            >
              {allVisibleSelected ? "Select none" : "Select all"}
            </Button>
          </div>
        </div>
      )}

      {groupedRows.length === 0 ? (
        <p className="task-list-empty">No Tasks in this view.</p>
      ) : (
        groupedRows.map(({ name, rows }) => (
          <section key={name} aria-label={name} className="task-group">
            <div className="task-group-heading">
              <h2>{name}</h2>
              <span>
                {rows.length} {rows.length === 1 ? "task" : "tasks"}
              </span>
            </div>
            <ul className="batch-select-rows">
              {rows.map((task) => {
                const checked = selectedIds.has(task.id);
                const sig = signals(task);
                const rowReport = reportRows.get(task.id);
                return (
                  <li key={task.id}>
                    <Label
                      className="batch-select-row"
                      data-selected={checked ? "true" : undefined}
                      data-outcome={rowReport?.outcome}
                    >
                      <Checkbox
                        data-testid={`batch-select-${task.id}`}
                        checked={checked}
                        disabled={busy || applied}
                        onCheckedChange={(next, details) =>
                          onToggleTask(task.id, next === true, details.event)
                        }
                      >
                        <CheckboxIndicator>
                          <Icon name="check" />
                        </CheckboxIndicator>
                      </Checkbox>
                      <span className="batch-select-main">
                        <span className="batch-select-title">{task.title}</span>
                        <span className="batch-select-meta">
                          <span>{task.priority}</span>
                          {sig.project && <span>{sig.project}</span>}
                          {sig.date && <span>{sig.date.text}</span>}
                          {task.energy !== null && <span>E{task.energy}</span>}
                          <span>v{task.version}</span>
                        </span>
                      </span>
                      {rowReport && (
                        <span
                          className="batch-row-chip"
                          data-outcome={rowReport.outcome}
                        >
                          {batchRowOutcomeLabel(
                            rowReport,
                            report?.dry_run ?? false,
                          )}
                        </span>
                      )}
                    </Label>
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

export function BatchSelectBar({
  selectedCount,
  totalCount,
  disabled,
  onSelectAll,
  onEdit,
  onClose,
}: {
  readonly selectedCount: number;
  readonly totalCount: number;
  readonly disabled: boolean;
  readonly onSelectAll: (select: boolean, event: Event | undefined) => void;
  readonly onEdit: (event: Event | undefined) => void;
  readonly onClose: (event: Event | undefined) => void;
}) {
  const allSelected = totalCount > 0 && selectedCount >= totalCount;
  return (
    <section
      className="batch-select-bar"
      data-testid="batch-select-bar"
      aria-label="Batch selection"
    >
      <Button
        type="button"
        className="shell-control"
        aria-label="Cancel Edit Tasks"
        disabled={disabled}
        onClick={(event) => onClose(event.nativeEvent)}
      >
        <Icon name="close" />
      </Button>
      <span className="batch-select-bar-count">
        {selectedCount} of {totalCount}
      </span>
      <Button
        type="button"
        disabled={disabled || totalCount === 0}
        onClick={(event) => onSelectAll(!allSelected, event.nativeEvent)}
      >
        {allSelected ? "None" : "All"}
      </Button>
      <Button
        type="button"
        data-variant="solid"
        data-testid="batch-edit-selected"
        disabled={disabled || selectedCount === 0}
        onClick={(event) => onEdit(event.nativeEvent)}
      >
        Edit {selectedCount}
      </Button>
    </section>
  );
}

export function useBatchEditSession({
  snapshot,
  compact,
  session,
  profiler,
  canWrite,
  pending,
  returnFocus,
}: {
  readonly snapshot: ProfileSnapshot;
  readonly compact: boolean;
  readonly session: DesktopSession;
  readonly profiler?: ShellProfiler | undefined;
  readonly canWrite: boolean;
  readonly pending: boolean;
  readonly returnFocus?: () => HTMLElement | null;
}) {
  const [open, setOpen] = useState(false);
  const [compactStage, setCompactStage] = useState<BatchCompactStage>("select");
  const [drawn, setDrawn] = useState<BatchDrawnState>(() =>
    captureBatchDrawn(snapshot),
  );
  const [selectedIds, setSelectedIds] = useState<Set<Task["id"]>>(
    () => new Set(),
  );
  const [report, setReport] = useState<BatchEditReport>();
  const [applied, setApplied] = useState(false);

  const write = useTaskWrite(session, snapshot.profile_id, profiler);
  const busy = pending || write.state.kind === "pending";
  const orderedIds = snapshot.catalog.views.all.flatMap((g) => g.task_ids);

  function recordAction(
    category: (typeof batchInteraction)[keyof typeof batchInteraction],
    event: Event | undefined,
  ) {
    const interaction = taskInteraction(profiler, category, event);
    if (interaction)
      write.receipt.current = { interaction, outcome: "completed" };
  }

  function openBatch() {
    setDrawn(captureBatchDrawn(snapshot, orderedIds));
    setSelectedIds(new Set());
    setReport(undefined);
    setApplied(false);
    setCompactStage("select");
    write.reset();
    setOpen(true);
  }

  function closeBatch(event?: Event | undefined) {
    if (busy) return;
    recordAction(batchInteraction.cancel, event);
    write.reset();
    setOpen(false);
    setCompactStage("select");
    returnFocus?.()?.focus();
  }

  function reload(event: Event | undefined) {
    if (busy) return;
    recordAction(batchInteraction.reload, event);
    const nextDrawn = captureBatchDrawn(snapshot, orderedIds);
    setDrawn(nextDrawn);
    setSelectedIds((prev) => retainSelectedTaskIds(prev, nextDrawn));
    setReport(undefined);
    setApplied(false);
    write.reset();
  }

  function toggleTask(
    taskId: Task["id"],
    checked: boolean,
    event: Event | undefined,
  ) {
    if (busy || applied) return;
    recordAction(batchInteraction.chooseTasks, event);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(taskId);
      else next.delete(taskId);
      return next;
    });
    setReport(undefined);
    if (write.state.kind !== "idle" && write.state.kind !== "unknown") {
      write.reset();
    }
  }

  function selectAll(select: boolean, event: Event | undefined) {
    if (busy || applied) return;
    recordAction(batchInteraction.chooseTasks, event);
    setSelectedIds(
      select ? new Set(drawn.tasks.map((task) => task.id)) : new Set(),
    );
    setReport(undefined);
  }

  const showPanel = open && (!compact || compactStage === "edit");

  const panel: ReactNode = showPanel ? (
    <BatchEditPanelBody
      snapshot={snapshot}
      drawn={drawn}
      selectedIds={selectedIds}
      canWrite={canWrite}
      pending={pending}
      compact={compact}
      write={write}
      report={report}
      setReport={setReport}
      applied={applied}
      setApplied={setApplied}
      surfaceRef={write.surface}
      onReload={reload}
      onBackToList={compact ? () => setCompactStage("select") : undefined}
      onClose={closeBatch}
      recordAction={recordAction}
    />
  ) : undefined;

  function renderList(
    result: CatalogSearchResult,
    rowsSnapshot: ProfileSnapshot,
  ): ReactNode {
    return (
      <>
        <BatchTaskList
          result={result}
          snapshot={rowsSnapshot}
          drawn={drawn}
          selectedIds={selectedIds}
          report={report}
          busy={busy}
          applied={applied}
          compact={compact}
          onToggleTask={toggleTask}
          onSelectAll={selectAll}
        />
        {compact && compactStage === "select" && (
          <BatchSelectBar
            selectedCount={selectedIds.size}
            totalCount={drawn.tasks.length}
            disabled={busy || applied}
            onSelectAll={selectAll}
            onEdit={() => setCompactStage("edit")}
            onClose={closeBatch}
          />
        )}
      </>
    );
  }

  return {
    open,
    panel,
    renderList,
    openBatch,
    closeBatch,
  };
}
