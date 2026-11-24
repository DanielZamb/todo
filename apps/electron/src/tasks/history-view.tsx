import { Button } from "@ui-sdk/react/button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu";
import { type Ref, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import { Icon } from "../shell/icons.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import { TaskIdentity, useCopyTaskId } from "../shell/task-id.tsx";
import type { Task } from "./commands.ts";
import { revertedSequences } from "./history-content.ts";
import { type HistoryContext, HistoryRecord } from "./history-record.tsx";
import type { HistoryRevertControl } from "./use-history-revert.ts";
import type { History } from "./use-task-history.ts";
import "./history-view.css";

// With no Task open, a write whose outcome is unknown sends the person to the Task's History (recovery): this is that
// entry. Open on a Task, History is a tab of the detail panel (Wide) or a row of More about this Task (Compact).
export function HistoryEntry({
  disabled,
  open,
}: {
  disabled: boolean;
  open: (event: Event, trigger: HTMLElement) => void;
}) {
  return (
    <Button
      className="shell-control task-history-trigger"
      disabled={disabled}
      onClick={(event) => open(event.nativeEvent, event.currentTarget)}
    >
      Open History
      <Icon name="open" />
    </Button>
  );
}

// The entries of a loaded History, newest first, one card each. The full view and the detail panel's History tab draw
// the same list; it keeps its own minute clock for the relative times.
export function HistoryEntries({
  entries,
  context,
  revert,
  profiler,
}: {
  entries: Extract<History, { kind: "loaded" }>["entries"];
  context: HistoryContext;
  revert?: HistoryRevertControl;
  profiler?: ShellProfiler;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const reverted = revertedSequences(entries);
  return (
    <ol className="history-records" aria-label="History entries">
      {entries.toReversed().map((entry) => (
        <HistoryRecord
          key={entry.seq}
          entry={entry}
          now={now}
          context={context}
          reverted={reverted}
          revert={revert}
          profiler={profiler}
        />
      ))}
    </ol>
  );
}

// Where the full view is drawn while it is open: Wide keeps the Shell and puts the view in its main pane beside the details
// (candidate 16's history/full); Compact has no room for both, so the view takes the window and the Shell stays under it.
export const historyPlacement = (compact: boolean, open: boolean) => ({
  inShell: open && !compact,
  overWindow: open && compact,
});

// Compact's menu in the header: the Task's id with Copy lives here (the id is always one press away, and never drawn
// all the time in a drill-in), through the app's in-memory copy.
export function HistoryMenu({
  id,
  copyText,
  profiler,
  defaultOpen,
}: {
  id: string;
  copyText: DesktopBridge["copyText"];
  profiler?: ShellProfiler;
  defaultOpen?: boolean;
}) {
  const { copy, message, status } = useCopyTaskId({ id, copyText, profiler });
  return (
    <Menu defaultOpen={defaultOpen}>
      <MenuTrigger className="shell-control" aria-label="Task actions">
        <Icon name="more" />
      </MenuTrigger>
      <MenuContent className="shell-menu" align="end">
        <MenuItem
          value="copy-id"
          closeOnSelect={false}
          onSelect={(event) => {
            void copy(event);
          }}
        >
          Copy Task id <code>{id}</code>
          <span className="history-menu-status" ref={status} role="status">
            {message}
          </span>
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}

export function HistoryView({
  history,
  task,
  context,
  compact,
  intoEditor,
  back,
  onRetry,
  result,
  recovery,
  copyText,
  profiler,
  revert,
}: {
  history: History;
  task?: Task;
  context: HistoryContext;
  compact: boolean;
  intoEditor: boolean;
  back: (event: Event) => void;
  onRetry?: (event: Event) => void;
  result: Ref<HTMLElement>;
  recovery?: string;
  copyText: DesktopBridge["copyText"];
  profiler?: ShellProfiler;
  revert?: HistoryRevertControl;
}) {
  const backButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => backButton.current?.focus(), []);
  const entries = history.kind === "loaded" ? history.entries : undefined;
  const rejected = entries?.filter(
    ({ outcome }) => outcome === "rejected",
  ).length;

  return (
    <main
      className="history-view"
      data-layout={compact ? "compact" : "full"}
      aria-label="Task History"
      ref={result}
    >
      {compact && (
        <header className="history-view-bar">
          <Button
            ref={backButton}
            className="shell-control history-view-back"
            aria-label={intoEditor ? "Back to Task" : "Back to Tasks"}
            onClick={(event) => back(event.nativeEvent)}
          >
            <Icon name="back" />
            <span className="history-view-back-title">
              {task?.title ?? "Back"}
            </span>
          </Button>
          <p className="history-view-name">History</p>
          <HistoryMenu
            id={history.task}
            copyText={copyText}
            profiler={profiler}
          />
        </header>
      )}
      {compact && <h1 className="sr-only">{task?.title ?? "History"}</h1>}
      {compact && recovery && <p role="status">{recovery}</p>}
      {!compact && (
        <header className="history-view-head">
          <Button
            ref={backButton}
            className="shell-control history-view-back"
            onClick={(event) => back(event.nativeEvent)}
          >
            <Icon name="back" />
            {compact && intoEditor ? "Back to Task" : "Back to Tasks"}
          </Button>
          {task && <p className="history-view-eyebrow">History</p>}
          <h1>{task?.title ?? "History"}</h1>
          <TaskIdentity
            id={history.task}
            copyText={copyText}
            profiler={profiler}
          />
          {recovery && <p role="status">{recovery}</p>}
          {entries && rejected !== undefined && !compact && (
            <dl className="history-stats">
              <div>
                <dt>Changes</dt>
                <dd>{entries.length - rejected}</dd>
              </div>
              <div>
                <dt>Rejected</dt>
                <dd>{rejected}</dd>
              </div>
              {task && (
                <div>
                  <dt>Version</dt>
                  <dd>{task.version}</dd>
                </div>
              )}
              {task && (
                <div>
                  <dt>Created</dt>
                  <dd className="history-stat-date">
                    {new Intl.DateTimeFormat(undefined, {
                      dateStyle: "medium",
                    }).format(new Date(task.created_at))}
                  </dd>
                </div>
              )}
            </dl>
          )}
        </header>
      )}
      {history.kind === "loading" && <p role="status">Loading History…</p>}
      {history.kind === "failed" && (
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
      )}
      {entries?.length === 0 && <p role="status">No History entries.</p>}
      {entries && entries.length > 0 && (
        <HistoryEntries
          entries={entries}
          context={context}
          revert={revert}
          profiler={profiler}
        />
      )}
    </main>
  );
}
