import type {
  BulkReport,
  IntentOutcome,
  ProfileSnapshot,
} from "@todo/client-core";
import type { ImportReport, ImportRow } from "@todo/contract";
import { Button } from "@ui-sdk/react/button";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Label } from "@ui-sdk/react/label";
import { Textarea } from "@ui-sdk/react/textarea";
import { type ChangeEvent, useRef, useState } from "react";
import type { DesktopSession } from "../App.tsx";
import { Icon } from "../shell/icons.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import { importTasks } from "./bulk-commands.ts";
import { importInteraction } from "./bulk-interactions.ts";
import {
  buildImportRequest,
  captureImportDrawn,
  hasImportSnapshotDrifted,
  IMPORT_PREVIEW_LIMIT,
  type ImportDrawnState,
  importReportSummary,
  importRowsByExternalId,
  type ParsedImportRow,
  parseImportDocument,
} from "./import-tasks-state.ts";
import { taskInteraction, useTaskWrite } from "./task-write.ts";
import "./batch-dialogs.css";

type TaskWrite = ReturnType<typeof useTaskWrite>;

const SAMPLE_IMPORT_JSON = JSON.stringify(
  [
    {
      external_id: "sample-1",
      title: "Sample imported Task",
      priority: "P2",
      status: "open",
    },
  ],
  null,
  2,
);

function isImportReport(report: BulkReport): report is ImportReport {
  return "created" in report.totals;
}

function rowOutcomeText(
  parsed: ParsedImportRow,
  serverRow: ImportRow | undefined,
  dryRun: boolean,
): string {
  if (serverRow) {
    if (serverRow.outcome === "rejected") return serverRow.error.message;
    if (dryRun) {
      if (serverRow.outcome === "created") return "Would create";
      if (serverRow.outcome === "updated") return "Would update";
      return "No change";
    }
    return serverRow.outcome;
  }
  if (parsed.errors.length > 0) return parsed.errors.join(" ");
  if (parsed.matchedTask) return `Matches v${parsed.matchedTask.version}`;
  return "New item";
}

