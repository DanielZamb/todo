import {
  nextOccurrenceTime,
  type Recurrence,
  type TaskTime,
} from "@todo/domain";

// What a Series rule means over time, drawn from its real Occurrences: the rule
// draft behind the pattern cards, the glyph on each card, and the Rhythm panel
// (the sentence, the two counts, the twelve-week grid or twelve month ribbons,
// and the next five dates). Candidate 16's recurrence.ts:55-90 and
// recurrence-rhythm.tsx:74-93 and 225-295 are the source; the Occurrences come
// from the domain's engine, so the renderer carries no Temporal code.

export const weekdays = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;
export type Weekday = (typeof weekdays)[number];
export const weekdayNames: Record<Weekday, string> = {
  MO: "Mon",
  TU: "Tue",
  WE: "Wed",
  TH: "Thu",
  FR: "Fri",
  SA: "Sat",
  SU: "Sun",
};

export type SeriesPreset =
  | "daily"
  | "weekdays"
  | "weekly"
  | "monthly-date"
  | "monthly-position"
  | "custom";
export const presetNames: Record<SeriesPreset, string> = {
  daily: "Daily",
  weekdays: "Weekdays",
  weekly: "Weekly on chosen days",
  "monthly-date": "Monthly by date",
  "monthly-position": "Monthly by position",
  custom: "Custom rule",
};
export const editablePresets = [
  "daily",
  "weekdays",
  "weekly",
  "monthly-date",
  "monthly-position",
] as const satisfies readonly SeriesPreset[];

export type Position = 1 | 2 | 3 | 4 | -1;
export type RuleDraft = {
  preset: SeriesPreset;
  days: readonly Weekday[];
  day: number;
  position: Position;
  weekday: Weekday;
};
export const defaultRuleDraft: RuleDraft = {
  preset: "daily",
  days: ["MO"],
  day: 1,
  position: 1,
  weekday: "MO",
};

export function ruleText(draft: RuleDraft): string {
  switch (draft.preset) {
    case "daily":
      return "FREQ=DAILY";
    case "weekdays":
      return "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR";
    case "weekly":
      return `FREQ=WEEKLY;BYDAY=${weekdays.filter((day) => draft.days.includes(day)).join(",")}`;
    case "monthly-date":
      return `FREQ=MONTHLY;BYMONTHDAY=${draft.day}`;
    case "monthly-position":
      return `FREQ=MONTHLY;BYDAY=${draft.position}${draft.weekday}`;
    case "custom":
      return "";
  }
}

const day = "(MO|TU|WE|TH|FR|SA|SU)";
const weeklyRule = new RegExp(`^FREQ=WEEKLY;BYDAY=(${day}(?:,${day})*)$`, "u");
const monthDateRule = /^FREQ=MONTHLY;BYMONTHDAY=([1-9]|[12]\d|3[01])$/u;
const monthPositionRule = new RegExp(
  `^FREQ=MONTHLY;BYDAY=(-1|[1-4])${day}$`,
  "u",
);
const isWeekday = (value: string | undefined): value is Weekday =>
  weekdays.some((weekday) => weekday === value);

// Anything the five presets do not write, such as COUNT, UNTIL or INTERVAL, is a
// custom rule: it is preserved and shown, never edited (c15 and c16).
export function ruleDraft(rrule: string): RuleDraft {
  if (rrule === "FREQ=DAILY") return defaultRuleDraft;
  if (rrule === "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR")
    return { ...defaultRuleDraft, preset: "weekdays" };
  const weekly = weeklyRule.exec(rrule);
  if (weekly)
    return {
      ...defaultRuleDraft,
      preset: "weekly",
      days: weekdays.filter((weekday) =>
        weekly[1]?.split(",").includes(weekday),
      ),
    };
  const date = monthDateRule.exec(rrule);
  if (date)
    return {
      ...defaultRuleDraft,
      preset: "monthly-date",
      day: Number(date[1]),
    };
  const position = monthPositionRule.exec(rrule);
  if (position && isWeekday(position[2]))
    return {
      ...defaultRuleDraft,
      preset: "monthly-position",
      position: Number(position[1]) as Position,
      weekday: position[2],
    };
  return { ...defaultRuleDraft, preset: "custom" };
}

// Days of the week for the weekly presets, the four weeks of one month for the
// monthly ones, lit where the rule falls.
export function glyphSlots(
  preset: SeriesPreset,
  draft: RuleDraft,
): readonly boolean[] {
  const monthly = preset.startsWith("monthly");
  return Array.from({ length: monthly ? 28 : 7 }, (_, slot) => {
    switch (preset) {
      case "daily":
        return true;
      case "weekdays":
        return slot < 5;
      case "weekly":
        return draft.days.includes(weekdays[slot] ?? "MO");
      case "monthly-date":
        return slot === Math.min(draft.day, 28) - 1;
      case "monthly-position": {
        const week = draft.position === -1 ? 3 : draft.position - 1;
        return slot === week * 7 + weekdays.indexOf(draft.weekday);
      }
      default:
        return slot % 3 === 0;
    }
  });
}

