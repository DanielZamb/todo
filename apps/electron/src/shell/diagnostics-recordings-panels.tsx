import { Button } from "@ui-sdk/react/button";
import {
  formatBytes,
  formatDurationDeltaMs,
  formatDurationMs,
} from "./diagnostics-format.ts";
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
  copyText,
}: {
  readonly showState: ShowChannelState;
  readonly copyText?: ((value: string) => Promise<void>) | undefined;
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
            copyText={copyText}
            items={[
              ["Run ID", showState.show.run.run_id],
              ["App", showState.show.run.app],
              {
                label: "Build",
                value: showState.show.run.build_id,
                truncate: true,
                copyable: true,
              },
              {
                label: "Contract",
                value: showState.show.run.contract_id,
                truncate: true,
                copyable: true,
              },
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
            <div className="diagnostics-recordings-table-wrap">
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
            </div>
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
  let maxP99Ms = 1;
  for (const key of orderedKeys) {
    const beforeP99 = beforeByKey.get(key)?.p99_ms ?? 0;
    const afterP99 = afterByKey.get(key)?.p99_ms ?? 0;
    if (Number.isFinite(beforeP99) && beforeP99 > maxP99Ms)
      maxP99Ms = beforeP99;
    if (Number.isFinite(afterP99) && afterP99 > maxP99Ms) maxP99Ms = afterP99;
  }

  function barWidth(ms: number | null | undefined) {
    if (ms === null || ms === undefined || !Number.isFinite(ms) || ms <= 0) {
      return "0%";
    }
    const pct = Math.min(100, Math.max(4, Math.round((ms / maxP99Ms) * 100)));
    return `${pct}%`;
  }

  return (
    <div
      className="diagnostics-compare-ready"
      data-testid="recordings-compare-ready"
    >
      <StatGrid
        items={[
          ["Comparable", "Yes", "primary"],
          ["Before run", before.run.run_id],
          ["After run", after.run.run_id],
          ["Before groups", `${before.summary.length}`],
          ["After groups", `${after.summary.length}`],
        ]}
      />
      <div className="diagnostics-recordings-table-wrap">
        <table className="diagnostics-recordings-table">
          <thead>
            <tr>
              <th>Interaction</th>
              <th>Before p50 / p99</th>
              <th>After p50 / p99</th>
              <th>p99 delta</th>
              <th>Before / After</th>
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
              const deltaTone =
                delta === null || delta === 0
                  ? "neutral"
                  : delta < 0
                    ? "improved"
                    : "regressed";
              return (
                <tr key={key}>
                  <td>
                    {labelRow.category.inventory_id} {labelRow.category.subtype}{" "}
                    ({labelRow.mode})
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
                  {delta === null ? (
                    <td>—</td>
                  ) : (
                    <td>
                      <span
                        className="diagnostics-compare-delta"
                        data-delta={deltaTone}
                      >
                        {formatDurationDeltaMs(delta)}
                      </span>
                    </td>
                  )}
                  <td>
                    <div
                      className="diagnostics-compare-bars"
                      title={`Latency comparison for ${labelRow.category.subtype}`}
                    >
                      <div className="diagnostics-compare-bar-row">
                        <span className="diagnostics-compare-bar-label">B</span>
                        <span className="diagnostics-compare-bar-track">
                          <span
                            className="diagnostics-compare-bar-fill"
                            data-series="before"
                            style={{ width: barWidth(beforeRow?.p99_ms) }}
                          />
                        </span>
                      </div>
                      <div className="diagnostics-compare-bar-row">
                        <span className="diagnostics-compare-bar-label">A</span>
                        <span className="diagnostics-compare-bar-track">
                          <span
                            className="diagnostics-compare-bar-fill"
                            data-series="after"
                            data-delta={deltaTone}
                            style={{ width: barWidth(afterRow?.p99_ms) }}
                          />
                        </span>
                      </div>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
