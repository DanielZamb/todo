import { Button } from "@ui-sdk/react/button";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@ui-sdk/react/command";
import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";
import { Icon } from "../shell/icons.tsx";
import type { Task } from "./commands.ts";
import { MAX_QUICK_ADD_DEPENDENCIES } from "./quick-add-state.ts";

export type QuickAddDependencyCandidate = Pick<Task, "id" | "title" | "status">;

export function QuickAddDependsButton({
  open,
  onOpenChange,
  candidates,
  dependsOn,
  disabled = false,
  onToggle,
}: {
  readonly open: boolean;
  readonly onOpenChange: (next: boolean) => void;
  readonly candidates: readonly QuickAddDependencyCandidate[];
  readonly dependsOn: readonly Task["id"][];
  readonly disabled?: boolean;
  readonly onToggle: (taskId: Task["id"]) => void;
}) {
  const atLimit = dependsOn.length >= MAX_QUICK_ADD_DEPENDENCIES;
  const label =
    dependsOn.length > 0
      ? `Depends on, ${dependsOn.length} selected`
      : "Depends on";

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <Tooltip>
        <TooltipTrigger
          render={<PopoverTrigger />}
          type="button"
          className="quick-depends"
          disabled={disabled}
          aria-label={label}
        >
          <Icon name="network" />
          {dependsOn.length > 0 && (
            <span className="quick-depends-count">{dependsOn.length}</span>
          )}
        </TooltipTrigger>
        <TooltipContent className="quick-depends-tooltip">
          Depends on… Tasks this one waits for
        </TooltipContent>
      </Tooltip>
      <PopoverContent
        className="quick-depends-popover"
        align="end"
        sideOffset={8}
        collisionPadding={12}
      >
        <div className="quick-depends-header">
          <span>Depends on</span>
          <small>
            {dependsOn.length} / {MAX_QUICK_ADD_DEPENDENCIES}
          </small>
        </div>
        <Command
          className="quick-depends-command"
          loop
          onAction={(value) => {
            const taskId = value as Task["id"];
            if (!dependsOn.includes(taskId) && atLimit) return;
            onToggle(taskId);
          }}
        >
          <CommandInput
            aria-label="Search dependencies"
            placeholder="Search tasks…"
          />
          <CommandEmpty className="quick-depends-empty">
            {candidates.length === 0
              ? "No available Tasks to depend on."
              : "No matching tasks."}
          </CommandEmpty>
          <CommandList aria-label="Available tasks">
            {candidates.map((candidate) => {
              const selected = dependsOn.includes(candidate.id);
              return (
                <CommandItem
                  key={candidate.id}
                  value={candidate.id}
                  label={candidate.title}
                  disabled={disabled || (!selected && atLimit)}
                  data-selected={selected || undefined}
                >
                  <span className="quick-depends-item-check" aria-hidden="true">
                    {selected && <Icon name="check" />}
                  </span>
                  <span className="quick-depends-item-title">
                    {candidate.title}
                  </span>
                </CommandItem>
              );
            })}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export function QuickAddDependsChips({
  dependsOn,
  candidates,
  disabled = false,
  onToggle,
}: {
  readonly dependsOn: readonly Task["id"][];
  readonly candidates: readonly QuickAddDependencyCandidate[];
  readonly disabled?: boolean;
  readonly onToggle: (taskId: Task["id"]) => void;
}) {
  if (dependsOn.length === 0) return null;
  const byId = new Map(candidates.map((task) => [task.id, task.title]));
  return (
    <ul className="quick-add-chips quick-depends-chips" aria-label="Depends on">
      {dependsOn.map((id) => {
        const title = byId.get(id) ?? id;
        return (
          <li key={id} className="quick-add-chip" data-kind="depends">
            <Icon name="network" />
            <span>Waits on: {title}</span>
            <Button
              type="button"
              className="quick-add-chip-remove"
              aria-label={`Remove dependency ${title}`}
              disabled={disabled}
              onClick={() => onToggle(id)}
            >
              <Icon name="close" />
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
