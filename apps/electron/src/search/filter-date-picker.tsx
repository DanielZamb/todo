import {
  CalendarDay,
  CalendarGrid,
  CalendarHeading,
  CalendarMonthSelect,
  CalendarNext,
  CalendarPrevious,
  CalendarWeekday,
  CalendarWeekdays,
  CalendarWeeks,
  CalendarYearSelect,
  DatePicker,
  DatePickerClear,
  DatePickerContent,
  DatePickerHint,
  DatePickerInput,
  DatePickerTrigger,
} from "@ui-sdk/react/date-picker";
import { Icon } from "../shell/icons.tsx";

export function FilterDatePicker({
  label,
  value,
  today,
  disabled = false,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly today?: string;
  readonly disabled?: boolean;
  readonly onChange: (isoDate: string, event?: Event) => void;
}) {
  return (
    <div className="filter-date-picker">
      <DatePicker
        value={value || null}
        today={today}
        disabled={disabled}
        onValueChange={(next, details) => {
          onChange(typeof next === "string" ? next : "", details.event);
        }}
      >
        <div className="filter-date-picker-row">
          <DatePickerInput
            aria-label={label}
            placeholder="YYYY-MM-DD"
            className="filter-date-input"
          />
          <DatePickerClear
            type="button"
            aria-label={`Clear ${label.toLowerCase()}`}
            className="filter-date-action"
          >
            <Icon name="close" />
          </DatePickerClear>
          <DatePickerTrigger
            type="button"
            aria-label={`Choose ${label.toLowerCase()}`}
            className="filter-date-action"
          >
            <Icon name="calendarDays" />
          </DatePickerTrigger>
        </div>
        <DatePickerHint className="filter-date-hint">
          {(state) => (state.example ? `Like ${state.example}` : null)}
        </DatePickerHint>
        <DatePickerContent
          className="filter-date-popover"
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={16}
        >
          <div className="filter-calendar-head">
            <CalendarPrevious
              type="button"
              className="filter-calendar-step"
              aria-label="Previous month"
            >
              <Icon name="chevronLeft" />
            </CalendarPrevious>
            <CalendarHeading className="filter-calendar-heading" />
            <div className="filter-calendar-selects">
              <CalendarMonthSelect aria-label="Month" />
              <CalendarYearSelect aria-label="Year" />
            </div>
            <CalendarNext
              type="button"
              className="filter-calendar-step"
              aria-label="Next month"
            >
              <Icon name="chevronRight" />
            </CalendarNext>
          </div>
          <CalendarGrid className="filter-calendar-grid">
            <CalendarWeekdays>
              {(index) => <CalendarWeekday index={index} />}
            </CalendarWeekdays>
            <CalendarWeeks>
              {(cell) => <CalendarDay value={cell.date} />}
            </CalendarWeeks>
          </CalendarGrid>
        </DatePickerContent>
      </DatePicker>
    </div>
  );
}
