import {
  editablePresets,
  glyphSlots,
  type Position,
  presetNames,
  type Weekday,
  weekdayNames,
  weekdays,
} from "@todo/client-core";
import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle";
import { Icon } from "../shell/icons.tsx";
import type {
  initialSeriesDraft,
  SeriesStart,
  seriesReducer,
} from "./series-dialog-state.ts";
import { TaskDatePicker } from "./task-date-picker.tsx";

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
  today,
  disabled,
  onPick,
  onTimeZone,
}: {
  start: SeriesStart | null;
  today?: string;
  disabled: boolean;
  onPick: (start: SeriesStart) => void;
  onTimeZone?: (zone: string, event: Event | undefined) => void;
}) {
  return (
    <section>
      <h3>Starts</h3>
      <TaskDatePicker
        label="Series start"
        ariaLabel="Series start"
        value={start}
        locked={disabled}
        today={today}
        allowClear={false}
        allowTime
        allowFloatingZone
        triggerClassName="series-start"
        triggerIcon
        placeholder="Choose a start"
        align="start"
        onChange={(next) => {
          if (next) onPick(next as SeriesStart);
        }}
        onTimeZoneChange={onTimeZone}
      />
    </section>
  );
}
