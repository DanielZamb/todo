import { Button } from "@ui-sdk/react/button";
import type { CSSProperties } from "react";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import { DescriptionMatch, MatchText } from "../search/match-text.tsx";
import type { CatalogSearchResult } from "../search/use-search-results.ts";
import { Icon } from "../shell/icons.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import { type Task, transitionTask } from "./commands.ts";
import type { listSignals } from "./list-signals.ts";
import { WriteFeedback } from "./task-editor.tsx";
import { TaskRowActions } from "./task-row-actions.tsx";
import { useTaskWrite } from "./task-write.ts";

const bars = [1, 2, 3, 4, 5];

export function TaskRow({
  task,
  signals: { closed, urgency, blocked, unblocks, project, tags, date },
  selected,
  pending,
  canWrite,
  open,
  copyText,
  session,
  profiler,
}: {
  task: CatalogSearchResult["tasks"][number];
  signals: ReturnType<ReturnType<typeof listSignals>>;
  selected: boolean;
  pending: boolean;
  canWrite: boolean;
  open: (task: Task, trigger: HTMLElement, event: Event) => void;
  copyText: DesktopBridge["copyText"];
  session: DesktopSession;
  profiler?: ShellProfiler;
}) {
  const { title, id, priority, energy, estimate_min: estimate } = task;
  const write = useTaskWrite<HTMLLIElement>(session, task.profile_id, profiler);
  const busy = pending || write.state.kind === "pending";
  const action = closed ? "reopen" : "complete";
  const relation =
    blocked > 0
      ? `Blocked · ${blocked}`
      : unblocks > 0
        ? `Unblocks ${unblocks}`
        : undefined;
  const tagText = tags.map((tag) => `#${tag}`).join(" ");
  return (
    <li
      ref={write.surface}
      className="task-row"
      style={
        energy === null ? undefined : ({ "--energy": energy } as CSSProperties)
      }
      data-task-id={id}
      data-priority={priority}
      data-energy={energy ?? undefined}
      data-urgency={urgency}
      data-closed={closed || undefined}
      data-blocked={blocked > 0 || undefined}
      data-unblocks={unblocks > 0 || undefined}
      data-selected={selected || undefined}
    >
      <Button
        className="task-check"
        aria-label={`${closed ? "Reopen" : "Complete"} ${title}`}
        disabled={
          !canWrite ||
          busy ||
          write.state.kind === "unknown" ||
          write.state.kind === "stale_scope"
        }
        onClick={(event) =>
          write.submit(
            transitionTask(task, action),
            id,
            { inventory_id: "I12", subtype: action },
            event.nativeEvent,
          )
        }
      >
        <Icon name={closed ? "check" : "circle"} />
      </Button>
      <div className="task-row-content">
        <h3 className="task-row-title" aria-label={title}>
          <Button
            className="task-open"
            aria-label={`Open ${title}`}
            aria-pressed={selected}
            onClick={(event) =>
              open(task, event.currentTarget, event.nativeEvent)
            }
          >
            <span className="task-title">
              <MatchText
                text={title}
                field="title"
                matches={task.search_matches}
              />
            </span>
          </Button>
          <DescriptionMatch task={task} />
        </h3>
        <div className="task-row-meta">
          <span className="task-priority">{priority}</span>
          {(energy !== null || estimate !== null) && (
            <span className="task-effort">
              {energy !== null && (
                <span
                  className="task-energy"
                  role="img"
                  aria-label={`Energy ${energy} of 5`}
                >
                  {bars.map((bar) => (
                    <i key={bar} data-on={bar <= energy || undefined} />
                  ))}
                </span>
              )}
              {estimate !== null && (
                <span title={`${estimate} minute estimate`}>{estimate}m</span>
              )}
            </span>
          )}
          {date && (
            <time
              className="task-row-date"
              dateTime={date.dateTime}
              title={date.description}
            >
              {date.text}
            </time>
          )}
          {project && (
            <span className="task-project" title={project}>
              {project}
            </span>
          )}
          {relation && (
            <span
              className="task-relation"
              data-kind={blocked > 0 ? "blocked" : "unblocks"}
            >
              {relation}
            </span>
          )}
          {tagText && (
            <span
              className="task-tags"
              data-with-relation={Boolean(relation) || undefined}
              title={tagText}
            >
              {tagText}
            </span>
          )}
          {closed && (
            <span className="sr-only">
              {task.status === "done" ? "Completed" : "Cancelled"}
            </span>
          )}
        </div>
      </div>
      <TaskRowActions task={task} copyText={copyText} profiler={profiler} />
      {(busy || write.state.kind !== "idle") && (
        <div className="task-row-write">
          {write.state.kind === "refused" && write.state.current ? (
            <p role="alert">{write.state.reason}</p>
          ) : (
            <WriteFeedback state={write.state} pending={busy} />
          )}
        </div>
      )}
    </li>
  );
}
