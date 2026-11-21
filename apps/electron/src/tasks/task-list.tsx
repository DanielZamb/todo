import { Button } from "@ui-sdk/react/button";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import { DescriptionMatch, MatchText } from "../search/match-text.tsx";
import type { CatalogSearchResult } from "../search/use-search-results.ts";
import type { ShellProfiler } from "../shell/interaction.ts";
import { TaskIdentity } from "../shell/task-id.tsx";
import type { Task } from "./commands.ts";
import "./task-list.css";

export function TaskList({
  result,
  selected,
  pending,
  bridge,
  profiler,
  open,
}: {
  readonly result: CatalogSearchResult;
  selected: Task["id"] | undefined;
  pending: ReadonlySet<Task["id"] | undefined>;
  bridge: DesktopBridge;
  profiler?: ShellProfiler;
  open: (task: Task, trigger: HTMLElement, event: Event) => void;
}) {
  const { groups, tasks } = result;
  const byId = new Map(tasks.map((task) => [task.id, task]));
  if (groups.every((group) => group.task_ids.length === 0))
    return <p className="task-list-empty">No Tasks in this view.</p>;

  return groups.map(
    ({ name, task_ids }) =>
      task_ids.length > 0 && (
        <section key={name} aria-label={name} className="task-group">
          <h2>{name}</h2>
          <ul>
            {task_ids.map((id) => {
              const task = byId.get(id);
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
                        <span>
                          <MatchText
                            text={task.title}
                            field="title"
                            matches={task.search_matches}
                          />
                        </span>
                      </Button>
                    </h3>
                    <span className="task-row-status">{task.status}</span>
                  </div>
                  <DescriptionMatch task={task} />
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
