import type { ProfileSnapshot } from "@todo/client-core";
import { useMemo } from "react";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import type { CatalogSearchResult } from "../search/use-search-results.ts";
import type { ShellProfiler } from "../shell/interaction.ts";
import type { Task } from "./commands.ts";
import { listSignals } from "./list-signals.ts";
import { TaskRow } from "./task-row.tsx";
import "./task-list.css";

export function TaskList({
  result,
  snapshot,
  selected,
  pending,
  canWrite,
  bridge,
  session,
  profiler,
  open,
}: {
  result: CatalogSearchResult;
  snapshot: ProfileSnapshot;
  selected: Task["id"] | undefined;
  pending: ReadonlySet<Task["id"] | undefined>;
  canWrite: boolean;
  bridge: DesktopBridge;
  session: DesktopSession;
  profiler?: ShellProfiler;
  open: (task: Task, trigger: HTMLElement, event: Event) => void;
}) {
  const { groups, tasks } = result;
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const signals = useMemo(() => listSignals(snapshot), [snapshot]);
  return (
    <>
      {tasks.length === 0 && (
        <p className="task-list-empty">No Tasks in this view.</p>
      )}
      {groups.map(({ name, task_ids }) => {
        const rows = task_ids.flatMap((id) => byId.get(id) ?? []);
        if (!rows.length) return null;
        return (
          <section key={name} aria-label={name} className="task-group">
            <div className="task-group-heading">
              <h2>{name}</h2>
              <span>
                {rows.length} {rows.length === 1 ? "task" : "tasks"}
              </span>
            </div>
            <ul>
              {rows.map((task) => (
                <TaskRow
                  key={task.id}
                  task={task}
                  signals={signals(task)}
                  selected={selected === task.id}
                  pending={pending.has(task.id)}
                  canWrite={canWrite}
                  open={open}
                  copyText={bridge.copyText}
                  session={session}
                  profiler={profiler}
                />
              ))}
            </ul>
          </section>
        );
      })}
      <footer className="task-list-total">
        {tasks.length} {tasks.length === 1 ? "task" : "tasks"} total
      </footer>
    </>
  );
}
