import { DateTime, Option, Result, Schema } from "effect";
import { TaskPriority } from "./entities/task.ts";
import { CalendarDate, TaskTime, TimeZoneId } from "./entities/time.ts";
import { InstantInput } from "./task-input/limits.ts";

export const QuickAddInput = Schema.Struct({
  text: Schema.NonEmptyString.check(Schema.isMaxLength(2_000)),
  now: InstantInput,
  time_zone: TimeZoneId.check(Schema.isMaxLength(64)),
});
export type QuickAddInput = typeof QuickAddInput.Type;

export const QuickAddDraft = Schema.Struct({
  title: Schema.NonEmptyString,
  due_at: Schema.NullOr(TaskTime),
  scheduled_at: Schema.NullOr(TaskTime),
  priority: TaskPriority,
  tags: Schema.Array(Schema.NonEmptyString),
  project: Schema.NullOr(Schema.NonEmptyString),
});
export type QuickAddDraft = typeof QuickAddDraft.Type;

const weekdays = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const dateWord =
  /^(today|tomorrow|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|\d{4}-\d{2}-\d{2})$/i;
const clockWord = /^(\d+)(?::(\d+))?(am|pm)$/i;
const readPriority = Schema.decodeUnknownOption(TaskPriority);
const readTime = Schema.decodeUnknownSync(TaskTime);
const isDate = Schema.is(CalendarDate);

class QuickAddError extends Error {}

function dateFor(word: string, today: DateTime.Utc) {
  if (/^\d/u.test(word)) {
    if (!isDate(word))
      throw new QuickAddError("RangeError: invalid date string");
    return DateTime.makeUnsafe(word);
  }
  switch (word) {
    case "today":
      return today;
    case "tomorrow":
      return DateTime.add(today, { days: 1 });
    default: {
      const weekday = weekdays.indexOf(word.slice(0, 3));
      const days = (weekday - DateTime.toParts(today).weekDay + 7) % 7 || 7;
      return DateTime.add(today, { days });
    }
  }
}

function readClock(
  date: DateTime.Utc,
  clock: RegExpExecArray,
  timeZone: TimeZoneId,
): TaskTime {
  const hour = Number(clock[1]);
  if (hour < 1 || hour > 12)
    throw new QuickAddError("Hour must be between 1 and 12");
  const minute = Number(clock[2] ?? 0);
  if (minute > 59) throw new QuickAddError("Minute must be between 0 and 59");
  const local = DateTime.setPartsUtc(date, {
    hour: (hour % 12) + (clock[3]?.toLowerCase() === "pm" ? 12 : 0),
    minute,
  });
  const options = { timeZone, adjustForTimeZone: true };
  const zoned = DateTime.makeZoned(local, {
    ...options,
    disambiguation: "reject",
  });
  if (Option.isNone(zoned)) {
    const earlier = DateTime.makeZonedUnsafe(local, {
      ...options,
      disambiguation: "earlier",
    });
    // A fold keeps the wall time under the earlier offset. A gap shifts it.
    throw new QuickAddError(
      DateTime.toDate(earlier).getTime() === local.epochMilliseconds
        ? "RangeError: ambiguous instant: use a 'disambiguation' option to resolve"
        : "RangeError: nonexistent instant: local time does not exist in this time zone (DST gap)",
    );
  }
  return readTime({
    kind: "instant",
    utc: DateTime.formatIso(zoned.value).replace(/\.000Z$/u, "Z"),
    time_zone: timeZone,
  });
}

function parseDraft({ text, now, time_zone }: QuickAddInput): QuickAddDraft {
  if (/\.\d{10}/u.test(now))
    throw new QuickAddError(
      `RangeError: '${now}' is not a valid Temporal.Instant string`,
    );
  const local = DateTime.makeZonedUnsafe(now, { timeZone: time_zone });
  const today = DateTime.makeUnsafe(DateTime.formatIsoDate(local));
  const tokens = Array.from(
    text.matchAll(/([#@])(?:"([^"]*)"|'([^']*)')|"([^"]*)"|'([^']*)'|(\S+)/gu),
    ([, marker, doubleName, singleName, doubleTitle, singleTitle, bare]) => ({
      word:
        marker === undefined
          ? (doubleTitle ?? singleTitle ?? bare ?? "")
          : `${marker}${doubleName ?? singleName ?? ""}`,
      literal: doubleTitle !== undefined || singleTitle !== undefined,
    }),
  );
  const title: string[] = [];
  const tags = new Set<string>();
  let priority: TaskPriority | undefined;
  let project: string | null = null;
  let due_at: TaskTime | null = null;
  let scheduled_at: TaskTime | null = null;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (!token) continue;
    const { word, literal } = token;
    if (literal) {
      title.push(word);
      continue;
    }
    const parsedPriority = readPriority(word.toUpperCase());
    if (Option.isSome(parsedPriority)) {
      if (priority !== undefined) throw new QuickAddError("Use one priority");
      priority = parsedPriority.value;
      continue;
    }
    if (word.startsWith("#") && word.length > 1) {
      tags.add(word.slice(1).toLowerCase());
      continue;
    }
    if (word.startsWith("@") && word.length > 1) {
      if (project !== null) throw new QuickAddError("Use one Project");
      project = word.slice(1);
      continue;
    }

    const prefix = /^(due|scheduled):(.+)$/i.exec(word);
    const next = tokens[i + 1];
    const separated =
      /^(due|scheduled):?$/i.test(word) &&
      next &&
      !next.literal &&
      dateWord.test(next.word);
    const date = prefix?.[2] ?? (separated ? next.word : word);
    if (!dateWord.test(date)) {
      title.push(word);
      continue;
    }
    const target = prefix?.[1] ?? (separated ? word.replace(/:$/u, "") : "due");
    if (separated) i++;

    const day = dateFor(date.toLowerCase(), today);
    let time = readTime({ kind: "date", date: DateTime.formatIsoDate(day) });
    const nextClock = tokens[i + 1];
    const clock =
      nextClock && !nextClock.literal ? clockWord.exec(nextClock.word) : null;
    if (clock) {
      time = readClock(day, clock, time_zone);
      i++;
    }
    if (target.toLowerCase() === "scheduled") {
      if (scheduled_at !== null)
        throw new QuickAddError("Use one scheduled date");
      scheduled_at = time;
    } else {
      if (due_at !== null) throw new QuickAddError("Use one due date");
      due_at = time;
    }
  }
  const titleText = title.join(" ").trim();
  if (titleText === "")
    throw new QuickAddError(
      "Add a title. Dates, p1-p4, #tags and @project are not part of it.",
    );
  return {
    title: titleText,
    due_at,
    scheduled_at,
    priority: priority ?? "P3",
    tags: [...tags].sort(),
    project,
  };
}

export const parseQuickAdd = (input: QuickAddInput) =>
  Result.try({
    try: () => parseDraft(input),
    catch: (error) =>
      error instanceof QuickAddError ? error.message : String(error),
  });
