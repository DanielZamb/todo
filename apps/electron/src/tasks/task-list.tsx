import type { ProfileSnapshot } from "@todo/client-core";
import { Button } from "@ui-sdk/react/button";
import { useEffect, useState } from "react";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import type { PlanningView } from "../shell/navigation.tsx";
import { TaskIdentity } from "../shell/task-id.tsx";
import type { Task } from "./commands.ts";
import "./task-list.css";

export function TaskList({
  snapshot,
  session,
  view,
  selected,
  pending,
  bridge,
  profiler,
  open,
}: {
  snapshot: ProfileSnapshot;
  session: DesktopSession;
  view: PlanningView;
  selected: Task["id"] | undefined;
  pending: ReadonlySet<Task["id"] | undefined>;
  bridge: DesktopBridge;
  profiler?: ShellProfiler;
  open: (task: Task, trigger: HTMLElement, event: Event) => void;
}) {
  const [query, setQuery] = useState<{
    snapshot: ProfileSnapshot;
    view: PlanningView;
    groups:
      | ProfileSnapshot["catalog"]["views"][PlanningView]
      | readonly {
          name: string;
          task_ids: readonly Task["id"][];
        }[];
  }>();
  useEffect(() => {
    const controller = new AbortController();
    void session
      .queryTasks(
        snapshot,
        { view: { kind: "catalog", name: view } },
        {
          signal: controller.signal,
          publish(result) {
            if (result.kind === "catalog")
              setQuery({ snapshot, view, groups: result.groups });
          },
        },
      )
      ?.catch(() => {
        // A replacement cut can cancel the query. Its Catalog is already renderable.
      });
    return () => controller.abort();
  }, [session, snapshot, view]);

  const groups =
    query?.snapshot === snapshot && query.view === view
      ? query.groups
      : snapshot.catalog.views[view];
  if (groups.every((group) => group.task_ids.length === 0))
    return <p className="task-list-empty">No Tasks in this view.</p>;

  return groups.map(
    ({ name, task_ids }) =>
      task_ids.length > 0 && (
        <section key={name} aria-label={name} className="task-group">
          <h2>{name}</h2>
          <ul>
            {task_ids.map((id) => {
              const task = snapshot.tasks.get(id);
              if (!task) return null;
              return (
                <li
                  key={id}
                  className="task-row"
                  data-selected={id === selected || undefined}
                >
                  <div className="task-row-main">
                    <h3 className="task-row-title" aria-label={task.title}>
                      <Button
                        className="task-open"
                        aria-label={`Open ${task.title}`}
                        aria-pressed={id === selected}
                        onClick={(event) =>
                          open(task, event.currentTarget, event.nativeEvent)
                        }
                      >
                        <span>{task.title}</span>
                      </Button>
                    </h3>
                    <span className="task-row-status">{task.status}</span>
                  </div>
                  <div className="task-row-meta">
                    <TaskIdentity
                      id={id}
                      copyText={bridge.copyText}
                      profiler={profiler}
                    />
                    {pending.has(id) && <span role="status">Pending…</span>}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ),
  );
}
