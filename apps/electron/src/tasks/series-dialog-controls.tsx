import {
  calendarDateOf,
  editablePresets,
  glyphSlots,
  type Position,
  presetNames,
  startOnDate,
  type Weekday,
  weekdayNames,
  weekdays,
} from "@todo/client-core";
import {
  Calendar,
  CalendarDay,
  CalendarGrid,
  CalendarHeading,
  CalendarNext,
  CalendarPrevious,
  CalendarWeekday,
  CalendarWeekdays,
  CalendarWeeks,
} from "@ui-sdk/react/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle";
import { useState } from "react";
import { Icon } from "../shell/icons.tsx";
import type {
  initialSeriesDraft,
  SeriesStart,
  seriesReducer,
} from "./series-dialog-state.ts";
import { timeLabel } from "./task-time.ts";

const positionNames: readonly (readonly [Position, string])[] = [
  [1, "First"],
  [2, "Second"],
  [3, "Third"],
  [4, "Fourth"],
  [-1, "Last"],
];
const weekdayName = (day: Weekday) => weekdayNames[day];

export type SeriesDialogEdit =
  | "editRule"
  | "editWeekdays"
  | "editTimeZone"
  | "editExclusions"
  | "initialDependencies";

export function PresetCards({
  draft,
  custom,
  disabled,
  dispatch,
  onEdit,
}: {
  draft: ReturnType<typeof initialSeriesDraft>;
  custom: boolean;
  disabled: boolean;
  dispatch: (action: Parameters<typeof seriesReducer>[1]) => void;
  onEdit: (kind: SeriesDialogEdit, event: Event | undefined) => void;
}) {
  const presets = custom
    ? [...editablePresets, "custom" as const]
    : editablePresets;
  return (
    <section>
      <h3 id="series-repeat">Repeat</h3>
      <RadioGroup
        className="preset-cards"
        aria-labelledby="series-repeat"
        value={draft.rule.preset}
        disabled={disabled}
        onValueChange={(value, details) => {
          const preset = presets.find((name) => name === value);
          if (!preset) return;
          onEdit("editRule", details.event);
          dispatch({ type: "preset", preset });
        }}
      >
        {presets.map((preset) => (
          <Radio key={preset} value={preset}>
            <span
              className="preset-glyph"
              data-preset={preset}
              aria-hidden="true"
            >
              {glyphSlots(preset, draft.rule).map((on, slot) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: fixed calendar slots
                <i key={slot} data-on={on || undefined} />
              ))}
            </span>
            <span className="preset-name">{presetNames[preset]}</span>
          </Radio>
        ))}
      </RadioGroup>
    </section>
  );
}

export function PatternDetails({
  draft,
  disabled,
  dispatch,
  onEdit,
}: {
  draft: ReturnType<typeof initialSeriesDraft>;
  disabled: boolean;
  dispatch: (action: Parameters<typeof seriesReducer>[1]) => void;
  onEdit: (kind: SeriesDialogEdit, event: Event | undefined) => void;
}) {
  const { rule } = draft;
  if (rule.preset === "weekly")
    return (
      <fieldset>
        <legend id="series-days">Days</legend>
        <ToggleGroup
          className="weekdays"
          multiple
          aria-labelledby="series-days"
          value={[...rule.days]}
          disabled={disabled}
          onValueChange={(next, details) => {
            onEdit("editWeekdays", details.event);
            for (const day of weekdays)
              if (next.includes(day) !== rule.days.includes(day))
                dispatch({ type: "day", day, on: next.includes(day) });
          }}
        >
          {weekdays.map((day) => (
            <Toggle key={day} value={day} aria-label={weekdayName(day)}>
              {weekdayName(day).slice(0, 2)}
            </Toggle>
          ))}
        </ToggleGroup>
      </fieldset>
    );
  if (rule.preset === "monthly-date")
    return (
      <section className="series-day-of-month">
        <h3 id="series-day-of-month">Day of month</h3>
        <input
          type="number"
          min={1}
          max={31}
          aria-labelledby="series-day-of-month"
          value={rule.day}
          disabled={disabled}
          onChange={(event) => {
            onEdit("editRule", event.nativeEvent);
            dispatch({ type: "dayOfMonth", day: Number(event.target.value) });
          }}
        />
      </section>
    );
  if (rule.preset === "monthly-position")
    return (
      <div className="recurrence-position">
        <span className="recurrence-position-label">On the</span>
        <span className="series-select">
          <select
            aria-label="Position in month"
            value={rule.position}
            disabled={disabled}
            onChange={(event) => {
              onEdit("editRule", event.nativeEvent);
              dispatch({
                type: "position",
                position: Number(event.target.value) as Position,
              });
            }}
          >
            {positionNames.map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
          <Icon name="chevronDown" />
        </span>
        <span className="series-select">
          <select
            aria-label="Day of week"
            value={rule.weekday}
            disabled={disabled}
            onChange={(event) => {
              const weekday = weekdays.find(
                (day) => day === event.target.value,
              );
              if (!weekday) return;
              onEdit("editRule", event.nativeEvent);
              dispatch({ type: "weekday", weekday });
            }}
          >
            {weekdays.map((day) => (
              <option key={day} value={day}>
                {weekdayName(day)}
              </option>
            ))}
          </select>
          <Icon name="chevronDown" />
        </span>
      </div>
    );
  return null;
}

export function StartPicker({
  start,
  disabled,
  onPick,
}: {
  start: SeriesStart | null;
  disabled: boolean;
  onPick: (start: SeriesStart) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <section>
      <h3>Starts</h3>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          className="series-start"
          aria-label="Series start"
          disabled={disabled}
        >
          <Icon name="calendarDays" />
          <span>{start ? timeLabel(start) : "Choose a start"}</span>
        </PopoverTrigger>
        <PopoverContent className="series-start-calendar">
          <Calendar
            value={start ? calendarDateOf(start) : undefined}
            onValueChange={(next) => {
              if (typeof next !== "string" || !start) return;
              onPick(startOnDate(start, next) as SeriesStart);
              setOpen(false);
            }}
          >
            <CalendarPrevious aria-label="Previous month">
              <Icon name="chevronLeft" />
            </CalendarPrevious>
            <CalendarHeading />
            <CalendarNext aria-label="Next month">
              <Icon name="chevronRight" />
            </CalendarNext>
            <CalendarGrid>
              <CalendarWeekdays>
                {(index) => <CalendarWeekday index={index} />}
              </CalendarWeekdays>
              <CalendarWeeks>
                {(cell) => <CalendarDay value={cell.date} />}
              </CalendarWeeks>
            </CalendarGrid>
          </Calendar>
        </PopoverContent>
      </Popover>
    </section>
  );
}
