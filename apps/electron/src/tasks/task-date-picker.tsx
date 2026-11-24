import { Button } from "@ui-sdk/react/button";
import { DateInput } from "@ui-sdk/react/date-input";
import {
  CalendarDay,
  CalendarGrid,
  CalendarHeading,
  CalendarNext,
  CalendarPrevious,
  CalendarWeekday,
  CalendarWeekdays,
  CalendarWeeks,
  DatePicker,
  DatePickerContent,
  DatePickerTrigger,
} from "@ui-sdk/react/date-picker";
import { TimeInput } from "@ui-sdk/react/time-input";
import { useId, useState } from "react";
import { Icon } from "../shell/icons.tsx";
import { COMMON_TIME_ZONES } from "./series-dialog-state.ts";
import {
  applyDatePreset,
  type DatePreset,
  dateInputValue,
  dateTimeFromInputs,
  localTimeZone,
  sameTaskTime,
  type TaskTime,
  timeInputValue,
} from "./task-editor-dates-state.ts";
import { TaskTimeValue } from "./task-time-value.tsx";
import "./task-date-picker.css";

const quickPresets: ReadonlyArray<{
  readonly preset: Exclude<DatePreset, "clear">;
  readonly label: string;
}> = [
  { preset: "today", label: "Today" },
  { preset: "tomorrow", label: "Tomorrow" },
  { preset: "next_week", label: "Next week" },
];

