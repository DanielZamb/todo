import type { DiagnosticsSnapshot } from "@todo/profiler";
import {
  formatBytes,
  formatDurationMs,
  histogramBucketLabel,
} from "./diagnostics-format.ts";
import {
  DiagnosticsCard,
  type PaneProps,
  SectionHeading,
  SelectableRow,
  StatGrid,
} from "./diagnostics-pane-primitives.tsx";

function SpanSummaryRows({
  items,
  prefix,
  outcomeOrder,
  selectedRow,
  onSelectRow,
}: {
  items: NonNullable<DiagnosticsSnapshot["profiler"]>["stages"];
  prefix: string;
  outcomeOrder: readonly string[];
  selectedRow: string | null;
  onSelectRow: (rowId: string, event: Event) => void;
}) {
  if (items.length === 0)
    return <p className="diagnostics-empty">No finished spans in window.</p>;
  return (
    <ul className="diagnostics-rows">
      {items.map((item) => {
        const outcomePairs = outcomeOrder
          .map((label, idx) => [label, item.outcomes[idx] ?? 0] as const)
          .filter(([, count]) => count > 0)
          .map(([label, count]) => `${label}: ${count}`);
        const nonCompleted = item.outcomes.slice(1).some((count) => count > 0);
        return (
          <SelectableRow
            key={item.key}
            id={`${prefix}:${item.key}`}
            selectedRow={selectedRow}
            onSelectRow={onSelectRow}
            primary={item.key}
            secondary={`${item.finished} finished · p50 ${formatDurationMs(item.p50_ms)}`}
            badge={`p99 ${formatDurationMs(item.p99_ms)}`}
            tone={
              nonCompleted || (item.p99_ms ?? 0) >= 20 ? "danger" : "primary"
            }
            details={[
              ["Key", item.key],
              ["Finished", `${item.finished}`],
              ["p50", formatDurationMs(item.p50_ms)],
              ["p90", formatDurationMs(item.p90_ms)],
              ["p99", formatDurationMs(item.p99_ms)],
              [
                "Outcomes",
                outcomePairs.length > 0 ? outcomePairs.join(", ") : "None",
              ],
            ]}
          />
        );
      })}
    </ul>
  );
}

