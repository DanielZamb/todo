import { extname, resolve } from "node:path";
import { CreateTask, EditTask, Task } from "@todo/contract";
import { DateTime, Option, Schema } from "effect";
import { Flag } from "effect/cli";
import { unavailable } from "./deferred.ts";
import { CliFailure, invalidArgs } from "./output.ts";

export const optionalString = (name: string) =>
  Flag.String(name).pipe(Flag.optional);
export const repeatedString = (name: string) =>
  Flag.String(name).pipe(Flag.atLeast(0));
export const taskOptions = {
  desc: optionalString("desc"),
  externalId: optionalString("external-id"),
  project: optionalString("project"),
  priority: optionalString("priority"),
  scheduled: optionalString("scheduled"),
  due: optionalString("due"),
  recurrence: optionalString("recurrence"),
  energy: optionalString("energy"),
  estimate: optionalString("estimate"),
  source: optionalString("source"),
  tag: repeatedString("tag"),
};

type TaskOptions = {
  readonly [K in keyof typeof taskOptions]: (typeof taskOptions)[K] extends Flag.Flag<
    infer A
  >
    ? A
    : never;
};
type Changes = (typeof EditTask.Type)["changes"];
const DueInput = EditTask.fields.changes.fields.due_at.schema;
const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const echo = (value: string) =>
  value.length > 64 ? `${value.slice(0, 64)}…` : value;

function typedTime(input: string) {
  const value = input.trim();
  if (!value) return null;
  const date = /^(\d{2})\/(\d{2})\/(\d{4})(.*)$/u.exec(value);
  const normalized = date
    ? `${date[3]}-${date[1]}-${date[2]}${date[4]}`
    : value;
  const calendar = Schema.decodeUnknownOption(DueInput)({
    kind: "date",
    date: normalized,
  });
  if (Option.isSome(calendar)) return calendar.value;
  const human = /^(\d{4}-\d{2}-\d{2}) (\d{2})(?::(\d{2}))?$/u.exec(normalized);
  const bracketed = /^(.+)\[([^[\]]+)\]$/u.exec(normalized);
  const zone = bracketed?.[2] ?? timeZone();
  if (Option.isNone(DateTime.zoneMakeNamed(zone)))
    throw invalidArgs(`unknown time zone: ${echo(zone)}`);
  const wall = human
    ? `${human[1]}T${human[2]}:${human[3] ?? "00"}:00`
    : undefined;
  const instant = bracketed?.[1] ?? normalized;
  const wallDate = wall && new Date(`${wall}Z`);
  const offsetDate =
    /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/u.test(
      instant,
    ) && new Date(instant);
  const datePart = wall ?? instant;
  const invalid = () => invalidArgs(`invalid datetime format: ${echo(value)}`);
  if (!Schema.is(DueInput)({ kind: "date", date: datePart.slice(0, 10) }))
    throw invalid();
  const stamped = wallDate || offsetDate;
  if (!stamped || !Number.isFinite(stamped.getTime())) throw invalid();
  const zoned = DateTime.makeZoned(stamped, {
    timeZone: zone,
    adjustForTimeZone: !!wall,
    disambiguation: "reject",
  });
  if (Option.isNone(zoned)) {
    if (!wall) throw invalid();
    const earlier = DateTime.makeZonedUnsafe(stamped, {
      timeZone: zone,
      adjustForTimeZone: true,
      disambiguation: "earlier",
    });
    const later = DateTime.makeZonedUnsafe(stamped, {
      timeZone: zone,
      adjustForTimeZone: true,
      disambiguation: "later",
    });
    const earlierText = DateTime.formatIsoOffset(earlier).replace(".000", "");
    const laterText = DateTime.formatIsoOffset(later).replace(".000", "");
    const day = wall.slice(0, 10);
    if (earlierText.startsWith(wall))
      throw invalidArgs(
        `${echo(value)} occurs twice in ${zone}: a daylight-saving change repeats it on ${day}. Type the one you mean: ${earlierText} (the first) or ${laterText} (the second).`,
      );
    let left = stamped.getTime();
    let right = left;
    do {
      left -= 60_000;
    } while (
      Option.isNone(
        DateTime.makeZoned(left, {
          timeZone: zone,
          adjustForTimeZone: true,
          disambiguation: "reject",
        }),
      )
    );
    do {
      right += 60_000;
    } while (
      Option.isNone(
        DateTime.makeZoned(right, {
          timeZone: zone,
          adjustForTimeZone: true,
          disambiguation: "reject",
        }),
      )
    );
    const nearest = (ms: number) =>
      DateTime.formatIsoOffset(
        DateTime.makeZonedUnsafe(ms, {
          timeZone: zone,
          adjustForTimeZone: true,
          disambiguation: "reject",
        }),
      ).replace(".000", "");
    throw invalidArgs(
      `${echo(value)} does not exist in ${zone}: a daylight-saving change skips it on ${day}. The nearest times that exist are ${nearest(left)} and ${nearest(right)}.`,
    );
  }
  if (bracketed) {
    const offset = instant.slice(-6);
    if (
      offset !== DateTime.formatIsoOffset(zoned.value).slice(-6) &&
      !instant.endsWith("Z")
    )
      throw invalid();
  }
  return Schema.decodeUnknownSync(DueInput)({
    kind: "instant",
    utc: new Date(zoned.value.epochMilliseconds).toISOString(),
    time_zone: zone,
  });
}

