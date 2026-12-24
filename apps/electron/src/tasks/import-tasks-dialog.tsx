import type {
  BulkReport,
  IntentOutcome,
  ProfileSnapshot,
} from "@todo/client-core";
import { closesWhenMissing, type ImportReport } from "@todo/contract";
import { Button } from "@ui-sdk/react/button";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import {
  FileInput,
  FileInputDropzone,
  FileInputTrigger,
  type FileRejection,
} from "@ui-sdk/react/file-input";
import { Textarea } from "@ui-sdk/react/textarea";
import { useRef, useState } from "react";
import type { DesktopSession } from "../App.tsx";
import { Icon } from "../shell/icons.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import { importTasks } from "./bulk-commands.ts";
import { importInteraction } from "./bulk-interactions.ts";
import { ImportTasksInsight } from "./import-tasks-insight.tsx";
import {
  type ImportOptions,
  ImportTasksOptions,
  importCloseScope,
} from "./import-tasks-options.tsx";
import { ImportTasksReportView } from "./import-tasks-report.tsx";
import {
  buildImportRequest,
  captureImportDrawn,
  hasImportSnapshotDrifted,
  type ImportDrawnState,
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
      energy: 4,
      estimate_min: 45,
      project_name: "Launch",
      tag_names: ["import"],
      due_at: { kind: "date", date: "2026-11-28" },
      status: "open",
    },
  ],
  null,
  2,
);

function isImportReport(report: BulkReport): report is ImportReport {
  return "created" in report.totals;
}

export type ImportTasksInitialState = {
  readonly sourceText?: string;
  readonly fileName?: string;
  readonly closeMissing?: boolean;
  readonly options?: Partial<ImportOptions>;
  readonly pasteOpen?: boolean;
  readonly report?: ImportReport;
  readonly applied?: boolean;
  readonly drawnThrough?: ProfileSnapshot["through"];
};

