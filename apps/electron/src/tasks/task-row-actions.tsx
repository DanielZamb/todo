import { Button } from "@ui-sdk/react/button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import { Icon } from "../shell/icons.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import { useCopyTaskId } from "../shell/task-id.tsx";
import type { Task } from "./commands.ts";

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
  return (
    <div className="task-row-actions">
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
      <Menu>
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
            onSelect={(event) => {
              void copy(event);
            }}
          >
            <Icon name="copy" />
            <span>
              Copy Task id <code>{task.id}</code>
            </span>
          </MenuItem>
        </MenuContent>
      </Menu>
      <span className="task-row-copy-status" role="status" ref={status}>
        {message}
      </span>
    </div>
  );
}
