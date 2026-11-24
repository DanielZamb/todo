import { Button } from "@ui-sdk/react/button";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@ui-sdk/react/popover";
import { useState } from "react";
import { Icon } from "../shell/icons.tsx";
import type { Task, TaskDraft } from "./commands.ts";
import {
  applyDatePreset,
  type DateFieldKey,
  type DatePreset,
  dateInputValue,
  dateTimeFromInputs,
  localTimeZone,
  sameTaskTime,
  timeInputValue,
} from "./task-editor-dates-state.ts";
import { TaskTimeValue } from "./task-time-value.tsx";
import "./task-editor-controls.css";

const presetOptions: ReadonlyArray<{
  readonly preset: DatePreset;
  readonly label: string;
}> = [
  { preset: "today", label: "Today" },
  { preset: "tomorrow", label: "Tomorrow" },
  { preset: "next_week", label: "Next week" },
  { preset: "clear", label: "Clear" },
];

export function TaskDateField({
  fieldKey,
  label,
  value,
  locked,
  today,
  datesDirty = false,
  onEdit,
  onDateChooser,
  onSaveDates,
}: {
  readonly fieldKey: DateFieldKey;
  readonly label: string;
  readonly value: Task["due_at"];
  readonly locked: boolean;
  readonly today?: string;
  readonly datesDirty?: boolean;
  readonly onEdit: <Key extends DateFieldKey>(
    key: Key,
    next: TaskDraft[Key],
    event: Event | undefined,
  ) => void;
  readonly onDateChooser?: (event: Event | undefined) => void;
  readonly onSaveDates?: (event: Event) => void;
}) {
  const [dateText, setDateText] = useState(() => dateInputValue(value));
  const [timeText, setTimeText] = useState(() => timeInputValue(value));
  const [lastProp, setLastProp] = useState<Task["due_at"]>(value);
  const [chooserOpen, setChooserOpen] = useState(false);
  const [error, setError] = useState<string>();

  if (!sameTaskTime(value, lastProp)) {
    setLastProp(value);
    setDateText(dateInputValue(value));
    setTimeText(timeInputValue(value));
    setError(undefined);
  }

  const effectiveToday = today ?? new Date().toLocaleDateString("en-CA");
  const effectiveZone =
    value?.kind === "instant" ? value.time_zone : localTimeZone();

  function commitInputs(
    nextDate: string,
    nextTime: string,
    event: Event | undefined,
  ) {
    setDateText(nextDate);
    setTimeText(nextTime);
    if (nextDate.trim() === "") {
      setTimeText("");
      setError(undefined);
      onEdit(fieldKey, null, event);
      return;
    }
    const parsed = dateTimeFromInputs(nextDate, nextTime, effectiveZone);
    if (parsed === "invalid") {
      setError(`Enter a valid ${label.toLowerCase()} date or time.`);
      return;
    }
    setError(undefined);
    onEdit(fieldKey, parsed, event);
  }

  function choosePreset(preset: DatePreset, event: Event) {
    const next = applyDatePreset(preset, effectiveToday);
    setError(undefined);
    setDateText(dateInputValue(next));
    setTimeText(timeInputValue(next));
    setChooserOpen(false);
    onEdit(fieldKey, next, event);
  }

  return (
    <div className="task-edit-dates" data-date-field={fieldKey}>
      <div className="task-edit-dates-value">
        <TaskTimeValue value={value} />
        <Popover
          open={chooserOpen}
          onOpenChange={(next, details) => {
            setChooserOpen(next);
            if (next) onDateChooser?.(details?.event);
          }}
        >
          <PopoverTrigger
            className="task-edit-btn"
            aria-label={`Choose ${label} date`}
            disabled={locked}
          >
            <Icon name="calendarDays" />
            Choose
          </PopoverTrigger>
          <PopoverContent
            className="task-date-popover"
            align="end"
            sideOffset={6}
            collisionPadding={12}
          >
            <PopoverTitle className="task-date-popover-title">
              Choose {label}
            </PopoverTitle>
            <div className="task-date-presets">
              {presetOptions.map(({ preset, label: presetLabel }) => (
                <Button
                  key={preset}
                  type="button"
                  className="task-edit-btn"
                  disabled={locked}
                  onClick={(event) => choosePreset(preset, event.nativeEvent)}
                >
                  {presetLabel}
                </Button>
              ))}
            </div>
          </PopoverContent>
        </Popover>
      </div>
      <div className="task-edit-dates-inputs">
        <input
          type="date"
          className="task-edit-control"
          aria-label={`${label} date`}
          value={dateText}
          disabled={locked}
          onChange={(event) =>
            commitInputs(event.currentTarget.value, timeText, event.nativeEvent)
          }
        />
        <input
          type="time"
          className="task-edit-control"
          aria-label={`${label} time`}
          value={timeText}
          disabled={locked || dateText.trim() === ""}
          onChange={(event) =>
            commitInputs(dateText, event.currentTarget.value, event.nativeEvent)
          }
        />
        {value !== null && (
          <Button
            type="button"
            className="task-edit-btn"
            disabled={locked}
            onClick={(event) => commitInputs("", "", event.nativeEvent)}
          >
            Clear
          </Button>
        )}
      </div>
      {error && (
        <p className="task-edit-error" role="alert">
          {error}
        </p>
      )}
      {fieldKey === "scheduled_at" && onSaveDates && (
        <div className="task-edit-row">
          <Button
            type="button"
            className="task-edit-btn"
            data-testid="task-editor-save-dates"
            disabled={locked || !datesDirty}
            onClick={(event) => onSaveDates(event.nativeEvent)}
          >
            Save dates
          </Button>
        </div>
      )}
    </div>
  );
}