export function ProfilerPane({
  snapshot,
  selectedRow,
  onSelectRow,
  detailEnabled,
}: PaneProps & { readonly detailEnabled: boolean }) {
  const { profiler } = snapshot;
  if (!profiler) {
    return (
      <div className="diagnostics-pane">
        <DiagnosticsCard>
          <SectionHeading title="Server Profiler" />
          <p className="diagnostics-empty">
            Server profiler recorder is not enabled on this server.
          </p>
        </DiagnosticsCard>
      </div>
    );
  }
  return (
    <div className="diagnostics-pane">
      <DiagnosticsCard>
        <SectionHeading title="Profiler summary" />
        <StatGrid
          items={[
            [
              "Recorder",
              profiler.enabled ? "Enabled" : "Disabled",
              profiler.enabled ? "primary" : undefined,
            ],
            ["Run ID", profiler.run_id],
            ["Finished spans", `${profiler.finished}`],
            ["Window", `${profiler.window_seconds}s`],
            ["Budget", formatBytes(profiler.budget_bytes)],
            ["Quantiles", `${profiler.quantiles} (${profiler.unit})`],
          ]}
        />
      </DiagnosticsCard>

      <DiagnosticsCard>
        <SectionHeading title="Recorder loss & admission" />
        <StatGrid
          items={[
            [
              "Dropped batches",
              `${profiler.loss.dropped_batches}`,
              profiler.loss.dropped_batches > 0 ? "danger" : undefined,
            ],
            [
              "Dropped events",
              `${profiler.loss.dropped_events}`,
              profiler.loss.dropped_events > 0 ? "danger" : undefined,
            ],
            ["Expired events", `${profiler.loss.expired_events}`],
            ["Capacity events", `${profiler.loss.capacity_events}`],
            [
              "Storage failures",
              `${profiler.loss.storage_failures}`,
              profiler.loss.storage_failures > 0 ? "danger" : undefined,
            ],
            ["Duplicate batches", `${profiler.loss.duplicate_batches}`],
            ["Admission bytes", formatBytes(profiler.loss.admission_bytes)],
          ]}
        />
      </DiagnosticsCard>

      <DiagnosticsCard>
        <SectionHeading title="Histogram" />
        <StatGrid
          items={profiler.histogram.counts.map((count, index) => [
            histogramBucketLabel(profiler.histogram.upper_ms, index),
            `${count}`,
          ])}
        />
      </DiagnosticsCard>

      <DiagnosticsCard>
        <SectionHeading
          title="Stages"
          count={profiler.stages.length}
          omitted={profiler.omitted}
          listKey="stages"
        />
        <SpanSummaryRows
          items={profiler.stages}
          prefix="stage"
          outcomeOrder={profiler.outcome_order}
          selectedRow={selectedRow}
          onSelectRow={onSelectRow}
        />
      </DiagnosticsCard>

      <DiagnosticsCard>
        <SectionHeading
          title="Categories"
          count={profiler.categories.length}
          omitted={profiler.omitted}
          listKey="categories"
        />
        <SpanSummaryRows
          items={profiler.categories}
          prefix="category"
          outcomeOrder={profiler.outcome_order}
          selectedRow={selectedRow}
          onSelectRow={onSelectRow}
        />
      </DiagnosticsCard>

      <DiagnosticsCard>
        <SectionHeading
          title="Slow spans"
          count={profiler.slow.length}
          omitted={profiler.omitted}
          listKey="slow"
        />
        {profiler.slow.length === 0 ? (
          <p className="diagnostics-empty">No slow spans recorded.</p>
        ) : (
          <ul className="diagnostics-rows">
            {profiler.slow.map((span, index) => (
              <SelectableRow
                key={`slow:${span.stage}:${span.request_id ?? index}`}
                id={`slow:${index}:${span.stage}`}
                selectedRow={selectedRow}
                onSelectRow={onSelectRow}
                primary={span.stage}
                secondary={span.request_id ?? "No request ID"}
                badge={`${formatDurationMs(span.duration_ms)} (${span.outcome})`}
                tone="danger"
                details={[
                  ["Stage", span.stage],
                  ["Duration", formatDurationMs(span.duration_ms)],
                  ["Outcome", span.outcome],
                  ["Request ID", span.request_id ?? "—"],
                ]}
              />
            ))}
          </ul>
        )}
      </DiagnosticsCard>

      <DiagnosticsCard>
        <SectionHeading
          title="Detailed span sample"
          count={profiler.detail?.recent.length}
          omitted={profiler.omitted}
          listKey="detail.recent"
        />
        {profiler.detail ? (
          profiler.detail.recent.length === 0 ? (
            <p className="diagnostics-empty">
              Detail sample enabled ({profiler.detail.total_recent} total); no
              recent spans captured yet.
            </p>
          ) : (
            <ul className="diagnostics-rows">
              {profiler.detail.recent.map((span, index) => (
                <SelectableRow
                  key={`recent:${span.stage}:${span.action_id ?? span.request_id ?? index}`}
                  id={`recent:${index}:${span.stage}`}
                  selectedRow={selectedRow}
                  onSelectRow={onSelectRow}
                  primary={`${span.stage}${span.operation ? ` · ${span.operation}` : ""}`}
                  secondary={span.trace_id ?? span.request_id ?? "Untraced"}
                  badge={`${formatDurationMs(span.duration_ms)} (${span.outcome})`}
                  tone={span.outcome === "completed" ? "primary" : "danger"}
                  details={[
                    ["Stage", span.stage],
                    ["Duration", formatDurationMs(span.duration_ms)],
                    ["Outcome", span.outcome],
                    ["Operation", span.operation ?? "—"],
                    ["Trace ID", span.trace_id ?? "—"],
                    ["Request ID", span.request_id ?? "—"],
                    ["Action ID", span.action_id ?? "—"],
                  ]}
                />
              ))}
            </ul>
          )
        ) : (
          <p className="diagnostics-empty">
            {detailEnabled
              ? "Waiting for detailed spans (?detail=true)…"
              : "Enable Detailed spans to request the 64 KiB recent span sample (?detail=true)."}
          </p>
        )}
      </DiagnosticsCard>

      <DiagnosticsCard>
        <SectionHeading
          title="Unobserved phases (gaps)"
          count={profiler.unobserved.length}
        />
        {profiler.unobserved.length === 0 ? (
          <p className="diagnostics-empty">No unobserved phases reported.</p>
        ) : (
          <ul className="diagnostics-gap-list">
            {profiler.unobserved.map((gap) => (
              <li key={gap}>
                <code>{gap}</code>
              </li>
            ))}
          </ul>
        )}
      </DiagnosticsCard>
    </div>
  );
}