export function ImportTasksDialogBody({
  snapshot,
  profiler,
  canWrite,
  pending,
  write,
  onClose,
}: {
  snapshot: ProfileSnapshot;
  profiler?: ShellProfiler;
  canWrite: boolean;
  pending: boolean;
  write: TaskWrite;
  onClose: () => void;
}) {
  const [drawn, setDrawn] = useState<ImportDrawnState>(() =>
    captureImportDrawn(snapshot),
  );
  const [sourceText, setSourceText] = useState("");
  const [fileName, setFileName] = useState<string>();
  const [closeMissing, setCloseMissing] = useState(false);
  const [report, setReport] = useState<ImportReport>();
  const [applied, setApplied] = useState(false);
  const [inspectedIndex, setInspectedIndex] = useState<number>();

  const busy = pending || write.state.kind === "pending";
  const unknown =
    write.state.kind === "unknown" || write.state.kind === "stale_scope";
  const drifted = hasImportSnapshotDrifted(drawn, snapshot);
  const parsed = parseImportDocument(sourceText, drawn, fileName);
  const reportRows = importRowsByExternalId(report);
  const visibleRows = parsed.ok
    ? parsed.rows.slice(0, IMPORT_PREVIEW_LIMIT)
    : [];
  const inspectedRow =
    parsed.ok && inspectedIndex !== undefined
      ? parsed.rows[inspectedIndex]
      : undefined;
  const inspectedServerRow = inspectedRow
    ? reportRows.get(inspectedRow.externalId)
    : undefined;

  const requestCheck = parsed.ok
    ? buildImportRequest(parsed, { dryRun: true, closeMissing })
    : parsed;

  function recordAction(
    category: (typeof importInteraction)[keyof typeof importInteraction],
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

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file || busy || applied) return;
    recordAction(importInteraction.choose, event.nativeEvent);
    setFileName(file.name);
    setInspectedIndex(undefined);
    clearStaleWriteFeedback();
    void file.text().then((text) => setSourceText(text));
    event.target.value = "";
  }

  function loadSample(event: Event | undefined) {
    if (busy || applied) return;
    recordAction(importInteraction.choose, event);
    setFileName("sample-import.json");
    setSourceText(SAMPLE_IMPORT_JSON);
    setInspectedIndex(undefined);
    clearStaleWriteFeedback();
  }

  function retryOrReload(event: Event | undefined) {
    if (busy) return;
    recordAction(importInteraction.retry, event);
    setDrawn(captureImportDrawn(snapshot));
    setReport(undefined);
    setApplied(false);
    write.reset();
  }

  function inspectRow(index: number, event: Event | undefined) {
    recordAction(importInteraction.inspect, event);
    setInspectedIndex((prev) => (prev === index ? undefined : index));
  }

  function submit(dryRun: boolean, event: Event | undefined) {
    if (!canWrite || busy || unknown || applied || !parsed.ok) return;
    const built = buildImportRequest(parsed, { dryRun, closeMissing });
    if (!built.ok) return;
    const category = dryRun
      ? importInteraction.preview
      : importInteraction.apply;
    write.submit(
      importTasks(built.request),
      undefined,
      category,
      event,
      undefined,
      (outcome: IntentOutcome) => {
        if (
          (outcome.kind === "settled" || outcome.kind === "unchanged") &&
          outcome.bulkReport &&
          isImportReport(outcome.bulkReport)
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
            ? "The authorized scope changed. Open History or Retry before trying again."
            : undefined;

  return (
    <>
      <header className="bulk-dialog-header">
        <div>
          <DialogTitle>Import Tasks</DialogTitle>
          <DialogDescription className="bulk-dialog-subtitle">
            {snapshot.catalog.profile.name} ·{" "}
            {parsed.ok
              ? `${parsed.rows.length} items${fileName ? ` · ${fileName}` : ""}`
              : "Paste or choose JSON items"}
          </DialogDescription>
        </div>
        <Button
          type="button"
          className="shell-control"
          aria-label="Close Import Tasks"
          disabled={busy}
          onClick={onClose}
        >
          <Icon name="close" />
        </Button>
      </header>

      <div className="bulk-scroll">
        {!canWrite && (
          <div className="bulk-banner" role="status">
            <p>Offline (read only): reconnect to preview or import Tasks.</p>
          </div>
        )}

        {drifted && (
          <div className="bulk-banner" role="status">
            <p>
              New changes arrived in this Profile. Retry to refresh matched
              Versions.
            </p>
            <Button
              type="button"
              disabled={busy}
              onClick={(event) => retryOrReload(event.nativeEvent)}
            >
              Reload
            </Button>
          </div>
        )}

        <section className="bulk-section" aria-label="Import source">
          <div className="bulk-section-head">
            <h3 className="bulk-section-title">Import JSON</h3>
            <div className="bulk-field-grid">
              <label className="bulk-radio-chip">
                Choose file
                <input
                  type="file"
                  accept=".json,application/json"
                  className="sr-only"
                  disabled={busy || applied}
                  onChange={handleFileChange}
                />
              </label>
              <Button
                type="button"
                disabled={busy || applied}
                onClick={(event) => loadSample(event.nativeEvent)}
              >
                Load sample
              </Button>
            </div>
          </div>

          <Field name="import-json">
            <FieldLabel className="sr-only">Import JSON items</FieldLabel>
            <Textarea
              aria-label="Import JSON items"
              className="bulk-textarea"
              value={sourceText}
              readOnly={busy || applied}
              placeholder='[{"external_id": "ext-1", "title": "Imported Task"}]'
              onValueChange={(value, details) => {
                if (busy || applied) return;
                recordAction(importInteraction.edit, details.event);
                setSourceText(value);
                setInspectedIndex(undefined);
                clearStaleWriteFeedback();
              }}
            />
          </Field>

          <Label className="bulk-radio-chip">
            <Checkbox
              checked={closeMissing}
              disabled={busy || applied}
              onCheckedChange={(checked, details) => {
                if (busy || applied) return;
                recordAction(importInteraction.edit, details.event);
                setCloseMissing(checked === true);
                clearStaleWriteFeedback();
              }}
            >
              <CheckboxIndicator>
                <Icon name="check" />
              </CheckboxIndicator>
            </Checkbox>
            Close missing tracked Tasks ({drawn.openWithExternalId.length}{" "}
            candidates)
          </Label>
        </section>

        {!parsed.ok && sourceText.trim().length > 0 && (
          <p className="bulk-error" role="alert">
            {parsed.error}
          </p>
        )}

        {parsed.ok && parsed.unknownFields.length > 0 && (
          <p className="bulk-unknown-note" role="status">
            Unknown fields rejected by schema: {parsed.unknownFields.join(", ")}
          </p>
        )}

        {parsed.ok && (
          <section className="bulk-section" aria-label="Import items">
            <div className="bulk-section-head">
              <h3 className="bulk-section-title">
                Items ({parsed.rows.length} total, {parsed.invalidCount}{" "}
                invalid)
              </h3>
              {parsed.rows.length > IMPORT_PREVIEW_LIMIT && (
                <span className="bulk-dialog-subtitle">
                  Showing first {IMPORT_PREVIEW_LIMIT} of {parsed.rows.length}
                </span>
              )}
            </div>

            {visibleRows.length === 0 ? (
              <p className="bulk-dialog-subtitle">No items in payload.</p>
            ) : (
              <ul className="bulk-list">
                {visibleRows.map((row) => {
                  const serverRow = reportRows.get(row.externalId);
                  const rejected =
                    row.errors.length > 0 || serverRow?.outcome === "rejected";
                  const rowState = rejected
                    ? "rejected"
                    : serverRow?.outcome === "unchanged"
                      ? "unchanged"
                      : undefined;
                  return (
                    <li key={`${row.index}:${row.externalId}`}>
                      <div className="bulk-list-row" data-state={rowState}>
                        <span className="bulk-row-text">
                          <span className="bulk-row-title">
                            {row.externalId} · {row.title}
                          </span>
                          <span className="bulk-row-meta">
                            {row.status || "open"}
                            {row.effectiveVersion !== undefined &&
                            row.effectiveVersion !== null
                              ? ` · v${row.effectiveVersion}`
                              : ""}
                          </span>
                        </span>
                        <span
                          className="bulk-row-status"
                          data-outcome={
                            rejected ? "rejected" : serverRow?.outcome
                          }
                        >
                          {rowOutcomeText(
                            row,
                            serverRow,
                            report?.dry_run ?? false,
                          )}
                        </span>
                        <Button
                          type="button"
                          onClick={(event) =>
                            inspectRow(row.index, event.nativeEvent)
                          }
                        >
                          {inspectedIndex === row.index ? "Hide" : "Inspect"}
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            {inspectedRow && (
              <section
                className="bulk-inspect-detail"
                aria-label="Inspected item"
              >
                <p>
                  <strong>External id:</strong> {inspectedRow.externalId}
                </p>
                {inspectedRow.matchedTask && (
                  <p>
                    <strong>Matched Task:</strong> {inspectedRow.matchedTask.id}{" "}
                    (v{inspectedRow.matchedTask.version})
                  </p>
                )}
                {inspectedServerRow && (
                  <p>
                    <strong>Outcome:</strong> {inspectedServerRow.outcome}
                    {inspectedServerRow.changed_fields.length > 0
                      ? ` · changed: ${inspectedServerRow.changed_fields.join(", ")}`
                      : ""}
                  </p>
                )}
                {inspectedServerRow?.outcome === "rejected" && (
                  <p className="bulk-error">
                    {inspectedServerRow.error.message}
                  </p>
                )}
                {inspectedRow.errors.length > 0 && (
                  <p className="bulk-error">
                    Validation: {inspectedRow.errors.join(" ")}
                  </p>
                )}
              </section>
            )}
          </section>
        )}

        {report && (
          <div className="bulk-report-box" role="status">
            <p className="bulk-report-summary">{importReportSummary(report)}</p>
            {(() => {
              const parsedIds = new Set(
                parsed.ok ? parsed.rows.map((row) => row.externalId) : [],
              );
              const extraRows = report.items.filter(
                (row) => !parsedIds.has(row.external_id),
              );
              if (extraRows.length === 0) return null;
              return (
                <ul
                  className="bulk-list"
                  aria-label="Additional import outcomes"
                >
                  {extraRows.map((row) => (
                    <li key={row.external_id}>
                      <div
                        className="bulk-list-row"
                        data-state={
                          row.outcome === "rejected" ? "rejected" : row.outcome
                        }
                      >
                        <span className="bulk-row-text">
                          <span className="bulk-row-title">
                            {row.external_id}
                          </span>
                          <span className="bulk-row-meta">
                            {row.task_id ?? "missing"}
                            {row.from_version === null
                              ? ""
                              : ` · v${row.from_version}`}
                          </span>
                        </span>
                        <span
                          className="bulk-row-status"
                          data-outcome={row.outcome}
                        >
                          {row.outcome === "rejected"
                            ? row.error.message
                            : report.dry_run
                              ? row.outcome === "updated"
                                ? "Would close"
                                : row.outcome
                              : row.outcome}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              );
            })()}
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
          {busy
            ? "Pending…"
            : report
              ? importReportSummary(report)
              : !requestCheck.ok && sourceText.trim().length > 0
                ? requestCheck.error
                : ""}
        </span>
        <Button
          type="button"
          disabled={busy}
          onClick={(event) => retryOrReload(event.nativeEvent)}
        >
          Retry
        </Button>
        <Button type="button" disabled={busy} onClick={onClose}>
          {applied ? "Done" : "Cancel"}
        </Button>
        <Button
          type="button"
          disabled={!canWrite || busy || unknown || applied || !requestCheck.ok}
          onClick={(event) => submit(true, event.nativeEvent)}
        >
          Preview
        </Button>
        <Button
          type="button"
          data-variant="solid"
          disabled={!canWrite || busy || unknown || applied || !requestCheck.ok}
          onClick={(event) => submit(false, event.nativeEvent)}
        >
          Import
        </Button>
      </footer>
    </>
  );
}

export function ImportTasksDialog({
  open,
  snapshot,
  session,
  profiler,
  canWrite,
  pending,
  onClose,
  returnFocus,
}: {
  open: boolean;
  snapshot: ProfileSnapshot;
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

  function handleClose() {
    if (busy) return;
    write.reset();
    onClose();
  }

  return (
    <section ref={write.surface}>
      <Dialog
        open={open}
        dismissible={!busy}
        onOpenChange={(next) => {
          if (!next) handleClose();
        }}
      >
        <DialogBackdrop className="bulk-backdrop" />
        <DialogContent
          className="bulk-dialog"
          data-testid="import-tasks-dialog"
          initialFocus={() => focusStart.current}
          finalFocus={returnFocus}
        >
          <div ref={focusStart} tabIndex={-1} className="bulk-dialog-body">
            {open && (
              <ImportTasksDialogBody
                snapshot={snapshot}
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
