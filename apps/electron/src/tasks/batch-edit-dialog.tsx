import type {
  BulkReport,
  IntentOutcome,
  ProfileSnapshot,
} from "@todo/client-core";
import type { BatchEditReport, BatchEditRow } from "@todo/contract";
import { Button } from "@ui-sdk/react/button";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { Label } from "@ui-sdk/react/label";
import { Radio, RadioGroup, RadioIndicator } from "@ui-sdk/react/radio";
import { useRef, useState } from "react";
import type { DesktopSession } from "../App.tsx";
import { Icon } from "../shell/icons.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import { BatchFieldControls } from "./batch-edit-fields.tsx";
import {
  analyzeBatchTouches,
  type BatchDraftValue,
  type BatchDrawnState,
  type BatchEditField,
  batchFieldChoices,
  batchReportSummary,
  batchRowsById,
  buildBatchEditRequest,
  captureBatchDrawn,
  defaultBatchDraft,
  formatTaskMeta,
  hasBatchSnapshotDrifted,
  retainSelectedTaskIds,
} from "./batch-edit-state.ts";
import { batchEditTasks } from "./bulk-commands.ts";
import { batchInteraction } from "./bulk-interactions.ts";
import type { Task } from "./commands.ts";
import { taskInteraction, useTaskWrite } from "./task-write.ts";
import "./batch-dialogs.css";

type TaskWrite = ReturnType<typeof useTaskWrite>;

function isBatchReport(report: BulkReport): report is BatchEditReport {
  return !("created" in report.totals);
}

function rowReportStatus(row: BatchEditRow, dryRun: boolean): string {
  if (row.outcome === "updated") return dryRun ? "Would update" : "Updated";
  const suffix =
    row.current_version === null ? "" : ` (v${row.current_version})`;
  return `${row.error.message}${suffix}`;
}

