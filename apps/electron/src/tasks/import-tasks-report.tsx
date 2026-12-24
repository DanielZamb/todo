import type { ImportReport, ImportRow } from "@todo/contract";
import { Button } from "@ui-sdk/react/button";
import {
  extractImportRowSignals,
  importOutcomeSegments,
} from "./import-tasks-schema.ts";
import {
  importReportSummary,
  type ParsedImportDocument,
  type ParsedImportRow,
} from "./import-tasks-state.ts";

function outcomeLabel(row: ImportRow, dryRun: boolean): string {
  if (row.outcome === "rejected") {
    return row.error.code === "occ_conflict" ? "Conflict" : "Rejected";
  }
  if (dryRun) {
    if (row.outcome === "created") return "Would create";
    if (row.outcome === "updated") return "Would update";
    return "Unchanged";
  }
  if (row.outcome === "created") return "Created";
  if (row.outcome === "updated") return "Updated";
  return "Unchanged";
}

export function ImportTasksReportView({
  report,
  parsed,
  inspectedIndex,
  onInspect,
}: {
  readonly report: ImportReport;
  readonly parsed: ParsedImportDocument;
  readonly inspectedIndex: number | undefined;
  readonly onInspect: (index: number, event: Event) => void;
}) {
  const segments = importOutcomeSegments(report);
  const parsedByExternalId = new Map<string, ParsedImportRow>(
    parsed.ok ? parsed.rows.map((row) => [row.externalId, row]) : ([] as const),
  );
  const inspectedRow =
    parsed.ok && inspectedIndex !== undefined
      ? parsed.rows[inspectedIndex]
      : undefined;
  const inspectedServerRow = inspectedRow
    ? report.items.find((row) => row.external_id === inspectedRow.externalId)
    : undefined;

  return (
    <section className="import-report" role="status" aria-label="Import report">
      <div
        className="import-outcome-bar"
        role="img"
        aria-label="Import outcome breakdown"
      >
        {segments.map((segment) =>
          segment.count > 0 ? (
            <span
              key={segment.outcome}
              data-outcome={segment.outcome}
              style={{ flexGrow: segment.count }}
            />
          ) : null,
        )}
      </div>

      <div className="import-outcome-header">
        <p className="bulk-report-summary">{importReportSummary(report)}</p>
        <div className="import-outcome-legend">
          {segments
            .filter((segment) => segment.count > 0)
            .map((segment) => (
              <span
                key={segment.outcome}
                className="import-outcome-chip"
                data-outcome={segment.outcome}
              >
                {segment.label}
              </span>
            ))}
        </div>
      </div>

      {report.snapshot_id && (
        <p className="bulk-dialog-subtitle">
          Snapshot before this import: <code>{report.snapshot_id}</code>
        </p>
      )}

      {report.items.length === 0 ? (
        <p className="bulk-dialog-subtitle">No Tasks affected.</p>
      ) : (
        <ul className="import-outcome-list" aria-label="Import outcomes">
          {report.items.map((row) => {
            const parsedRow = parsedByExternalId.get(row.external_id);
            const signals = parsedRow
              ? extractImportRowSignals(parsedRow)
              : undefined;
            const title = parsedRow?.title ?? row.task_id ?? row.external_id;
            return (
              <li
                key={`${row.external_id}:${row.task_id ?? "new"}`}
                className="import-outcome-row"
                data-outcome={row.outcome}
                data-state={
                  row.outcome === "rejected"
                    ? "rejected"
                    : row.outcome === "unchanged"
                      ? "unchanged"
                      : undefined
                }
              >
                <div className="import-task-body">
                  <span className="import-task-title">{title}</span>
                  <div className="import-task-meta">
                    {signals && (
                      <span
                        className="import-priority"
                        data-priority={signals.priority}
                      >
                        {signals.priority}
                      </span>
                    )}
                    <code className="import-external">{row.external_id}</code>
                    {row.from_version !== null && (
                      <span>v{row.from_version}</span>
                    )}
                    {row.changed_fields.length > 0 && (
                      <span>changed: {row.changed_fields.join(", ")}</span>
                    )}
                    {row.outcome === "rejected" && (
                      <span className="import-invalid">
                        {row.error.message}
                      </span>
                    )}
                  </div>
                </div>
                <span
                  className="import-outcome-chip"
                  data-outcome={row.outcome}
                >
                  {outcomeLabel(row, report.dry_run)}
                </span>
                {parsedRow && (
                  <Button
                    type="button"
                    className="import-inspect-btn"
                    onClick={(event) =>
                      onInspect(parsedRow.index, event.nativeEvent)
                    }
                  >
                    {inspectedIndex === parsedRow.index ? "Hide" : "Inspect"}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {inspectedRow && inspectedServerRow && (
        <section className="bulk-inspect-detail" aria-label="Inspected item">
          <p>
            <strong>External id:</strong> {inspectedRow.externalId}
          </p>
          {inspectedServerRow.task_id && (
            <p>
              <strong>Matched Task:</strong> {inspectedServerRow.task_id}
              {inspectedServerRow.from_version !== null
                ? ` (v${inspectedServerRow.from_version})`
                : ""}
            </p>
          )}
          <p>
            <strong>Outcome:</strong> {inspectedServerRow.outcome}
            {inspectedServerRow.changed_fields.length > 0
              ? ` · changed: ${inspectedServerRow.changed_fields.join(", ")}`
              : ""}
          </p>
          {inspectedServerRow.outcome === "rejected" && (
            <p className="bulk-error">{inspectedServerRow.error.message}</p>
          )}
        </section>
      )}
    </section>
  );
}