const dayMs = 86_400_000;
const utcDay = (date: string) => Date.parse(`${date}T00:00:00Z`);
const iso = (time: number) => new Date(time).toISOString().slice(0, 10);
const weekdayOf = (time: number) => (new Date(time).getUTCDay() + 6) % 7;

// The calendar date a time falls on, in its own time zone (YYYY-MM-DD).
export function calendarDateOf(time: TaskTime): string {
  if (time.kind === "date") return time.date;
  const part = new Map(
    new Intl.DateTimeFormat("en-US", {
      timeZone: time.time_zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(new Date(time.utc))
      .map(({ type, value }) => [type, value]),
  );
  return `${part.get("year")}-${part.get("month")}-${part.get("day")}`;
}

// Occurrence dates from the start up to `until`, from the shared RFC 5545 engine.
export function upcomingDates(
  recurrence: Recurrence | null,
  until: number,
  limit = 400,
): readonly string[] {
  if (!recurrence) return [];
  const dates: string[] = [];
  try {
    let after: TaskTime | null = null;
    for (let index = 0; index < limit; index++) {
      const next: TaskTime | null = nextOccurrenceTime(recurrence, after);
      if (!next) break;
      const date = calendarDateOf(next);
      if (utcDay(date) > until) break;
      dates.push(date);
      after = next;
    }
  } catch {
    return [];
  }
  return dates;
}

const shortDate = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
const monthName = (year: number, month: number) =>
  new Date(Date.UTC(year, month, 1)).toLocaleDateString("en-US", {
    month: "short",
    timeZone: "UTC",
  });
const gapText = (days: number) =>
  days === 1
    ? "next day"
    : days % 7 === 0 && days < 28
      ? `+${days / 7}w`
      : `+${days}d`;
const ordinal = (value: number) =>
  `${value}${
    value % 100 >= 11 && value % 100 <= 13
      ? "th"
      : (["th", "st", "nd", "rd"][value % 10] ?? "th")
  }`;
const positions: Record<Position, string> = {
  1: "first",
  2: "second",
  3: "third",
  4: "fourth",
  [-1]: "last",
};

function meaning(draft: RuleDraft, dates: readonly string[]) {
  const weekdaysHit = new Set(dates.map((date) => weekdayOf(utcDay(date))));
  switch (draft.preset) {
    case "daily":
      return "Every day, weekends included.";
    case "weekdays":
      return "Monday to Friday. Weekends stay free.";
    case "weekly":
      return weekdaysHit.size === 0
        ? "Pick at least one day."
        : `${weekdaysHit.size} day${weekdaysHit.size === 1 ? "" : "s"} a week, ${7 - weekdaysHit.size} free.`;
    case "monthly-date":
      return draft.day > 28
        ? `The ${ordinal(draft.day)} of each month, when the month has one.`
        : `The ${ordinal(draft.day)} of each month.`;
    case "monthly-position":
      return `The ${positions[draft.position]} ${weekdayNames[draft.weekday]} of each month. The date moves.`;
    case "custom":
      return "A custom rule, shown as it falls.";
  }
}

export type WeekCell = {
  date: string;
  hit: boolean;
  start: boolean;
  today: boolean;
  before: boolean;
};
// Weeks as columns, days as rows: how dense the rhythm is.
export type WeekColumn = {
  month: string;
  days: readonly WeekCell[];
};
export type MonthCell = {
  day: number;
  missing: boolean;
  hit: boolean;
  weekend: boolean;
  before: boolean;
};
// One ribbon per month: where in the month it lands, or that it skips.
export type MonthRibbon = {
  month: string;
  skipped: boolean;
  cells: readonly MonthCell[];
  label: string;
};
export type NextOccurrence = {
  date: string;
  label: string;
  gap: string | null;
};
type Stats = {
  totalLabel: "In 12 weeks" | "In 12 months";
  total: number;
  secondaryLabel: "A week" | "Months skipped";
  secondary: string;
  warn: boolean;
};

export type Rhythm =
  | { kind: "empty"; meaning: string }
  | ({
      kind: "weeks";
      meaning: string;
      columns: readonly WeekColumn[];
      next: readonly NextOccurrence[];
    } & Stats)
  | ({
      kind: "months";
      meaning: string;
      ribbons: readonly MonthRibbon[];
      next: readonly NextOccurrence[];
    } & Stats);

const weeks = 12;
const months = 12;

function nextFive(dates: readonly string[]): readonly NextOccurrence[] {
  return dates.slice(0, 5).map((date, index) => {
    const previous = dates[index - 1];
    return {
      date,
      label: shortDate(date),
      gap:
        previous === undefined
          ? null
          : gapText(Math.round((utcDay(date) - utcDay(previous)) / dayMs)),
    };
  });
}

function weekColumns(
  start: number,
  dates: readonly string[],
  today: string,
): readonly WeekColumn[] {
  const hits = new Set(dates);
  const first = start - weekdayOf(start) * dayMs;
  const dayLists = Array.from({ length: weeks }, (_, week) =>
    Array.from({ length: 7 }, (_, offset) =>
      iso(first + (week * 7 + offset) * dayMs),
    ),
  );
  return dayLists.map((list, index) => {
    const month = new Date(`${list[0]}T00:00:00Z`).getUTCMonth();
    const previous =
      index > 0
        ? new Date(`${dayLists[index - 1]?.[0]}T00:00:00Z`).getUTCMonth()
        : -1;
    return {
      month:
        month === previous
          ? ""
          : monthName(new Date(`${list[0]}T00:00:00Z`).getUTCFullYear(), month),
      days: list.map((date) => ({
        date,
        hit: hits.has(date),
        start: date === iso(start),
        today: date === today,
        before: utcDay(date) < start,
      })),
    };
  });
}

function monthRibbons(
  start: number,
  dates: readonly string[],
): readonly MonthRibbon[] {
  const origin = new Date(start);
  return Array.from({ length: months }, (_, offset) => {
    const year =
      origin.getUTCFullYear() +
      Math.floor((origin.getUTCMonth() + offset) / 12);
    const month = (origin.getUTCMonth() + offset) % 12;
    const length = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const prefix = `${year}-${String(month + 1).padStart(2, "0")}-`;
    const hits = new Set(
      dates
        .filter((date) => date.startsWith(prefix))
        .map((date) => Number(date.slice(8))),
    );
    const skipped = hits.size === 0;
    return {
      month: monthName(year, month),
      skipped,
      label: skipped ? "skips" : [...hits].join(", "),
      cells: Array.from({ length: 31 }, (_, index) => {
        const value = index + 1;
        const time = Date.UTC(year, month, value);
        return {
          day: value,
          missing: value > length,
          hit: hits.has(value),
          weekend: value <= length && weekdayOf(time) > 4,
          before: time < start,
        };
      }),
    };
  });
}

// `recurrence` is null while the draft is not a valid rule (no day chosen, no
// start). `today` is the calendar day the grid marks, as YYYY-MM-DD.
export function rhythmOf(
  recurrence: Recurrence | null,
  draft: RuleDraft,
  today: string,
): Rhythm {
  if (recurrence === null)
    return {
      kind: "empty",
      meaning:
        draft.preset === "weekly"
          ? "Pick at least one day to see the rhythm."
          : "Choose a start date to see the rhythm.",
    };
  const start = utcDay(calendarDateOf(recurrence.dtstart));
  const monthly =
    draft.preset.startsWith("monthly") ||
    /FREQ=(MONTHLY|YEARLY)/u.test(recurrence.rrule);
  const origin = new Date(start);
  const until = monthly
    ? Date.UTC(origin.getUTCFullYear(), origin.getUTCMonth() + months, 0)
    : start - weekdayOf(start) * dayMs + weeks * 7 * dayMs - dayMs;
  const dates = upcomingDates(recurrence, until);
  const next = nextFive(dates);
  if (monthly) {
    const skipped =
      months - new Set(dates.map((date) => date.slice(0, 7))).size;
    return {
      kind: "months",
      meaning: meaning(draft, dates),
      totalLabel: "In 12 months",
      total: dates.length,
      secondaryLabel: "Months skipped",
      secondary: String(skipped),
      warn: skipped > 0,
      ribbons: monthRibbons(start, dates),
      next,
    };
  }
  const firstFullWeek = iso(start - weekdayOf(start) * dayMs + 7 * dayMs);
  const perWeek = (
    dates.filter((date) => date >= firstFullWeek).length /
    (weeks - 1)
  )
    .toFixed(1)
    .replace(/\.0$/u, "");
  return {
    kind: "weeks",
    meaning: meaning(draft, dates),
    totalLabel: "In 12 weeks",
    total: dates.length,
    secondaryLabel: "A week",
    secondary: perWeek,
    warn: false,
    columns: weekColumns(start, dates, today),
    next,
  };
}

// The same time of day, in the same zone, on another calendar date. A date-only
// start simply takes the date. The zone's offset on that day is found from the
// zone's own clock, so a start that crosses a daylight-saving change keeps its
// local time.
export function startOnDate(start: TaskTime, date: string): TaskTime {
  if (start.kind === "date") return { ...start, date } as TaskTime;
  const wall = (ms: number) => {
    const part = new Map(
      new Intl.DateTimeFormat("en-US", {
        timeZone: start.time_zone,
        hourCycle: "h23",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
        .formatToParts(new Date(ms))
        .map(({ type, value }) => [type, value]),
    );
    return Date.UTC(
      Number(part.get("year")),
      Number(part.get("month")) - 1,
      Number(part.get("day")),
      Number(part.get("hour")),
      Number(part.get("minute")),
      Number(part.get("second")),
    );
  };
  const original = Date.parse(start.utc);
  const timeOfDay =
    wall(original) - Date.parse(`${calendarDateOf(start)}T00:00:00Z`);
  const target = Date.parse(`${date}T00:00:00Z`) + timeOfDay;
  let utc = target;
  for (let pass = 0; pass < 2; pass++) utc = target - (wall(utc) - utc);
  return {
    ...start,
    utc: new Date(utc).toISOString().replace(".000Z", "Z"),
  } as TaskTime;
}
