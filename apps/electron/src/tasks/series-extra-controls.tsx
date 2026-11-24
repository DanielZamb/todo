import { Button } from "@ui-sdk/react/button";
import { Input } from "@ui-sdk/react/input";
import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { useState } from "react";
import { Icon } from "../shell/icons.tsx";
import type { Task } from "./commands.ts";
import type { SeriesDialogEdit } from "./series-dialog-controls.tsx";
import {
  COMMON_TIME_ZONES,
  isValidCalendarDate,
  MAX_INITIAL_DEPENDENCIES,
  type SeriesAction,
  type SeriesStart,
} from "./series-dialog-state.ts";
import { timeLabel } from "./task-time.ts";

export type InitialDependencyCandidate = Pick<Task, "id" | "title" | "status">;

export function SeriesTimeZoneControl({
  start,
  disabled,
  onChange,
}: {
  readonly start: SeriesStart | null;
  readonly disabled: boolean;
  readonly onChange: (zone: string, event: Event) => void;
}) {
  const currentZone = start?.kind === "instant" ? start.time_zone : "";
  const resolvedLocal =
    typeof Intl === "object"
      ? Intl.DateTimeFormat().resolvedOptions().timeZone
      : undefined;
  const zones = Array.from(
    new Set([
      ...COMMON_TIME_ZONES,
      ...(resolvedLocal ? [resolvedLocal] : []),
      ...(currentZone ? [currentZone] : []),
    ]),
  );

  return (
    <section className="series-timezone">
      <label htmlFor="series-timezone-select">Time zone</label>
      <div className="series-timezone-wrap">
        <select
          id="series-timezone-select"
          className="series-timezone-select"
          aria-label="Series time zone"
          value={currentZone}
          disabled={disabled || !start}
          onChange={(event) => onChange(event.target.value, event.nativeEvent)}
        >
          <option value="">Floating (date only)</option>
          {zones.map((zone) => (
            <option key={zone} value={zone}>
              {zone}
            </option>
          ))}
        </select>
        <Icon name="chevronDown" />
      </div>
    </section>
  );
}

export function SeriesExclusionsControl({
  exdates,
  disabled,
  dispatch,
  onEdit,
}: {
  readonly exdates: readonly SeriesStart[];
  readonly disabled: boolean;
  readonly dispatch: (action: SeriesAction) => void;
  readonly onEdit: (kind: SeriesDialogEdit, event: Event | undefined) => void;
}) {
  const [dateInput, setDateInput] = useState("");
  const canAdd = !disabled && isValidCalendarDate(dateInput);

  return (
    <section className="series-exclusions">
      <h3>Exclusions</h3>
      <div className="series-exclusion-entry">
        <Input
          type="date"
          aria-label="Exclude date"
          value={dateInput}
          disabled={disabled}
          onChange={(event) => setDateInput(event.target.value)}
        />
        <Button
          type="button"
          className="series-exclusion-add"
          disabled={!canAdd}
          onClick={(event) => {
            if (!isValidCalendarDate(dateInput)) return;
            onEdit("editExclusions", event.nativeEvent);
            dispatch({ type: "addExclusion", date: dateInput });
            setDateInput("");
          }}
        >
          Exclude
        </Button>
      </div>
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
    </section>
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
