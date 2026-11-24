import { Button } from "@ui-sdk/react/button";
import { formatBytes, formatDurationMs } from "./diagnostics-format.ts";
import {
  DiagnosticsCard,
  SectionHeading,
  StatGrid,
} from "./diagnostics-pane-primitives.tsx";
import type {
  CompareChannelState,
  ExportChannelState,
  ShowChannelState,
} from "./diagnostics-recordings-state.ts";

function triggerJsonDownload(runId: string, jsonText: string) {
  if (typeof URL === "undefined" || typeof document === "undefined") return;
  const blob = new Blob([jsonText], { type: "application/json" });
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = `profiler-run-${runId}.json`;
  link.click();
  URL.revokeObjectURL(href);
}

export function RunSummaryPanel({
  showState,
}: {
  readonly showState: ShowChannelState;
}) {
  if (showState.status === "idle") return null;
  return (
    <DiagnosticsCard>
      <SectionHeading title="Run summary" />
      {showState.status === "loading" && (
        <p className="diagnostics-status" role="status">
          Loading run {showState.runId}…
        </p>
      )}
      {showState.status === "error" && (
        <div
          className="diagnostics-notice"
          data-tone="danger"
          role="alert"
          data-testid="recordings-show-error"
        >
          <span>{showState.message}</span>
          {showState.recovery && (
            <p className="diagnostics-recordings-recovery">
              {showState.recovery}
            </p>
          )}
        </div>
      )}
      {showState.status === "ready" && (
        <>
          <StatGrid
            items={[
              ["Run ID", showState.show.run.run_id],
              ["App", showState.show.run.app],
              ["Build", showState.show.run.build_id],
              ["Contract", showState.show.run.contract_id],
              [
                "Admission",
                showState.show.run.admission.incomplete
                  ? "Incomplete"
                  : "Complete",
                showState.show.run.admission.incomplete ? "danger" : "primary",
              ],
              ["Omitted groups", `${showState.show.omitted_groups}`],
              [
                "Clock discontinuities",
                `${showState.show.clock_discontinuities}`,
                showState.show.clock_discontinuities > 0 ? "danger" : undefined,
              ],
              [
                "Sequence gaps",
                `${showState.show.sequence_gaps}`,
                showState.show.sequence_gaps > 0 ? "danger" : undefined,
              ],
              [
                "Recovery uncertain",
                showState.show.recovery_uncertain ? "Yes" : "No",
                showState.show.recovery_uncertain ? "danger" : undefined,
              ],
              [
                "Unattributed lost starts",
                `${showState.show.unattributed_lost_starts}`,
                showState.show.unattributed_lost_starts > 0
                  ? "danger"
                  : undefined,
              ],
            ]}
          />
          {showState.show.summary.length === 0 ? (
            <p className="diagnostics-empty">
              No interaction summary rows recorded for this run.
            </p>
          ) : (
            <table className="diagnostics-recordings-table">
              <thead>
                <tr>
                  <th>Interaction</th>
                  <th>Starts</th>
                  <th>Completed</th>
                  <th>p50</th>
                  <th>p90</th>
                  <th>p99</th>
                  <th>Evidence</th>
                </tr>
              </thead>
              <tbody>
                {showState.show.summary.map((row) => (
                  <tr
                    key={`${row.process_role}:${row.category.inventory_id}:${row.category.subtype}:${row.mode}:${row.input_kind}:${row.workload}`}
                  >
                    <td>
                      {row.category.inventory_id} {row.category.subtype} (
                      {row.mode})
                    </td>
                    <td>{row.starts}</td>
                    <td>{row.completed_samples}</td>
                    <td>{formatDurationMs(row.p50_ms)}</td>
                    <td>{formatDurationMs(row.p90_ms)}</td>
                    <td>{formatDurationMs(row.p99_ms)}</td>
                    <td>{row.evidence}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </DiagnosticsCard>
  );
}

export function ExportPanel({
  exportState,
  blocked,
  canCopy,
  onNextPage,
  onCopy,
}: {
  readonly exportState: ExportChannelState;
  readonly blocked: boolean;
  readonly canCopy: boolean;
  readonly onNextPage: (
    runId: ExportChannelState & { status: "ready" } extends infer R
      ? R extends { readonly runId: infer ID }
        ? ID
        : never
      : never,
    cursor: number,
    event: Event,
  ) => void;
  readonly onCopy: () => void;
}) {
  if (exportState.status === "idle") return null;
  return (
    <DiagnosticsCard>
      <SectionHeading title="Run export" />
      {exportState.status === "loading" && (
        <p className="diagnostics-status" role="status">
          Exporting run {exportState.runId}…
        </p>
      )}
      {exportState.status === "error" && (
        <div
          className="diagnostics-notice"
          data-tone="danger"
          role="alert"
          data-testid="recordings-export-error"
        >
          <span>{exportState.message}</span>
        </div>
      )}
      {exportState.status === "ready" && (
        <>
          <StatGrid
            items={[
              ["Run ID", exportState.runId],
              ["Batches in page", `${exportState.data.batches.length}`],
              [
                "Next cursor",
                exportState.data.next_cursor === null
                  ? "End"
                  : `${exportState.data.next_cursor}`,
              ],
              ["Recorded total", formatBytes(exportState.data.status.bytes)],
            ]}
          />
          <div className="diagnostics-recordings-actions">
            {exportState.data.next_cursor !== null && (
              <Button
                type="button"
                className="diagnostics-action"
                data-testid="recordings-export-next"
                disabled={blocked}
                onClick={(event) =>
                  onNextPage(
                    exportState.runId,
                    exportState.data.next_cursor as number,
                    event.nativeEvent,
                  )
                }
              >
                Next export page
              </Button>
            )}
            {canCopy && (
              <Button
                type="button"
                className="diagnostics-action"
                data-testid="recordings-export-copy"
                onClick={onCopy}
              >
                {exportState.copied ? "Copied JSON" : "Copy JSON"}
              </Button>
            )}
            <Button
              type="button"
              className="diagnostics-action"
              data-testid="recordings-export-download"
              onClick={() =>
                triggerJsonDownload(exportState.runId, exportState.jsonText)
              }
            >
              Download JSON
            </Button>
          </div>
          <pre
            className="diagnostics-recordings-json"
            data-testid="recordings-export-json"
          >
            {exportState.jsonText}
          </pre>
        </>
      )}
    </DiagnosticsCard>
  );
}

function compareRowKey(
  row: CompareChannelState & { status: "ready" } extends {
    readonly compare: infer C;
  }
    ? C extends { readonly before: { readonly summary: readonly (infer R)[] } }
      ? R
      : never
    : never,
) {
  return `${row.process_role}:${row.category.inventory_id}:${row.category.subtype}:${row.mode}:${row.input_kind}:${row.workload}`;
}

export function ComparePanel({
  compareState,
}: {
  readonly compareState: CompareChannelState;
}) {
  if (compareState.status === "idle") return null;
  if (compareState.status === "loading") {
    return (
      <p className="diagnostics-status" role="status">
        Comparing {compareState.before} vs {compareState.after}…
      </p>
    );
  }
  if (compareState.status === "error") {
    return (
      <div
        className="diagnostics-notice"
        data-tone="danger"
        role="alert"
        data-testid="recordings-compare-error"
      >
        <span>{compareState.message}</span>
        {compareState.recovery && (
          <p className="diagnostics-recordings-recovery">
            {compareState.recovery}
          </p>
        )}
      </div>
    );
  }
  const { before, after } = compareState.compare;
  const beforeByKey = new Map(
    before.summary.map((row) => [compareRowKey(row), row]),
  );
  const afterByKey = new Map(
    after.summary.map((row) => [compareRowKey(row), row]),
  );
  const orderedKeys: string[] = [];
  for (const row of before.summary) {
    orderedKeys.push(compareRowKey(row));
  }
  for (const row of after.summary) {
    const key = compareRowKey(row);
    if (!beforeByKey.has(key)) orderedKeys.push(key);
  }
  return (
    <div data-testid="recordings-compare-ready">
      <StatGrid
        items={[
          ["Comparable", "Yes", "primary"],
          ["Before run", before.run.run_id],
          ["After run", after.run.run_id],
          ["Before groups", `${before.summary.length}`],
          ["After groups", `${after.summary.length}`],
        ]}
      />
      <table className="diagnostics-recordings-table">
        <thead>
          <tr>
            <th>Interaction</th>
            <th>Before p50 / p99</th>
            <th>After p50 / p99</th>
            <th>p99 delta</th>
          </tr>
        </thead>
        <tbody>
          {orderedKeys.map((key) => {
            const beforeRow = beforeByKey.get(key);
            const afterRow = afterByKey.get(key);
            const labelRow = beforeRow ?? afterRow;
            if (!labelRow) return null;
            const delta =
              beforeRow?.p99_ms != null && afterRow?.p99_ms != null
                ? afterRow.p99_ms - beforeRow.p99_ms
                : null;
            return (
              <tr key={key}>
                <td>
                  {labelRow.category.inventory_id} {labelRow.category.subtype} (
                  {labelRow.mode})
                </td>
                <td>
                  {beforeRow
                    ? `${formatDurationMs(beforeRow.p50_ms)} / ${formatDurationMs(beforeRow.p99_ms)}`
                    : "—"}
                </td>
                <td>
                  {afterRow
                    ? `${formatDurationMs(afterRow.p50_ms)} / ${formatDurationMs(afterRow.p99_ms)}`
                    : "—"}
                </td>
                <td>
                  {delta === null
                    ? "—"
                    : `${delta > 0 ? "+" : ""}${formatDurationMs(delta)}`}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
