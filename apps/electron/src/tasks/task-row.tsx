import {
  type CSSProperties,
  type DragEvent,
  memo,
  type ReactNode,
} from "react";
import { DescriptionMatch, MatchText } from "../search/match-text.tsx";
import { iconElement } from "../shell/icons.tsx";
import { transitionTask } from "./commands.ts";
import { ROW_MENU_TRIGGER_ATTR } from "./row-menu-state.ts";
import { type RowProps, sameRowProps } from "./row-props.ts";
import { WriteFeedback } from "./task-editor.tsx";
import { copyFeedbackPlacement } from "./task-row-actions.tsx";

const bars = [1, 2, 3, 4, 5];
const circleIcon = iconElement("circle");
const checkIcon = iconElement("check");
const datesIcon = iconElement("dates");
const copyIcon = iconElement("copy");
const moreIcon = iconElement("more");

const energyBarElements: Record<number, ReactNode> = {
  1: bars.map((bar) => <i key={bar} data-on={bar <= 1 || undefined} />),
  2: bars.map((bar) => <i key={bar} data-on={bar <= 2 || undefined} />),
  3: bars.map((bar) => <i key={bar} data-on={bar <= 3 || undefined} />),
  4: bars.map((bar) => <i key={bar} data-on={bar <= 4 || undefined} />),
  5: bars.map((bar) => <i key={bar} data-on={bar <= 5 || undefined} />),
};

export const TaskRow = memo(function TaskRow({
  task,
  signals: { closed, urgency, blocked, unblocks, project, tags, date },
  selected,
  pending,
  canWrite,
  writeState,
  menuOpen,
  copyMessage,
  copyStatus,
  open,
  submitWrite,
  copyId,
  onMenuClick,
  onMenuKeyDown,
  canDrag,
  dragging,
  dropTarget,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragEnd,
  position,
  setSize,
}: RowProps) {
  const { title, id, priority, energy, estimate_min: estimate } = task;
  const busy = pending || writeState.kind === "pending";
  const hasWriteFeedback = busy || writeState.kind !== "idle";
  const action = closed ? "reopen" : "complete";
  const feedback = copyFeedbackPlacement(copyMessage, menuOpen);
  const copyVisible = feedback.row !== undefined;
  const hasMatches = Boolean(task.search_matches?.length);
  const relation =
    blocked > 0
      ? `Blocked · ${blocked}`
      : unblocks > 0
        ? `Unblocks ${unblocks}`
        : undefined;
  const tagText = tags.map((tag) => `#${tag}`).join(" ");
  return (
    <li
      className="task-row"
      style={
        energy === null ? undefined : ({ "--energy": energy } as CSSProperties)
      }
      data-task-id={id}
      aria-posinset={position}
      aria-setsize={setSize}
      data-priority={priority}
      data-energy={energy ?? undefined}
      data-urgency={urgency}
      data-closed={closed || undefined}
      data-status={task.status}
      data-blocked={blocked > 0 || undefined}
      data-unblocks={unblocks > 0 || undefined}
      data-selected={selected || undefined}
      data-menu-open={menuOpen ? "" : undefined}
      data-copy-visible={copyVisible ? "" : undefined}
      data-dragging={dragging || undefined}
      data-drop-target={dropTarget || undefined}
      data-write-feedback={hasWriteFeedback ? "" : undefined}
      draggable={canDrag || undefined}
      onDragStart={
        onDragStart
          ? (event: DragEvent<HTMLLIElement>) => onDragStart(task, event)
          : undefined
      }
      onDragOver={
        onDragOver
          ? (event: DragEvent<HTMLLIElement>) => onDragOver(task, event)
          : undefined
      }
      onDragLeave={
        onDragLeave
          ? (event: DragEvent<HTMLLIElement>) => onDragLeave(task, event)
          : undefined
      }
      onDrop={
        onDrop
          ? (event: DragEvent<HTMLLIElement>) =>
              onDrop(task, event, event.currentTarget)
          : undefined
      }
      onDragEnd={onDragEnd ? () => onDragEnd() : undefined}
    >
      <button
        type="button"
        data-slot="button"
        className="task-check"
        aria-label={`${closed ? "Reopen" : "Complete"} ${title}`}
        disabled={
          !canWrite ||
          busy ||
          writeState.kind === "unknown" ||
          writeState.kind === "stale_scope"
        }
        onClick={(event) =>
          submitWrite(
            task,
            transitionTask(task, action),
            { inventory_id: "I12", subtype: action },
            event.nativeEvent,
            event.currentTarget.closest("li"),
          )
        }
      >
        {closed ? checkIcon : circleIcon}
      </button>
      <div className="task-row-content">
        <h3 className="task-row-title" aria-label={title}>
          <button
            type="button"
            data-slot="button"
            className="task-open"
            aria-label={`Open ${title}`}
            aria-pressed={selected}
            onClick={(event) =>
              open(task, event.currentTarget, event.nativeEvent)
            }
          >
            <span className="task-title">
              {hasMatches ? (
                <MatchText
                  text={title}
                  field="title"
                  matches={task.search_matches}
                />
              ) : (
                title
              )}
            </span>
          </button>
          {hasMatches && <DescriptionMatch task={task} />}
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
                  {energyBarElements[energy] ??
                    bars.map((bar) => (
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
              data-scheduled={task.due_at === null || undefined}
              dateTime={date.dateTime}
              title={date.description}
            >
              {task.due_at === null && datesIcon}
              {date.text}
            </time>
          )}
          {closed && (
            <span className="task-status">
              {task.status === "done" ? "done" : "cancelled"}
            </span>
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
        </div>
      </div>
      <div
        className="task-row-actions"
        data-menu-open={menuOpen ? "" : undefined}
        data-copy-visible={copyVisible ? "" : undefined}
      >
        <span className="task-row-identity">
          <code>{id}</code>
          <button
            type="button"
            data-slot="button"
            className="task-row-icon task-row-id-copy"
            aria-label={`Copy Task id ${id}`}
            title="Copy Task id"
            onClick={(event) => copyId(id, event.nativeEvent)}
          >
            {copyIcon}
          </button>
        </span>
        <button
          type="button"
          data-slot="menu-trigger"
          className="task-row-icon"
          aria-label={`Task actions for ${title}`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          data-open={menuOpen ? "" : undefined}
          data-closed={menuOpen ? undefined : ""}
          {...{ [ROW_MENU_TRIGGER_ATTR]: id }}
          onClick={(event) =>
            onMenuClick(task, event.currentTarget, event.nativeEvent)
          }
          onKeyDown={(event) => onMenuKeyDown(task, event.currentTarget, event)}
        >
          {moreIcon}
        </button>
        <span
          className="task-row-copy-status"
          role="status"
          ref={copyStatus}
          data-covered={feedback.menu !== undefined || undefined}
        >
          {feedback.announce}
        </span>
      </div>
      {hasWriteFeedback && (
        <div className="task-row-write">
          {writeState.kind === "refused" && writeState.current ? (
            <p role="alert">{writeState.reason}</p>
          ) : (
            <WriteFeedback state={writeState} pending={busy} />
          )}
        </div>
      )}
    </li>
  );
}, sameRowProps);
