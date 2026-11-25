import type {
  BulkReport,
  IntentOutcome,
  ProfileSnapshot,
} from "@todo/client-core";
import type { BatchEditReport, BatchEditRequest } from "@todo/contract";
import { Button } from "@ui-sdk/react/button";
import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import { useEffect, useRef, useState } from "react";
import { Icon } from "../shell/icons.tsx";
import { BatchFieldControls } from "./batch-edit-fields.tsx";
import {
  activeFieldsForMode,
  advanceBatchItems,
  analyzeBatchTouches,
  analyzeFormTouches,
  type BatchDraftValue,
  type BatchDrawnState,
  type BatchEditField,
  type BatchEditMode,
  type BatchFormDraft,
  type BatchTaskDiff,
  batchFieldChoices,
  batchReportSummary,
  batchRowsById,
  buildBatchEditRequests,
  canApplyBatch,
  createBatchFormDraft,
  describeTaskDiffs,
  hasBatchSnapshotDrifted,
  mergeStepReports,
} from "./batch-edit-state.ts";
import { BatchTouchesPreview } from "./batch-edit-touches.tsx";
import { batchEditTasks } from "./bulk-commands.ts";
import { batchInteraction } from "./bulk-interactions.ts";
import type { Task } from "./commands.ts";
import type { useTaskWrite } from "./task-write.ts";
import "./batch-edit-panel.css";

type TaskWrite = ReturnType<typeof useTaskWrite>;

function isBatchReport(report: BulkReport): report is BatchEditReport {
  return !("created" in report.totals);
}

function writeErrorMessage(write: TaskWrite): string | undefined {
  if (write.state.kind === "refused") return write.state.reason;
  if (write.state.kind === "failed") return write.state.error.message;
  if (write.state.kind === "unknown") return write.state.reason;
  if (write.state.kind === "stale_scope") {
    return "The authorized scope changed. Reload Tasks before trying again.";
  }
  return undefined;
}

