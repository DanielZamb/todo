import { Button } from "@ui-sdk/react/button";
import type { Ref } from "react";
import type { ShellProfiler } from "../shell/interaction.ts";
import type { HistoryContext } from "./history-record.tsx";
import { HistoryEntries } from "./history-view.tsx";
import type { HistoryRevertControl } from "./use-history-revert.ts";
import type { History } from "./use-task-history.ts";

// The History tab of the detail panel (candidate 16's `renderHistory` under the tab): the Task's record as a timeline,
// loaded when the tab is chosen. The arrow beside the tabs opens the same entries as the full view.
export function HistoryPanel({
  history,
  allowed,
  context,
  result,
  revert,
  onRetry,
  profiler,
}: {
  history: History | undefined;
  allowed: boolean;
  context: HistoryContext;
  result: Ref<HTMLDivElement>;
  revert?: HistoryRevertControl;
  onRetry?: (event: Event) => void;
  profiler?: ShellProfiler;
}) {
  return (
    <div className="history-panel" ref={result}>
      <h3 className="sr-only">Task History</h3>
      {!allowed ? (
        <p role="status" className="quiet">
          History is not available while offline.
        </p>
      ) : !history || history.kind === "loading" ? (
        <p role="status" className="quiet">
          Loading History…
        </p>
      ) : history.kind === "failed" ? (
        <div className="history-failed">
          <p role="alert">Could not load History.</p>
          {onRetry && (
            <Button
              type="button"
              className="shell-control history-retry"
              onClick={(event) => onRetry(event.nativeEvent)}
            >
              Retry History
            </Button>
          )}
        </div>
      ) : history.entries.length === 0 ? (
        <p role="status" className="quiet">
          No History entries.
        </p>
      ) : (
        <HistoryEntries
          entries={history.entries}
          context={context}
          revert={revert}
          profiler={profiler}
        />
      )}
    </div>
  );
}
