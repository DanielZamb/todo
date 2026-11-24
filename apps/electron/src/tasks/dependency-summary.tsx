import { Button } from "@ui-sdk/react/button";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import { Icon } from "../shell/icons.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import {
  DependencyDialog,
  type DependencyEditing,
} from "./dependency-dialog.tsx";
import {
  type DependencyLists,
  type RelationRow,
  stateLine,
} from "./dependency-lists.ts";
import { TaskRowActions } from "./task-row-actions.tsx";
import "./dependency-summary.css";

// The direct Dependencies of one Task (candidate 16's Dependencies tab, and its Compact drill-in): a line that says
// whether the Task can start, what it depends on and what waits on it. A row opens that Task; its id and Copy are the
// main list row's, shown on hover and keyboard focus and in the row's menu, through the same in-memory copy path.
// Add dependency opens the Dependency dialog when the editor can write; without it, and the graph, it is drawn disabled,
// with the reason.
export type OpenGraph = (event: Event, trigger: HTMLElement) => void;

export function DependencySummary({
  lists,
  open,
  copyText,
  profiler,
  editing,
  openGraph,
}: {
  lists: DependencyLists;
  open: (row: RelationRow, trigger: HTMLElement, event: Event) => void;
  copyText: DesktopBridge["copyText"];
  profiler?: ShellProfiler;
  // What the Dependency dialog needs; without it the button stays disabled.
  editing?: DependencyEditing;
  openGraph?: OpenGraph;
}) {
  const list = (title: string, rows: readonly RelationRow[], empty: string) => (
    <section className="dependency-list" aria-label={title}>
      <h4>
        {title} <span>{rows.length}</span>
      </h4>
      {rows.length === 0 ? (
        <p className="quiet">{empty}</p>
      ) : (
        <ul>
          {rows.map((row) => (
            <li
              key={row.id}
              className="dependency-row"
              data-state={row.state}
              data-task-id={row.id}
            >
              <Button
                className="dependency-link"
                aria-label={`Open ${row.title}`}
                disabled={!row.task}
                onClick={(event) =>
                  open(row, event.currentTarget, event.nativeEvent)
                }
              >
                <span className="dependency-title">{row.title}</span>
                <span className="dependency-meta">
                  {[row.task?.status, row.project].filter(Boolean).join(" · ")}
                </span>
                <span className="dependency-chevron">
                  <Icon name="forward" />
                </span>
              </Button>
              {row.task && (
                <TaskRowActions
                  task={row.task}
                  copyText={copyText}
                  profiler={profiler}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
  return (
    <div className="dependency-summary">
      <p className="dependency-state" data-state={lists.state}>
        {stateLine[lists.state]}
      </p>
      {list("Depends on", lists.dependsOn, "Nothing. It can start any time.")}
      {list("Blocks", lists.blocks, "Nothing waits on it.")}
      <div className="dependency-actions">
        {editing ? (
          <DependencyDialog {...editing} />
        ) : (
          <Button
            type="button"
            data-testid="dependency-add"
            aria-disabled="true"
            title="Not available yet"
            onClick={(event) => event.preventDefault()}
          >
            <Icon name="add" />
            Add dependency
          </Button>
        )}
        {openGraph ? (
          <Button
            type="button"
            onClick={(event) =>
              openGraph(event.nativeEvent, event.currentTarget)
            }
          >
            <Icon name="network" />
            View Dependencies
          </Button>
        ) : (
          <Button
            type="button"
            aria-disabled="true"
            title="Not available yet"
            onClick={(event) => event.preventDefault()}
          >
            <Icon name="network" />
            View Dependencies
          </Button>
        )}
        {(!editing || !openGraph) && <small>Not available yet</small>}
      </div>
    </div>
  );
}
