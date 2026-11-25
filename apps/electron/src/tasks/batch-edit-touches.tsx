import type { BatchEditReport, BatchEditRow } from "@todo/contract";
import { Meter, MeterIndicator, MeterTrack } from "@ui-sdk/react/meter";
import {
  type BatchTaskDiff,
  type BatchTouchSummary,
  batchRowOutcomeLabel,
} from "./batch-edit-state.ts";
import type { Task } from "./commands.ts";

export function BatchTouchesPreview({
  touches,
  taskDiffs,
  reportRows,
  dryRun,
}: {
  readonly touches: BatchTouchSummary;
  readonly taskDiffs: readonly BatchTaskDiff[];
  readonly reportRows: ReadonlyMap<Task["id"], BatchEditRow>;
  readonly dryRun: boolean;
  readonly report?: BatchEditReport | undefined;
}) {
  return (
    <section className="batch-touches-box" aria-label="What it touches">
      {touches.valid ? (
        <>
          <p>
            What it touches: {touches.willChange.length} will change,{" "}
            {touches.alreadySet.length} already match ({touches.selectedCount}{" "}
            selected).
          </p>
          <Meter
            className="batch-touches-meter"
            value={touches.willChange.length}
            max={Math.max(1, touches.selectedCount)}
            aria-label="Tasks affected"
          >
            <MeterTrack>
              <MeterIndicator />
            </MeterTrack>
          </Meter>
        </>
      ) : (
        <p>{touches.error}</p>
      )}

      {taskDiffs.length > 0 && (
        <ul className="batch-diff-list">
          {taskDiffs.map(({ task, diffs }) => {
            const rowReport = reportRows.get(task.id);
            return (
              <li key={task.id} className="batch-diff-row">
                <div className="batch-diff-row-top">
                  <strong>{task.title}</strong>
                  {rowReport && (
                    <span
                      className="batch-row-chip"
                      data-outcome={rowReport.outcome}
                    >
                      {batchRowOutcomeLabel(rowReport, dryRun)}
                    </span>
                  )}
                </div>
                <div className="batch-diff-values">
                  {diffs.map((entry) => (
                    <span key={entry.field}>
                      {entry.label}: {entry.before} → {entry.after}
                    </span>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
