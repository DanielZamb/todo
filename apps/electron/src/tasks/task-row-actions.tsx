import { Button } from "@ui-sdk/react/button";
import {
  Menu,
  MenuContent,
  type MenuController,
  type MenuFinalFocus,
  MenuItem,
  type MenuOpenChangeReason,
  MenuTrigger,
} from "@ui-sdk/react/menu";
import { type KeyboardEvent, type Ref, useState } from "react";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import { Icon } from "../shell/icons.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import { useCopyTaskId } from "../shell/task-id.tsx";
import type { Task } from "./commands.ts";
import { ROW_MENU_TRIGGER_ATTR } from "./row-menu-state.ts";

// One Copy confirmation, said once and drawn once. `announce` always goes to
// the row's live region, which stays mounted while the menu opens and closes,
// so the same message is never announced a second time. `menu` and `row` say
// where the message is drawn: inside the open menu item, or in the row.
export function copyFeedbackPlacement(
  message: string | undefined,
  open: boolean,
) {
  return {
    announce: message,
    menu: open ? message : undefined,
    row: open ? undefined : message,
  };
}

export function TaskRowActions({
  task,
  copyText,
  profiler,
}: {
  task: Task;
  copyText: DesktopBridge["copyText"];
  profiler?: ShellProfiler;
}) {
  const { copy, message, status } = useCopyTaskId({
    id: task.id,
    copyText,
    profiler,
  });
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <RowActions
      task={task}
      menuOpen={menuOpen}
      onMenuOpenChange={setMenuOpen}
      copy={copy}
      message={message}
      status={status}
    />
  );
}

export function RowActions({
  task,
  menuOpen,
  onMenuOpenChange,
  copy,
  message,
  status,
}: {
  task: Task;
  menuOpen: boolean;
  onMenuOpenChange: (open: boolean) => void;
  copy: (event: Event) => Promise<void>;
  message: string | undefined;
  status?: Ref<HTMLSpanElement>;
}) {
  const feedback = copyFeedbackPlacement(message, menuOpen);
  return (
    <div
      className="task-row-actions"
      data-menu-open={menuOpen ? "" : undefined}
      data-copy-visible={feedback.row !== undefined ? "" : undefined}
    >
      <span className="task-row-identity">
        <code>{task.id}</code>
        <Button
          className="task-row-icon task-row-id-copy"
          aria-label={`Copy Task id ${task.id}`}
          title="Copy Task id"
          onClick={(event) => {
            void copy(event.nativeEvent);
          }}
        >
          <Icon name="copy" />
        </Button>
      </span>
      <Menu open={menuOpen} onOpenChange={onMenuOpenChange}>
        <MenuTrigger
          className="task-row-icon"
          aria-label={`Task actions for ${task.title}`}
        >
          <Icon name="more" />
        </MenuTrigger>
        <MenuContent
          className="shell-menu task-row-menu"
          sideOffset={6}
          align="end"
          collisionPadding={12}
        >
          <MenuItem
            value="copy-id"
            label="Copy Task id"
            aria-label="Copy Task id"
            aria-description={task.id}
            closeOnSelect={false}
            onSelect={(event) => {
              void copy(event);
            }}
          >
            <Icon name="copy" />
            <span className="task-row-menu-copy-label">
              <span>
                Copy Task id <code>{task.id}</code>
              </span>
              <span className="task-row-menu-copy-status" aria-hidden="true">
                {feedback.menu}
              </span>
            </span>
          </MenuItem>
        </MenuContent>
      </Menu>
      <span
        className="task-row-copy-status"
        role="status"
        ref={status}
        data-covered={feedback.menu !== undefined || undefined}
      >
        {feedback.announce}
      </span>
    </div>
  );
}

export function ListRowActions({
  task,
  menuOpen,
  copyMessage,
  copyStatus,
  onCopy,
  onMenuClick,
  onMenuKeyDown,
}: {
  task: Task;
  menuOpen: boolean;
  copyMessage: string | undefined;
  copyStatus?: Ref<HTMLSpanElement> | undefined;
  onCopy: (taskId: Task["id"], event: Event) => void;
  onMenuClick: (task: Task, trigger: HTMLButtonElement, event: Event) => void;
  onMenuKeyDown: (
    task: Task,
    trigger: HTMLButtonElement,
    event: KeyboardEvent,
  ) => void;
}) {
  const feedback = copyFeedbackPlacement(copyMessage, menuOpen);
  return (
    <div
      className="task-row-actions"
      data-menu-open={menuOpen ? "" : undefined}
      data-copy-visible={feedback.row !== undefined ? "" : undefined}
    >
      <span className="task-row-identity">
        <code>{task.id}</code>
        <button
          type="button"
          data-slot="button"
          className="task-row-icon task-row-id-copy"
          aria-label={`Copy Task id ${task.id}`}
          title="Copy Task id"
          onClick={(event) => onCopy(task.id, event.nativeEvent)}
        >
          <Icon name="copy" />
        </button>
      </span>
      <button
        type="button"
        data-slot="menu-trigger"
        className="task-row-icon"
        aria-label={`Task actions for ${task.title}`}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        data-open={menuOpen ? "" : undefined}
        data-closed={menuOpen ? undefined : ""}
        {...{ [ROW_MENU_TRIGGER_ATTR]: task.id }}
        onClick={(event) =>
          onMenuClick(task, event.currentTarget, event.nativeEvent)
        }
        onKeyDown={(event) => onMenuKeyDown(task, event.currentTarget, event)}
      >
        <Icon name="more" />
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
  );
}

export function SharedRowMenu({
  controller,
  onOpenChange,
  finalFocus,
  copyMessageFor,
  onCopy,
}: {
  controller: MenuController<Task>;
  onOpenChange: (
    open: boolean,
    details: { reason: MenuOpenChangeReason; event?: Event },
  ) => void;
  finalFocus: MenuFinalFocus;
  copyMessageFor: (id: string) => string | undefined;
  onCopy: (taskId: Task["id"], event: Event) => void;
}) {
  return (
    <Menu controller={controller} onOpenChange={onOpenChange}>
      <MenuContent<Task>
        className="shell-menu task-row-menu"
        sideOffset={6}
        align="end"
        collisionPadding={12}
        finalFocus={finalFocus}
      >
        {({ payload, open }) => {
          if (!payload) return null;
          const feedback = copyFeedbackPlacement(
            copyMessageFor(payload.id),
            open,
          );
          return (
            <MenuItem
              value="copy-id"
              label="Copy Task id"
              aria-label="Copy Task id"
              aria-description={payload.id}
              closeOnSelect={false}
              onSelect={(event) => onCopy(payload.id, event)}
            >
              <Icon name="copy" />
              <span className="task-row-menu-copy-label">
                <span>
                  Copy Task id <code>{payload.id}</code>
                </span>
                <span className="task-row-menu-copy-status" aria-hidden="true">
                  {feedback.menu}
                </span>
              </span>
            </MenuItem>
          );
        }}
      </MenuContent>
    </Menu>
  );
}
