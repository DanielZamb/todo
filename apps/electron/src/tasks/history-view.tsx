import { Button } from "@ui-sdk/react/button";
import { type Ref, useLayoutEffect, useRef } from "react";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import { Icon } from "../shell/icons.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import { TaskIdentity } from "../shell/task-id.tsx";
import type { Task } from "./commands.ts";
import type { History } from "./use-task-history.ts";
import "./history-view.css";

const historyTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

export function HistoryEntry({
  disabled,
  drill,
  open,
}: {
  disabled: boolean;
  drill: boolean;
  open: (event: Event, trigger: HTMLElement) => void;
}) {
  return (
    <Button
      className="shell-control task-history-trigger"
      data-drill={drill || undefined}
      disabled={disabled}
      onClick={(event) => open(event.nativeEvent, event.currentTarget)}
    >
      {drill ? (
        <>
          <span className="history-drill-label">
            <Icon name="history" />
            History
          </span>
          <Icon name="forward" />
        </>
      ) : (
        <>
          Open History
          <Icon name="open" />
        </>
      )}
    </Button>
  );
}

export function HistoryView({
  history,
  task,
  compact,
  intoEditor,
  back,
  result,
  recovery,
  copyText,
  profiler,
}: {
  history: History;
  task?: Task;
  compact: boolean;
  intoEditor: boolean;
  back: (event: Event) => void;
  result: Ref<HTMLElement>;
  recovery?: string;
  copyText: DesktopBridge["copyText"];
  profiler?: ShellProfiler;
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
          </dl>
        )}
      </header>
      {history.kind === "loading" && <p role="status">Loading History…</p>}
      {history.kind === "failed" && <p role="alert">Could not load History.</p>}
      {entries?.length === 0 && <p role="status">No History entries.</p>}
      {entries && entries.length > 0 && (
        <ol className="history-records" aria-label="History entries">
          {entries.toReversed().map(({ seq, event, outcome }) => (
            <li key={seq} data-rejected={outcome === "rejected" || undefined}>
              <strong>{event.kind}</strong>
              <div>
                <span>
                  {seq} · {outcome}
                </span>
                <time dateTime={event.occurred_at}>
                  {historyTime.format(new Date(event.occurred_at))}
                </time>
              </div>
            </li>
          ))}
        </ol>
      )}
    </main>
  );
}