function numberValue(value: string) {
  if (value === "") return null;
  if (!/^-?\d+$/u.test(value)) throw invalidArgs(`invalid integer: ${value}`);
  return Number(value);
}

export function taskChanges(input: TaskOptions, title?: string): Changes {
  const optional = Option.getOrUndefined;
  const desc = optional(input.desc);
  const external = optional(input.externalId);
  const project = optional(input.project);
  const priority = optional(input.priority);
  const scheduled = optional(input.scheduled);
  const due = optional(input.due);
  const energy = optional(input.energy);
  const estimate = optional(input.estimate);
  const source = optional(input.source);
  return Schema.decodeUnknownSync(EditTask.fields.changes)({
    ...(title !== undefined && { title: title.trim() }),
    ...(desc !== undefined && { description: desc || null }),
    ...(external !== undefined && { external_id: external || null }),
    ...(project !== undefined && { project_name: project }),
    ...(priority !== undefined && { priority }),
    ...(scheduled !== undefined && { scheduled_at: typedTime(scheduled) }),
    ...(due !== undefined && { due_at: typedTime(due) }),
    ...(energy !== undefined && { energy: numberValue(energy) }),
    ...(estimate !== undefined && { estimate_min: numberValue(estimate) }),
    ...(source !== undefined && { source }),
    ...(input.tag.length && { tag_names: input.tag }),
  });
}

const recurrenceFields = {
  dtstart: Task.fields.due_at.members[0],
  rrule: Schema.NonEmptyString.check(Schema.isMaxLength(1000)),
};
const recurrenceCreate = Schema.Struct({
  ...recurrenceFields,
  exdate: Schema.Array(recurrenceFields.dtstart).check(
    Schema.isMaxLength(1000),
  ),
});
const recurrenceEdit = Schema.Struct({
  ...recurrenceFields,
  exdate: Schema.Array(recurrenceFields.dtstart),
});

export function refuseRecurrence(
  recurrence: Option.Option<string>,
  isEdit: boolean,
) {
  if (Option.isNone(recurrence)) return;
  if (recurrence.value !== "")
    Schema.decodeUnknownSync(isEdit ? recurrenceEdit : recurrenceCreate)(
      JSON.parse(recurrence.value),
    );
  if (isEdit || recurrence.value !== "") throw unavailable("recurrence");
}

const imageExtensions = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp"]);
const validLink = (value: string) => {
  if (!/^[a-z][a-z\d+.-]*:[^\s]*$/iu.test(value)) return false;
  try {
    const url = new URL(value);
    return !["http:", "https:"].includes(url.protocol) || url.hostname !== "";
  } catch {
    return false;
  }
};

export function attachments(
  files: readonly string[],
  links: readonly string[],
  label: Option.Option<string>,
) {
  const labelled = Option.isSome(label) ? { label: label.value } : {};
  const attachments = files.map((value) => ({
    kind: imageExtensions.has(extname(value).toLowerCase()) ? "image" : "file",
    path: resolve(value),
    ...labelled,
  }));
  return Schema.decodeUnknownSync(CreateTask.fields.attachments.schema)([
    ...attachments,
    ...links.map((url) => {
      if (!validLink(url))
        throw invalidArgs("Use an absolute URI; HTTP(S) links need a host.");
      return { kind: "link", url, ...labelled };
    }),
  ]);
}

export function badInput(error: unknown) {
  return error instanceof CliFailure ? error : invalidArgs(String(error));
}