export function BatchEditDialogBody({
  snapshot,
  orderedTaskIds,
  profiler,
  canWrite,
  pending,
  write,
  onClose,
}: {
  snapshot: ProfileSnapshot;
  orderedTaskIds?: readonly Task["id"][];
  profiler?: ShellProfiler;
  canWrite: boolean;
  pending: boolean;
  write: TaskWrite;
  onClose: (event: Event | undefined) => void;
}) {
  const [drawn, setDrawn] = useState<BatchDrawnState>(() =>
    captureBatchDrawn(snapshot, orderedTaskIds),
  );
  const [selectedIds, setSelectedIds] = useState<Set<Task["id"]>>(
    () => new Set(),
  );
  const [draft, setDraft] = useState<BatchDraftValue>(defaultBatchDraft);
  const [report, setReport] = useState<BatchEditReport>();
  const [applied, setApplied] = useState(false);

  const busy = pending || write.state.kind === "pending";
  const unknown =
    write.state.kind === "unknown" || write.state.kind === "stale_scope";
  const drifted = hasBatchSnapshotDrifted(drawn, snapshot);
  const touches = analyzeBatchTouches(drawn, selectedIds, draft);
  const reportRows = batchRowsById(report);

  function recordAction(
    category: (typeof batchInteraction)[keyof typeof batchInteraction],
    event: Event | undefined,
  ) {
    const interaction = taskInteraction(profiler, category, event);
    if (interaction)
      write.receipt.current = { interaction, outcome: "completed" };
  }

  function clearStaleWriteFeedback() {
    setReport(undefined);
    if (!unknown && write.state.kind !== "idle") write.reset();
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
    clearStaleWriteFeedback();
  }

  function selectAll(select: boolean, event: Event | undefined) {
    if (busy || applied) return;
    recordAction(batchInteraction.chooseTasks, event);
    setSelectedIds(
      select ? new Set(drawn.tasks.map((task) => task.id)) : new Set(),
    );
    clearStaleWriteFeedback();
  }

  function updateDraft(
    patch: Partial<BatchDraftValue>,
    event: Event | undefined,
  ) {
    if (busy || applied) return;
    recordAction(batchInteraction.editChange, event);
    setDraft((prev) => ({ ...prev, ...patch }));
    clearStaleWriteFeedback();
  }

  function reload(event: Event | undefined) {
    if (busy) return;
    recordAction(batchInteraction.reload, event);
    const nextDrawn = captureBatchDrawn(snapshot, orderedTaskIds);
    setDrawn(nextDrawn);
    setSelectedIds((prev) => retainSelectedTaskIds(prev, nextDrawn));
    setReport(undefined);
    setApplied(false);
    write.reset();
  }

  function submit(dryRun: boolean, event: Event | undefined) {
    if (!canWrite || busy || unknown || applied) return;
    const built = buildBatchEditRequest(drawn, selectedIds, draft, dryRun);
    if (!built.ok) return;
    const category = dryRun ? batchInteraction.preview : batchInteraction.apply;
    write.submit(
      batchEditTasks(built.request),
      undefined,
      category,
      event,
      undefined,
      (outcome: IntentOutcome) => {
        if (
          (outcome.kind === "settled" || outcome.kind === "unchanged") &&
          outcome.bulkReport &&
          isBatchReport(outcome.bulkReport)
        ) {
          setReport(outcome.bulkReport);
          if (!dryRun) setApplied(true);
        }
      },
    );
  }

  const writeError =
    write.state.kind === "refused"
      ? write.state.reason
      : write.state.kind === "failed"
        ? write.state.error.message
        : write.state.kind === "unknown"
          ? write.state.reason
          : write.state.kind === "stale_scope"
            ? "The authorized scope changed. Open History or Reload before trying again."
            : undefined;

  return (
    <>
      <header className="bulk-dialog-header">
        <div>
          <DialogTitle>Edit Tasks</DialogTitle>
          <DialogDescription className="bulk-dialog-subtitle">
            {snapshot.catalog.profile.name} · {drawn.tasks.length} drawn Tasks
          </DialogDescription>
        </div>
        <Button
          type="button"
          className="shell-control"
          aria-label="Close Edit Tasks"
          disabled={busy}
          onClick={(event) => onClose(event.nativeEvent)}
        >
          <Icon name="close" />
        </Button>
      </header>

      <div className="bulk-scroll">
        {!canWrite && (
          <div className="bulk-banner" role="status">
            <p>Offline (read only): reconnect to preview or apply changes.</p>
          </div>
        )}

        {drifted && (
          <div className="bulk-banner" role="status">
            <p>
              New changes arrived in this Profile. Reload to refresh task
              Versions.
            </p>
            <Button
              type="button"
              disabled={busy}
              onClick={(event) => reload(event.nativeEvent)}
            >
              Reload
            </Button>
          </div>
        )}

        <section className="bulk-section" aria-label="Change field">
          <h3 className="bulk-section-title">Field to update</h3>
          <RadioGroup<BatchEditField>
            className="bulk-field-grid"
            aria-label="Field to update"
            value={draft.field}
            disabled={busy || applied}
            onValueChange={(value, details) => {
              if (batchFieldChoices.some((choice) => choice.id === value)) {
                updateDraft({ field: value as BatchEditField }, details.event);
              }
            }}
          >
            {batchFieldChoices.map((choice) => (
              <Radio
                key={choice.id}
                value={choice.id}
                className="bulk-radio-chip"
                title={choice.hint}
              >
                <RadioIndicator />
                {choice.label}
              </Radio>
            ))}
          </RadioGroup>

          <BatchFieldControls
            draft={draft}
            disabled={busy || applied}
            onChange={updateDraft}
          />
        </section>

        <div className="bulk-touches" role="status">
          {touches.valid ? (
            <p>
              What it touches: {touches.willChange.length} will change,{" "}
              {touches.alreadySet.length} already match ({touches.selectedCount}{" "}
              selected).
            </p>
          ) : (
            <p>{touches.error}</p>
          )}
        </div>

        <section className="bulk-section" aria-label="Tasks to edit">
          <div className="bulk-section-head">
            <h3 className="bulk-section-title">
              Tasks ({selectedIds.size} selected)
            </h3>
            <div className="bulk-field-grid">
              <Button
                type="button"
                disabled={busy || applied || drawn.tasks.length === 0}
                onClick={(event) => selectAll(true, event.nativeEvent)}
              >
                Select all
              </Button>
              <Button
                type="button"
                disabled={busy || applied || selectedIds.size === 0}
                onClick={(event) => selectAll(false, event.nativeEvent)}
              >
                Clear
              </Button>
            </div>
          </div>

          {drawn.tasks.length === 0 ? (
            <p className="bulk-dialog-subtitle">No Tasks in this Profile.</p>
          ) : (
            <ul className="bulk-list">
              {drawn.tasks.map((task) => {
                const checked = selectedIds.has(task.id);
                const rowReport = reportRows.get(task.id);
                const alreadyMatch =
                  checked &&
                  touches.valid &&
                  touches.alreadySetIds.has(task.id);
                const rowState = rowReport
                  ? rowReport.outcome
                  : alreadyMatch
                    ? "already"
                    : undefined;
                return (
                  <li key={task.id}>
                    <Label className="bulk-list-row" data-state={rowState}>
                      <Checkbox
                        data-testid={`batch-select-${task.id}`}
                        checked={checked}
                        disabled={busy || applied}
                        onCheckedChange={(next, details) =>
                          toggleTask(task.id, next === true, details.event)
                        }
                      >
                        <CheckboxIndicator>
                          <Icon name="check" />
                        </CheckboxIndicator>
                      </Checkbox>
                      <span className="bulk-row-text">
                        <span className="bulk-row-title">{task.title}</span>
                        <span className="bulk-row-meta">
                          {formatTaskMeta(task, drawn)}
                        </span>
                      </span>
                      <span
                        className="bulk-row-status"
                        data-outcome={rowReport?.outcome}
                      >
                        {rowReport
                          ? rowReportStatus(rowReport, report?.dry_run ?? false)
                          : alreadyMatch
                            ? "Already matches"
                            : checked
                              ? "Will change"
                              : ""}
                      </span>
                    </Label>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {report && (
          <div className="bulk-report-box" role="status">
            <p className="bulk-report-summary">{batchReportSummary(report)}</p>
          </div>
        )}

        {writeError && (
          <p className="bulk-error" role="alert">
            {writeError}
          </p>
        )}
      </div>

      <footer>
        <span className="bulk-footer-status">
          {busy ? "Pending…" : report ? batchReportSummary(report) : ""}
        </span>
        <Button
          type="button"
          disabled={busy}
          onClick={(event) => reload(event.nativeEvent)}
        >
          Reload
        </Button>
        <Button
          type="button"
          disabled={busy}
          onClick={(event) => onClose(event.nativeEvent)}
        >
          {applied ? "Done" : "Cancel"}
        </Button>
        <Button
          type="button"
          disabled={!canWrite || busy || unknown || applied || !touches.valid}
          onClick={(event) => submit(true, event.nativeEvent)}
        >
          Preview
        </Button>
        <Button
          type="button"
          data-variant="solid"
          disabled={!canWrite || busy || unknown || applied || !touches.valid}
          onClick={(event) => submit(false, event.nativeEvent)}
        >
          Apply
        </Button>
      </footer>
    </>
  );
}

export function BatchEditDialog({
  open,
  snapshot,
  orderedTaskIds,
  session,
  profiler,
  canWrite,
  pending,
  onClose,
  returnFocus,
}: {
  open: boolean;
  snapshot: ProfileSnapshot;
  orderedTaskIds?: readonly Task["id"][];
  session: DesktopSession;
  profiler?: ShellProfiler;
  canWrite: boolean;
  pending: boolean;
  onClose: () => void;
  returnFocus: () => HTMLElement | null;
}) {
  const focusStart = useRef<HTMLDivElement>(null);
  const write = useTaskWrite(session, snapshot.profile_id, profiler);
  const busy = pending || write.state.kind === "pending";

  function handleClose(event: Event | undefined) {
    if (busy) return;
    const interaction = taskInteraction(
      profiler,
      batchInteraction.cancel,
      event,
    );
    if (interaction)
      write.receipt.current = { interaction, outcome: "completed" };
    write.reset();
    onClose();
  }

  return (
    <section ref={write.surface}>
      <Dialog
        open={open}
        dismissible={!busy}
        onOpenChange={(next, details) => {
          if (!next) handleClose(details.event);
        }}
      >
        <DialogBackdrop className="bulk-backdrop" />
        <DialogContent
          className="bulk-dialog"
          data-testid="batch-edit-dialog"
          initialFocus={() => focusStart.current}
          finalFocus={returnFocus}
        >
          <div ref={focusStart} tabIndex={-1} className="bulk-dialog-body">
            {open && (
              <BatchEditDialogBody
                snapshot={snapshot}
                orderedTaskIds={orderedTaskIds}
                profiler={profiler}
                canWrite={canWrite}
                pending={pending}
                write={write}
                onClose={handleClose}
              />
            )}
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}
