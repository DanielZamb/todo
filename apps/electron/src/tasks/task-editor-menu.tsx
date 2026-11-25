import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
} from "@ui-sdk/react/menu";
import { Icon } from "../shell/icons.tsx";
import type { Task, Transition } from "./commands.ts";

const transitionLabels = {
  complete: "Complete task",
  cancel: "Cancel task",
  reopen: "Reopen task",
} satisfies Record<Transition, string>;

export type TaskLifecycleTriggers = {
  readonly onMove: (event: Event) => void;
  readonly onCopy: (event: Event) => void;
  readonly onDelete: (event: Event) => void;
};

export type TaskRecurrenceMenuAction = {
  readonly kind: "attach" | "detach";
  readonly disabled: boolean;
  readonly onSelect: (event: Event) => void;
};

export function TaskEditorMenu({
  task,
  compact,
  open,
  onOpenChange,
  menu,
  actions,
  onTransition,
  recurrence,
  copyFeedback,
  onCopyId,
  onDiscard,
  lifecycle,
}: {
  readonly task: Task;
  readonly compact: boolean;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly menu: {
    readonly triggerDisabled: boolean;
    readonly transitionsDisabled: boolean;
    readonly canDiscard: boolean;
  };
  readonly actions: readonly Transition[];
  readonly onTransition: (action: Transition, event: Event) => void;
  readonly recurrence?: TaskRecurrenceMenuAction;
  readonly copyFeedback: string | undefined;
  readonly onCopyId: (event: Event) => void;
  readonly onDiscard: (event: Event) => void;
  readonly lifecycle?: TaskLifecycleTriggers;
}) {
  return (
    <Menu open={open} onOpenChange={onOpenChange}>
      <MenuTrigger
        className="shell-control"
        aria-label="Task actions"
        disabled={menu.triggerDisabled}
      >
        <Icon name="more" />
      </MenuTrigger>
      <MenuContent className="shell-menu" align="end">
        <MenuGroup>
          {compact && <MenuGroupLabel>Version {task.version}</MenuGroupLabel>}
          {actions.map((action) => (
            <MenuItem
              key={action}
              value={action}
              disabled={menu.transitionsDisabled}
              onSelect={(event) => onTransition(action, event)}
            >
              {transitionLabels[action]}
            </MenuItem>
          ))}
          {recurrence && (
            <MenuItem
              value={
                recurrence.kind === "attach" ? "repeat-task" : "stop-repeating"
              }
              data-destructive={recurrence.kind === "detach" ? "" : undefined}
              disabled={recurrence.disabled}
              onSelect={recurrence.onSelect}
            >
              {recurrence.kind === "attach"
                ? "Repeat this task…"
                : "Stop repeating"}
            </MenuItem>
          )}
          <MenuItem value="copy-id" closeOnSelect={false} onSelect={onCopyId}>
            Copy Task id
            <span className="task-editor-menu-status" aria-hidden="true">
              {copyFeedback}
            </span>
          </MenuItem>
          {lifecycle && (
            <>
              <MenuSeparator />
              <MenuItem
                value="move"
                disabled={menu.transitionsDisabled}
                onSelect={lifecycle.onMove}
              >
                Move to Profile…
              </MenuItem>
              <MenuItem
                value="copy"
                disabled={menu.transitionsDisabled}
                onSelect={lifecycle.onCopy}
              >
                Copy to Profile…
              </MenuItem>
              <MenuItem
                value="delete"
                data-destructive=""
                disabled={menu.transitionsDisabled}
                onSelect={lifecycle.onDelete}
              >
                Delete task…
              </MenuItem>
            </>
          )}
          {menu.canDiscard && (
            <MenuItem value="discard" data-destructive="" onSelect={onDiscard}>
              Discard changes
            </MenuItem>
          )}
        </MenuGroup>
      </MenuContent>
    </Menu>
  );
}
