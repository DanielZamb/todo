import { Button } from "@ui-sdk/react/button";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { useState } from "react";
import { Icon } from "../shell/icons.tsx";
import type { Task } from "./commands.ts";
import type { SeriesDialogEdit } from "./series-dialog-controls.tsx";
import {
  MAX_INITIAL_DEPENDENCIES,
  type SeriesAction,
  type SeriesStart,
} from "./series-dialog-state.ts";
import { CalendarDatePopover } from "./task-date-picker.tsx";
import { timeLabel } from "./task-time.ts";

export type InitialDependencyCandidate = Pick<Task, "id" | "title" | "status">;

export function SeriesExclusionsControl({
  exdates,
  today,
  disabled,
  dispatch,
  onEdit,
}: {
  readonly exdates: readonly SeriesStart[];
  readonly today?: string;
  readonly disabled: boolean;
  readonly dispatch: (action: SeriesAction) => void;
  readonly onEdit: (kind: SeriesDialogEdit, event: Event | undefined) => void;
}) {
  return (
    <Collapsible className="series-exclusions" defaultOpen={false}>
      <CollapsibleTrigger className="series-exclusions-trigger">
        <Icon name="chevronDown" />
        <span>
          {exdates.length > 0 ? `Exclusions (${exdates.length})` : "Exclusions"}
        </span>
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="series-exclusions-panel">
          <CalendarDatePopover
            label="Exclude date"
            buttonLabel="Exclude date…"
            today={today}
            disabled={disabled}
            onPick={(isoDate, event) => {
              onEdit("editExclusions", event);
              dispatch({ type: "addExclusion", date: isoDate });
            }}
          />
          {exdates.length > 0 && (
            <ul className="series-exclusion-list">
              {exdates.map((item, index) => {
                const key =
                  item.kind === "date"
                    ? `date:${item.date}`
                    : `${item.utc}:${item.time_zone}`;
                return (
                  <li key={key} className="series-exclusion-chip">
                    <span>{timeLabel(item)}</span>
                    <Button
                      type="button"
                      className="series-chip-remove"
                      aria-label={`Remove exclusion ${timeLabel(item)}`}
                      disabled={disabled}
                      onClick={(event) => {
                        onEdit("editExclusions", event.nativeEvent);
                        dispatch({ type: "removeExclusion", index });
                      }}
                    >
                      ×
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

export function SeriesInitialDependencies({
  dependsOn,
  candidates,
  disabled,
  dispatch,
  onEdit,
}: {
  readonly dependsOn: readonly Task["id"][];
  readonly candidates: readonly InitialDependencyCandidate[];
  readonly disabled: boolean;
  readonly dispatch: (action: SeriesAction) => void;
  readonly onEdit: (kind: SeriesDialogEdit, event: Event | undefined) => void;
}) {
  const [open, setOpen] = useState(false);
  const byId = new Map(candidates.map((task) => [task.id, task]));
  const atLimit = dependsOn.length >= MAX_INITIAL_DEPENDENCIES;

  return (
    <div className="series-depends-section">
      <div className="series-depends">
        <span>Depends on</span>
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger
            type="button"
            disabled={disabled}
            aria-label="Add initial dependency"
          >
            Add…
          </PopoverTrigger>
          <PopoverContent className="series-depends-popover">
            {candidates.length === 0 ? (
              <p className="quiet">No available Tasks to depend on.</p>
            ) : (
              <ul className="series-depends-options">
                {candidates.map((candidate) => {
                  const selected = dependsOn.includes(candidate.id);
                  return (
                    <li key={candidate.id}>
                      <Button
                        type="button"
                        aria-pressed={selected}
                        disabled={disabled || (!selected && atLimit)}
                        onClick={(event) => {
                          onEdit("initialDependencies", event.nativeEvent);
                          dispatch({
                            type: "toggleDependency",
                            taskId: candidate.id,
                          });
                        }}
                      >
                        {candidate.title}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
          </PopoverContent>
        </Popover>
        {dependsOn.length > 0 && (
          <small>
            {dependsOn.length} selected (max {MAX_INITIAL_DEPENDENCIES})
          </small>
        )}
      </div>
      {dependsOn.length > 0 && (
        <ul className="series-depends-chips">
          {dependsOn.map((id) => {
            const label = byId.get(id)?.title ?? id;
            return (
              <li key={id} className="series-exclusion-chip">
                <span>{label}</span>
                <Button
                  type="button"
                  className="series-chip-remove"
                  aria-label={`Remove dependency ${label}`}
                  disabled={disabled}
                  onClick={(event) => {
                    onEdit("initialDependencies", event.nativeEvent);
                    dispatch({ type: "toggleDependency", taskId: id });
                  }}
                >
                  ×
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