export function TaskDatePicker({
  label,
  ariaLabel,
  value,
  locked,
  today,
  allowClear = true,
  allowTime = true,
  allowFloatingZone = false,
  triggerClassName,
  triggerIcon = false,
  placeholder = "Choose date",
  align = "start",
  onChange,
  onTimeZoneChange,
  onOpen,
}: {
  readonly label: string;
  readonly ariaLabel?: string;
  readonly value: TaskTime;
  readonly locked: boolean;
  readonly today?: string;
  readonly allowClear?: boolean;
  readonly allowTime?: boolean;
  readonly allowFloatingZone?: boolean;
  readonly triggerClassName?: string;
  readonly triggerIcon?: boolean;
  readonly placeholder?: string;
  readonly align?: "start" | "center" | "end";
  readonly onChange: (next: TaskTime, event: Event | undefined) => void;
  readonly onTimeZoneChange?: (zone: string, event: Event | undefined) => void;
  readonly onOpen?: (event: Event | undefined) => void;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();
  const [lastProp, setLastProp] = useState<TaskTime>(value);
  const zoneId = useId();

  if (!sameTaskTime(value, lastProp)) {
    setLastProp(value);
    setError(undefined);
  }

  const effectiveToday = today ?? new Date().toLocaleDateString("en-CA");
  const dateStr = dateInputValue(value);
  const hasTime = allowTime && value?.kind === "instant";
  const timeStr = timeInputValue(value);
  const effectiveZone =
    value?.kind === "instant" ? value.time_zone : localTimeZone();
  const zones = Array.from(
    new Set([
      ...COMMON_TIME_ZONES,
      localTimeZone(),
      ...(effectiveZone ? [effectiveZone] : []),
    ]),
  );

  function commitDateAndTime(
    nextDate: string,
    nextTime: string,
    zone: string,
    event: Event | undefined,
  ): boolean {
    if (nextDate.trim() === "") {
      setError(undefined);
      onChange(null, event);
      return true;
    }
    const parsed = dateTimeFromInputs(nextDate, nextTime, zone);
    if (parsed === "invalid") {
      setError(`Enter a valid ${label.toLowerCase()} date or time.`);
      return false;
    }
    setError(undefined);
    onChange(parsed, event);
    return true;
  }

  function handleCalendarSelect(next: string | null, event: Event | undefined) {
    if (!next) {
      if (allowClear) {
        commitDateAndTime("", "", effectiveZone, event);
        setOpen(false);
      }
      return;
    }
    if (hasTime) {
      commitDateAndTime(next, timeStr, effectiveZone, event);
    } else if (commitDateAndTime(next, "", effectiveZone, event)) {
      setOpen(false);
    }
  }

  function choosePreset(preset: Exclude<DatePreset, "clear">, event: Event) {
    const applied = applyDatePreset(preset, effectiveToday);
    if (!applied || applied.kind !== "date") return;
    if (hasTime) {
      commitDateAndTime(applied.date, timeStr, effectiveZone, event);
    } else if (commitDateAndTime(applied.date, "", effectiveZone, event)) {
      setOpen(false);
    }
  }

  const classes = ["task-date-trigger", triggerClassName]
    .filter(Boolean)
    .join(" ");

  return (
    <DatePicker
      mode="single"
      value={dateStr || null}
      disabled={locked}
      today={effectiveToday}
      timeZone={effectiveZone}
      closeOnSelect={false}
      weekdayFormat="short"
      open={open}
      onOpenChange={(next, details) => {
        if (locked && next) return;
        setOpen(next);
        if (next) {
          setError(undefined);
          onOpen?.(details?.event);
        }
      }}
      onValueChange={(next, details) => {
        if (Array.isArray(next) || (next !== null && typeof next !== "string"))
          return;
        handleCalendarSelect(next, details?.event);
      }}
    >
      <DatePickerTrigger
        type="button"
        className={classes}
        aria-label={ariaLabel ?? `${label} date`}
        disabled={locked}
        data-empty={value === null ? "" : undefined}
      >
        {triggerIcon && <Icon name="calendarDays" />}
        <span>
          {value ? (
            <TaskTimeValue value={value} />
          ) : (
            <span className="task-date-placeholder">{placeholder}</span>
          )}
        </span>
      </DatePickerTrigger>
      <DatePickerContent
        className="task-date-popover"
        align={align}
        sideOffset={6}
        collisionPadding={12}
      >
        <fieldset className="task-date-presets" aria-label="Quick dates">
          {quickPresets.map(({ preset, label: presetLabel }) => (
            <Button
              key={preset}
              type="button"
              className="task-date-preset"
              disabled={locked}
              onClick={(event) => choosePreset(preset, event.nativeEvent)}
            >
              {presetLabel}
            </Button>
          ))}
        </fieldset>
        <div className="task-cal-header">
          <CalendarPrevious aria-label="Previous month">
            <Icon name="chevronLeft" />
          </CalendarPrevious>
          <CalendarHeading />
          <CalendarNext aria-label="Next month">
            <Icon name="chevronRight" />
          </CalendarNext>
        </div>
        <CalendarGrid>
          <CalendarWeekdays>
            {(index) => <CalendarWeekday index={index} />}
          </CalendarWeekdays>
          <CalendarWeeks>
            {(cell) => <CalendarDay value={cell.date} />}
          </CalendarWeeks>
        </CalendarGrid>
        <div className="task-date-inputs-group">
          <div className="task-date-input-row">
            <span className="task-date-field-label">Date</span>
            <DateInput
              aria-label={`${label} date input`}
              value={dateStr || null}
              disabled={locked}
              onValueChange={(next, details) => {
                if (next === null) {
                  if (allowClear)
                    commitDateAndTime("", "", effectiveZone, details.event);
                  return;
                }
                if (typeof next === "string") {
                  commitDateAndTime(
                    next,
                    hasTime ? timeStr : "",
                    effectiveZone,
                    details.event,
                  );
                }
              }}
            />
          </div>
          {allowTime && !hasTime && (
            <div className="task-date-time-actions">
              <Button
                type="button"
                className="task-date-add-time"
                disabled={locked}
                onClick={(event) => {
                  const targetDate = dateStr || effectiveToday;
                  commitDateAndTime(
                    targetDate,
                    "09:00",
                    effectiveZone,
                    event.nativeEvent,
                  );
                }}
              >
                + Add time
              </Button>
            </div>
          )}
          {allowTime && hasTime && (
            <>
              <div className="task-date-input-row">
                <span className="task-date-field-label">Time</span>
                <div className="task-date-time-controls">
                  <TimeInput
                    aria-label={`${label} time`}
                    value={timeStr}
                    hourCycle={12}
                    granularity="minute"
                    disabled={locked}
                    onValueChange={(next, details) => {
                      if (typeof next !== "string") return;
                      commitDateAndTime(
                        dateStr || effectiveToday,
                        next.slice(0, 5),
                        effectiveZone,
                        details.event,
                      );
                    }}
                  />
                  <Button
                    type="button"
                    className="task-date-remove-time"
                    aria-label={`Remove ${label.toLowerCase()} time`}
                    disabled={locked}
                    onClick={(event) =>
                      commitDateAndTime(
                        dateStr || effectiveToday,
                        "",
                        effectiveZone,
                        event.nativeEvent,
                      )
                    }
                  >
                    <Icon name="close" />
                  </Button>
                </div>
              </div>
              <div className="task-date-input-row">
                <label className="task-date-field-label" htmlFor={zoneId}>
                  Time zone
                </label>
                <span className="task-date-zone-wrap">
                  <select
                    id={zoneId}
                    aria-label={`${label} time zone`}
                    className="task-date-zone-select"
                    value={effectiveZone}
                    disabled={locked}
                    onChange={(event) => {
                      const nextZone = event.currentTarget.value;
                      onTimeZoneChange?.(nextZone, event.nativeEvent);
                      if (nextZone === "" && allowFloatingZone) {
                        commitDateAndTime(
                          dateStr || effectiveToday,
                          "",
                          effectiveZone,
                          event.nativeEvent,
                        );
                        return;
                      }
                      commitDateAndTime(
                        dateStr || effectiveToday,
                        timeStr,
                        nextZone,
                        event.nativeEvent,
                      );
                    }}
                  >
                    {allowFloatingZone && (
                      <option value="">Floating (date only)</option>
                    )}
                    {zones.map((zoneOption) => (
                      <option key={zoneOption} value={zoneOption}>
                        {zoneOption}
                      </option>
                    ))}
                  </select>
                  <Icon name="chevronDown" />
                </span>
              </div>
            </>
          )}
        </div>
        {error && (
          <p className="task-date-error" role="alert">
            {error}
          </p>
        )}
        <div className="task-date-popover-foot">
          {allowClear && value !== null ? (
            <Button
              type="button"
              className="task-date-clear"
              disabled={locked}
              onClick={(event) => {
                onChange(null, event.nativeEvent);
                setOpen(false);
              }}
            >
              Clear date
            </Button>
          ) : (
            <span />
          )}
          <Button
            type="button"
            className="task-date-done"
            data-variant="solid"
            onClick={() => setOpen(false)}
          >
            Done
          </Button>
        </div>
      </DatePickerContent>
    </DatePicker>
  );
}

export function CalendarDatePopover({
  label,
  buttonLabel,
  today,
  disabled,
  onPick,
}: {
  readonly label: string;
  readonly buttonLabel: string;
  readonly today?: string;
  readonly disabled: boolean;
  readonly onPick: (isoDate: string, event: Event | undefined) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <DatePicker
      mode="single"
      value={null}
      disabled={disabled}
      today={today ?? new Date().toLocaleDateString("en-CA")}
      closeOnSelect
      weekdayFormat="short"
      open={open}
      onOpenChange={(next) => {
        if (disabled && next) return;
        setOpen(next);
      }}
      onValueChange={(next, details) => {
        if (typeof next !== "string") return;
        onPick(next, details?.event);
        setOpen(false);
      }}
    >
      <DatePickerTrigger
        type="button"
        className="task-date-calendar-add"
        aria-label={label}
        disabled={disabled}
      >
        <Icon name="calendarDays" />
        <span>{buttonLabel}</span>
      </DatePickerTrigger>
      <DatePickerContent
        className="task-date-popover"
        align="start"
        sideOffset={6}
        collisionPadding={12}
      >
        <div className="task-cal-header">
          <CalendarPrevious aria-label="Previous month">
            <Icon name="chevronLeft" />
          </CalendarPrevious>
          <CalendarHeading />
          <CalendarNext aria-label="Next month">
            <Icon name="chevronRight" />
          </CalendarNext>
        </div>
        <CalendarGrid>
          <CalendarWeekdays>
            {(index) => <CalendarWeekday index={index} />}
          </CalendarWeekdays>
          <CalendarWeeks>
            {(cell) => <CalendarDay value={cell.date} />}
          </CalendarWeeks>
        </CalendarGrid>
      </DatePickerContent>
    </DatePicker>
  );
}