export function BatchEditPanelBody({
  snapshot,
  drawn,
  selectedIds,
  canWrite,
  pending,
  compact,
  write,
  report,
  setReport,
  applied,
  setApplied,
  surfaceRef,
  onReload,
  onBackToList,
  onClose,
  recordAction,
}: {
  readonly snapshot: ProfileSnapshot;
  readonly drawn: BatchDrawnState;
  readonly selectedIds: ReadonlySet<Task["id"]>;
  readonly canWrite: boolean;
  readonly pending: boolean;
  readonly compact: boolean;
  readonly write: TaskWrite;
  readonly report: BatchEditReport | undefined;
  readonly setReport: (next: BatchEditReport | undefined) => void;
  readonly applied: boolean;
  readonly setApplied: (next: boolean) => void;
  readonly surfaceRef?: React.RefObject<HTMLElement | null>;
  readonly onReload: (event: Event | undefined) => void;
  readonly onBackToList?: (event: Event | undefined) => void;
  readonly onClose: (event: Event | undefined) => void;
  readonly recordAction: (
    category: (typeof batchInteraction)[keyof typeof batchInteraction],
    event: Event | undefined,
  ) => void;
}) {
  const [mode, setMode] = useState<BatchEditMode>("one");
  const [compactPickedField, setCompactPickedField] = useState<
    BatchEditField | undefined
  >(() => (compact ? undefined : "priority"));
  const [form, setForm] = useState<BatchFormDraft>(() =>
    createBatchFormDraft(compact ? undefined : "priority"),
  );
  const [dirtySincePreview, setDirtySincePreview] = useState(false);

  useEffect(() => {
    if (!compact && !compactPickedField) {
      setCompactPickedField(form.draft.field);
    }
  }, [compact, compactPickedField, form.draft.field]);

  const busy = pending || write.state.kind === "pending";
  const unknown =
    write.state.kind === "unknown" || write.state.kind === "stale_scope";
  const drifted = hasBatchSnapshotDrifted(drawn, snapshot);
  const projects = snapshot.catalog.projects.map((p) => p.name);
  const tags = snapshot.catalog.tags.map((t) => t.name);
  const todayDay = snapshot.view_clock.day;

  const activeField = mode === "one" ? compactPickedField : form.draft.field;
  const activeFields = activeFieldsForMode(mode, form, activeField);
  const touches =
    mode === "one"
      ? compactPickedField
        ? analyzeBatchTouches(drawn, selectedIds, form.draft)
        : ({
            valid: false,
            error: "Pick a field to change.",
            willChange: [],
            alreadySet: [],
            alreadySetIds: new Set<Task["id"]>(),
            selectedCount: selectedIds.size,
          } as const)
      : analyzeFormTouches(drawn, selectedIds, form);

  const selectedTasks = drawn.tasks.filter((task) => selectedIds.has(task.id));
  const beforesRef = useRef<readonly BatchTaskDiff[]>([]);
  if (!applied || beforesRef.current.length === 0) {
    beforesRef.current = describeTaskDiffs(
      selectedTasks,
      activeFields,
      form.draft,
      drawn,
    );
  }
  const taskDiffs = beforesRef.current;
  const reportRows = batchRowsById(report);
  const hasConflicts =
    report?.items.some(
      (row) => row.outcome === "rejected" && row.error.code === "occ_conflict",
    ) ?? false;

  function markEdited(event: Event | undefined) {
    recordAction(batchInteraction.editChange, event);
    setDirtySincePreview(true);
    setReport(undefined);
    if (!unknown && write.state.kind !== "idle") write.reset();
  }

  function selectField(next: BatchEditField, event: Event | undefined) {
    if (busy || applied) return;
    setCompactPickedField(next);
    setForm((prev) => ({
      ...prev,
      draft: { ...prev.draft, field: next },
    }));
    markEdited(event);
  }

  function switchMode(next: BatchEditMode, event: Event | undefined) {
    if (busy || applied) return;
    setMode(next);
    if (next === "form" && compactPickedField) {
      setForm((prev) => {
        const nextSet = new Set(prev.enabledFields);
        nextSet.add(compactPickedField);
        return { ...prev, enabledFields: nextSet };
      });
    }
    markEdited(event);
  }

  function updateDraft(
    field: BatchEditField,
    patch: Partial<BatchDraftValue>,
    event: Event | undefined,
  ) {
    if (busy || applied) return;
    setForm((prev) => {
      const nextSet = new Set(prev.enabledFields);
      nextSet.add(field);
      return {
        draft: { ...prev.draft, ...patch, field },
        enabledFields: nextSet,
      };
    });
    markEdited(event);
  }

  function toggleKeepAsIs(
    field: BatchEditField,
    keepAsIs: boolean,
    event: Event | undefined,
  ) {
    if (busy || applied) return;
    setForm((prev) => {
      const nextSet = new Set(prev.enabledFields);
      if (keepAsIs) nextSet.delete(field);
      else nextSet.add(field);
      return { ...prev, enabledFields: nextSet };
    });
    markEdited(event);
  }

  function submit(dryRun: boolean, event: Event | undefined) {
    if (!canWrite || busy || unknown || applied) return;
    if (
      !dryRun &&
      !canApplyBatch({
        report,
        canWrite,
        busy,
        unknown,
        applied,
        valid: touches.valid,
        dirtySincePreview,
      })
    ) {
      return;
    }
    const built = buildBatchEditRequests(
      drawn,
      selectedIds,
      mode,
      form,
      dryRun,
    );
    if (!built.ok || built.requests.length === 0) return;

    const requests = built.requests;
    const category = dryRun ? batchInteraction.preview : batchInteraction.apply;

    const runStep = (
      stepIndex: number,
      stepPayload: BatchEditRequest,
      accumulated: BatchEditReport | undefined,
      stepEvent: Event | undefined,
    ) => {
      write.submit(
        batchEditTasks(stepPayload),
        undefined,
        category,
        stepEvent,
        undefined,
        (outcome: IntentOutcome) => {
          if (
            (outcome.kind === "settled" || outcome.kind === "unchanged") &&
            outcome.bulkReport &&
            isBatchReport(outcome.bulkReport)
          ) {
            const merged = mergeStepReports(
              accumulated,
              outcome.bulkReport,
              dryRun,
            );
            const nextStep = advanceBatchItems(
              requests,
              stepIndex + 1,
              outcome.bulkReport,
              dryRun,
            );
            if (nextStep) {
              queueMicrotask(() =>
                runStep(stepIndex + 1, nextStep, merged, undefined),
              );
              return;
            }
            setReport(merged);
            setDirtySincePreview(false);
            if (!dryRun) setApplied(true);
          }
        },
      );
    };

    const first = requests[0];
    if (first) runStep(0, first, undefined, event);
  }

  const applyEnabled = canApplyBatch({
    report,
    canWrite,
    busy,
    unknown,
    applied,
    valid: touches.valid,
    dirtySincePreview,
  });
  const writeError = writeErrorMessage(write);
  const questionFirst = compact && mode === "one" && !compactPickedField;

  return (
    <section
      ref={surfaceRef}
      className="batch-panel"
      data-testid="batch-edit-panel"
      data-mode={mode}
      data-compact={compact ? "true" : "false"}
      aria-label="Edit Tasks"
    >
      <header className="batch-panel-head">
        <div className="batch-panel-head-title">
          {compact && onBackToList && (
            <Button
              type="button"
              className="shell-control"
              data-testid="batch-back-to-tasks"
              disabled={busy}
              onClick={(event) => onBackToList(event.nativeEvent)}
            >
              <Icon name="back" />
              Tasks
            </Button>
          )}
          <div>
            <h2 className="batch-panel-title">Edit Tasks</h2>
            <p className="batch-panel-subtitle">
              {selectedIds.size} selected · {snapshot.catalog.profile.name}
            </p>
          </div>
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

      <div className="batch-panel-mode">
        <SegmentedControl
          aria-label="Edit mode"
          className="batch-segmented"
          value={mode}
          disabled={busy || applied}
          onValueChange={(value, details) => {
            if (value === "one" || value === "form") {
              switchMode(value, details.event);
            }
          }}
        >
          <SegmentedControlIndicator />
          <SegmentedControlItem value="one">One change</SegmentedControlItem>
          <SegmentedControlItem value="form">Form</SegmentedControlItem>
        </SegmentedControl>
      </div>

      <div className="batch-panel-scroll">
        {!canWrite && (
          <div className="batch-panel-banner" role="status">
            <p>Offline (read only): reconnect to preview or apply changes.</p>
          </div>
        )}

        {(drifted || hasConflicts) && (
          <div className="batch-panel-banner" role="status">
            <p>
              {hasConflicts
                ? "Some Tasks changed elsewhere. Reload Tasks to refresh Versions."
                : "New changes arrived in this Profile. Reload Tasks to refresh Versions."}
            </p>
            <Button
              type="button"
              data-testid="batch-reload-tasks"
              disabled={busy}
              onClick={(event) => {
                setDirtySincePreview(false);
                onReload(event.nativeEvent);
              }}
            >
              Reload Tasks
            </Button>
          </div>
        )}

        {mode === "one" && (
          <section className="batch-field-stack" aria-label="Change field">
            {questionFirst ? (
              <>
                <h3 className="bulk-section-title">
                  What do you want to change?
                </h3>
                <RadioGroup<BatchEditField>
                  className="batch-question-grid"
                  aria-label="What do you want to change?"
                  value={null}
                  disabled={busy || applied}
                  onValueChange={(value, details) => {
                    if (value)
                      selectField(value as BatchEditField, details.event);
                  }}
                >
                  {batchFieldChoices.map((choice) => (
                    <Radio
                      key={choice.id}
                      value={choice.id}
                      className="batch-field-chip"
                    >
                      {choice.label}
                    </Radio>
                  ))}
                </RadioGroup>
              </>
            ) : (
              <>
                <RadioGroup<BatchEditField>
                  className={
                    compact ? "batch-compact-strip" : "batch-field-grid"
                  }
                  aria-label="Field to update"
                  value={activeField ?? "priority"}
                  disabled={busy || applied}
                  onValueChange={(value, details) => {
                    if (value)
                      selectField(value as BatchEditField, details.event);
                  }}
                >
                  {batchFieldChoices.map((choice) => (
                    <Radio
                      key={choice.id}
                      value={choice.id}
                      className="batch-field-chip"
                    >
                      {compact ? choice.shortLabel : choice.label}
                    </Radio>
                  ))}
                </RadioGroup>

                <BatchFieldControls
                  draft={form.draft}
                  disabled={busy || applied}
                  projects={projects}
                  tags={tags}
                  todayDay={todayDay}
                  onChange={(patch, event) =>
                    updateDraft(activeField ?? "priority", patch, event)
                  }
                />
              </>
            )}
          </section>
        )}

        {mode === "form" && (
          <section className="batch-form-list" aria-label="All fields">
            {batchFieldChoices.map((choice) => {
              const enabled = form.enabledFields.has(choice.id);
              return (
                <div key={choice.id} className="batch-form-card">
                  <div className="batch-form-card-head">
                    <strong>{choice.label}</strong>
                    <Button
                      type="button"
                      disabled={busy || applied}
                      onClick={(event) =>
                        toggleKeepAsIs(choice.id, enabled, event.nativeEvent)
                      }
                    >
                      {enabled ? "Keep as is" : "Change"}
                    </Button>
                  </div>
                  {enabled ? (
                    <BatchFieldControls
                      draft={{ ...form.draft, field: choice.id }}
                      disabled={busy || applied}
                      projects={projects}
                      tags={tags}
                      todayDay={todayDay}
                      onChange={(patch, event) =>
                        updateDraft(choice.id, patch, event)
                      }
                    />
                  ) : (
                    <span className="batch-help-note">Keep as is</span>
                  )}
                </div>
              );
            })}
          </section>
        )}

        {activeFields.length > 0 && (
          <BatchTouchesPreview
            touches={touches}
            taskDiffs={taskDiffs}
            reportRows={reportRows}
            dryRun={report?.dry_run ?? false}
          />
        )}

        {report && (
          <div className="batch-panel-banner" role="status">
            <p>{batchReportSummary(report)}</p>
          </div>
        )}

        {writeError && (
          <p className="bulk-error" role="alert">
            {writeError}
          </p>
        )}
      </div>

      <footer className="batch-panel-footer">
        <span className="batch-panel-status">
          {busy ? "Pending…" : report ? batchReportSummary(report) : ""}
        </span>
        {applied ? (
          <>
            {hasConflicts && (
              <Button
                type="button"
                disabled={busy}
                onClick={(event) => {
                  setDirtySincePreview(false);
                  onReload(event.nativeEvent);
                }}
              >
                Reload Tasks
              </Button>
            )}
            <Button
              type="button"
              data-variant="solid"
              data-testid="batch-done"
              disabled={busy}
              onClick={(event) => onClose(event.nativeEvent)}
            >
              Done
            </Button>
          </>
        ) : (
          <>
            <Button
              type="button"
              disabled={busy}
              onClick={(event) => {
                setDirtySincePreview(false);
                onReload(event.nativeEvent);
              }}
            >
              Reload
            </Button>
            <Button
              type="button"
              data-testid="batch-preview"
              disabled={!canWrite || busy || unknown || !touches.valid}
              onClick={(event) => submit(true, event.nativeEvent)}
            >
              Preview
            </Button>
            <Button
              type="button"
              data-testid="batch-apply"
              data-variant="solid"
              disabled={!applyEnabled}
              onClick={(event) => submit(false, event.nativeEvent)}
            >
              Apply
            </Button>
          </>
        )}
      </footer>
    </section>
  );
}

export const BatchEditPanel = BatchEditPanelBody;