export function ImportTasksDialogBody({
  snapshot,
  profiler,
  canWrite,
  pending,
  write,
  onClose,
  initial,
}: {
  snapshot: ProfileSnapshot;
  profiler?: ShellProfiler;
  canWrite: boolean;
  pending: boolean;
  write: TaskWrite;
  onClose: () => void;
  initial?: ImportTasksInitialState;
}) {
  const [drawn, setDrawn] = useState<ImportDrawnState>(() => {
    const base = captureImportDrawn(snapshot);
    return initial?.drawnThrough
      ? { ...base, through: initial.drawnThrough }
      : base;
  });
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [sourceText, setSourceText] = useState(() => initial?.sourceText ?? "");
  const [fileName, setFileName] = useState<string | undefined>(
    () => initial?.fileName,
  );
  const [fileError, setFileError] = useState<string>();
  const [pasteOpen, setPasteOpen] = useState(() => initial?.pasteOpen === true);
  const [options, setOptions] = useState<ImportOptions>(() => ({
    closeMissing: initial?.closeMissing === true,
    closeProjectId: "",
    closePrefix: "",
    addDependencies: false,
    ...initial?.options,
  }));
  const [report, setReport] = useState<ImportReport | undefined>(
    () => initial?.report,
  );
  const [applied, setApplied] = useState(() => initial?.applied === true);
  const [appliedThrough, setAppliedThrough] = useState<
    ProfileSnapshot["through"] | undefined
  >(() =>
    initial?.applied && initial.report && !initial.report.dry_run
      ? (initial.report.operation_position ?? snapshot.through)
      : undefined,
  );
  const [applying, setApplying] = useState(false);
  const [inspectedIndex, setInspectedIndex] = useState<number>();

  const busy = pending || write.state.kind === "pending";
  const unknown =
    write.state.kind === "unknown" || write.state.kind === "stale_scope";
  const drifted =
    !applying && hasImportSnapshotDrifted(drawn, snapshot, appliedThrough);
  const closeScope = options.closeMissing
    ? importCloseScope(options)
    : undefined;
  const parsed = parseImportDocument(sourceText, drawn, fileName, closeScope);
  const request = {
    closeMissing: options.closeMissing,
    closeScope,
    addDependencies: options.addDependencies,
  };
  const requestCheck = parsed.ok
    ? buildImportRequest(parsed, { dryRun: true, ...request })
    : parsed;
  const isWide = !report && parsed.ok && parsed.rows.length > 0;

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

  function handleFilesChange(
    files: File[],
    details: { readonly event?: Event | undefined },
  ) {
    const file = files[0];
    setSelectedFiles(files);
    if (!file || busy || applied) return;
    recordAction(importInteraction.choose, details.event);
    setFileName(file.name);
    setFileError(undefined);
    setInspectedIndex(undefined);
    clearStaleWriteFeedback();
    void file.text().then((text) => setSourceText(text));
  }

  function handleFilesReject(rejected: FileRejection[]) {
    const first = rejected[0];
    if (!first) return;
    setFileError(
      `Rejected ${first.file.name}: choose a .json file (${first.reasons.join(", ")}).`,
    );
  }

  function loadSample(event: Event | undefined) {
    if (busy || applied) return;
    recordAction(importInteraction.choose, event);
    setSelectedFiles([]);
    setFileName("sample-import.json");
    setFileError(undefined);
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
    setAppliedThrough(undefined);
    setApplying(false);
    write.reset();
  }

  function inspectRow(index: number, event: Event) {
    recordAction(importInteraction.inspect, event);
    setInspectedIndex((prev) => (prev === index ? undefined : index));
  }

  function submit(dryRun: boolean, event: Event | undefined) {
    if (!canWrite || busy || unknown || applied || !parsed.ok) return;
    const built = buildImportRequest(parsed, { dryRun, ...request });
    if (!built.ok) return;
    const category = dryRun
      ? importInteraction.preview
      : importInteraction.apply;
    if (!dryRun) setApplying(true);
    const submitted = write.submit(
      importTasks(built.request),
      undefined,
      category,
      event,
      undefined,
      (outcome: IntentOutcome) => {
        if (!dryRun) setApplying(false);
        if (
          (outcome.kind === "settled" || outcome.kind === "unchanged") &&
          outcome.bulkReport &&
          isImportReport(outcome.bulkReport)
        ) {
          setReport(outcome.bulkReport);
          if (!dryRun) {
            const position =
              outcome.kind === "settled"
                ? outcome.operation_position
                : (outcome.bulkReport.operation_position ?? snapshot.through);
            setAppliedThrough(position);
            setApplied(true);
          }
        }
      },
    );
    if (!dryRun && !submitted) setApplying(false);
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
    <div
      className="import-dialog-root"
      data-wide={isWide || Boolean(report) || undefined}
    >
      <header className="bulk-dialog-header">
        <div>
          <DialogTitle>
            {report
              ? report.dry_run
                ? "Preview import"
                : "Import results"
              : "Import Tasks"}
          </DialogTitle>
          <DialogDescription className="bulk-dialog-subtitle">
            {snapshot.catalog.profile.name} ·{" "}
            {parsed.ok
              ? `${parsed.rows.length} items${fileName ? ` · ${fileName}` : ""}`
              : "Choose a JSON file or paste Import items"}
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

        {!report && (
          <section className="bulk-section" aria-label="Import source">
            <FileInput
              className="import-file-input"
              accept={[".json", "application/json"]}
              value={selectedFiles}
              disabled={busy || applied}
              onValueChange={handleFilesChange}
              onReject={handleFilesReject}
            >
              <FileInputDropzone className="import-dropzone">
                <div className="import-dropzone-copy">
                  <strong>Drop a JSON file here</strong>
                  <span className="bulk-dialog-subtitle">
                    Matches existing Tasks by external id and validates fields
                    before upload.
                  </span>
                </div>
                <div className="import-dropzone-actions">
                  <FileInputTrigger className="import-file-trigger">
                    {fileName ? "Change JSON file" : "Choose JSON file"}
                  </FileInputTrigger>
                  <Button
                    type="button"
                    disabled={busy || applied}
                    onClick={(event) => loadSample(event.nativeEvent)}
                  >
                    Load sample
                  </Button>
                </div>
              </FileInputDropzone>
            </FileInput>

            {fileError && (
              <p className="bulk-error" role="alert">
                {fileError}
              </p>
            )}

            <Collapsible
              open={pasteOpen}
              onOpenChange={setPasteOpen}
              className="import-paste-disclosure"
            >
              <CollapsibleTrigger className="import-paste-trigger">
                <span>Paste or edit JSON</span>
                <Icon name={pasteOpen ? "chevronDown" : "chevronRight"} />
              </CollapsibleTrigger>
              <CollapsiblePanel keepMounted className="import-paste-panel">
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
              </CollapsiblePanel>
            </Collapsible>

            <ImportTasksOptions
              options={options}
              projects={snapshot.catalog.projects}
              closing={
                closeScope
                  ? drawn.openWithExternalId.filter((task) =>
                      closesWhenMissing(task, closeScope),
                    ).length
                  : drawn.openWithExternalId.length
              }
              disabled={busy || applied}
              onChange={(next, event) => {
                if (busy || applied) return;
                recordAction(importInteraction.edit, event);
                setOptions(next);
                clearStaleWriteFeedback();
              }}
            />
          </section>
        )}

        {!parsed.ok && sourceText.trim().length > 0 && (
          <p className="bulk-error" role="alert">
            {parsed.error}
          </p>
        )}

        {parsed.ok && !report && (
          <ImportTasksInsight
            parsed={parsed}
            fileName={fileName}
            inspectedIndex={inspectedIndex}
            onInspect={inspectRow}
          />
        )}

        {report && (
          <ImportTasksReportView
            report={report}
            parsed={parsed}
            inspectedIndex={inspectedIndex}
            onInspect={inspectRow}
          />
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
            : applied
              ? "Import complete."
              : report
                ? "Preview ready. Import to apply changes."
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
        {applied ? (
          <Button
            type="button"
            data-variant="solid"
            data-testid="import-tasks-done"
            disabled={busy}
            onClick={onClose}
          >
            Done
          </Button>
        ) : (
          <>
            <Button type="button" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={!canWrite || busy || unknown || !requestCheck.ok}
              onClick={(event) => submit(true, event.nativeEvent)}
            >
              Preview
            </Button>
            <Button
              type="button"
              data-variant="solid"
              disabled={!canWrite || busy || unknown || !requestCheck.ok}
              onClick={(event) => submit(false, event.nativeEvent)}
            >
              Import
            </Button>
          </>
        )}
      </footer>
    </div>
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
          className="bulk-dialog import-dialog"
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
