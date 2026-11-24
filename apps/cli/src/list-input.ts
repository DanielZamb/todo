import { parseTaskFilter, type TaskQuery } from "@todo/client-core";
import { listRequest, TaskFilters } from "@todo/contract";
import { Option, Schema } from "effect";
import { booleanFlag } from "./argv.ts";
import { CliFailure, invalidArgs } from "./output.ts";
import { optionalString, repeatedString } from "./task-input.ts";

export const listOptions = {
  ready: booleanFlag("ready"),
  blocked: booleanFlag("blocked"),
  order: optionalString("order"),
  status: optionalString("status"),
  project: optionalString("project"),
  tag: repeatedString("tag"),
  priority: optionalString("priority"),
  today: booleanFlag("today"),
  overdue: booleanFlag("overdue"),
  inbox: booleanFlag("inbox"),
  due: optionalString("due"),
  scheduled: optionalString("scheduled"),
  attachment: optionalString("attachment"),
  text: optionalString("text"),
  filter: optionalString("filter"),
  prefix: optionalString("prefix"),
  energy: optionalString("energy"),
  estimate: optionalString("estimate"),
};

type ListInput = Record<
  Exclude<
    keyof typeof listOptions,
    "tag" | "ready" | "blocked" | "today" | "overdue" | "inbox"
  >,
  Option.Option<string>
> & {
  readonly tag: readonly string[];
  readonly ready: boolean;
  readonly blocked: boolean;
  readonly today: boolean;
  readonly overdue: boolean;
  readonly inbox: boolean;
};

const decode = Schema.decodeUnknownSync(TaskFilters);

export function listInput({
  today,
  overdue,
  inbox,
  tag,
  filter,
  ...input
}: ListInput) {
  const tags = tag.filter((value) => value !== "");
  const raw = Object.fromEntries(
    Object.entries(input).flatMap<[string, string | boolean]>(
      ([key, value]) => {
        if (typeof value === "boolean") return value ? [[key, value]] : [];
        return Option.isSome(value) &&
          (value.value !== "" || key === "text" || key === "prefix")
          ? [[key, value.value]]
          : [];
      },
    ),
  );
  const statusAll = raw.status === "all";
  let legacy: TaskFilters;
  let extraTags: readonly TaskFilters[];
  try {
    const { status: _ignoredStatus, ...rawWithoutStatus } = raw;
    const decodeInput = statusAll ? rawWithoutStatus : raw;
    const [first, ...rest] = tags;
    legacy = decode({
      ...decodeInput,
      ...(first === undefined ? {} : { tag: first }),
    });
    extraTags = rest.map((tag) => decode({ tag }));
  } catch (error) {
    throw invalidArgs(
      typeof raw.text === "string" && raw.text.length > 200
        ? "--text must be at most 200 UTF-16 code units"
        : raw.prefix !== undefined &&
            !Schema.is(TaskFilters.fields.prefix.schema)(raw.prefix)
          ? "--prefix must contain 1 to 36 hex digits or hyphens"
          : raw.status !== undefined &&
              !statusAll &&
              !Schema.is(TaskFilters.fields.status.schema)(raw.status)
            ? "--status must be all, open, done, cancelled, snoozed or closed"
            : `Invalid Task filters: ${String(error)}`,
    );
  }
  const source = Option.getOrUndefined(filter);
  const typed = source === undefined ? undefined : parseTaskFilter(source);
  if (typed && !typed.ok) {
    const words = typed.errors
      .map(({ word }) => JSON.stringify(word))
      .join(", ");
    throw new CliFailure(
      2,
      "invalid_args",
      `Invalid --filter words: ${words}.`,
      {
        errors: typed.errors,
      },
    );
  }
  const predicates = [legacy, ...extraTags].flatMap(
    (flags) => listRequest(flags).filter?.predicates ?? [],
  );
  const flags = { today, overdue, inbox };
  const query: TaskQuery = {
    view: { kind: "list", flags },
    order: legacy.order ?? "planning",
    filter: {
      kind: "And",
      predicates: [...predicates, ...(typed?.filter.predicates ?? [])],
    },
    ...(legacy.text === undefined
      ? {}
      : { input: { kind: "text", text: legacy.text } }),
  };
  const reported = Object.fromEntries(
    Object.entries({
      ...legacy,
      ...(statusAll && { status: "all" }),
      ...(tags.length > 1 && { tag: tags.join(", ") }),
      ...(source !== undefined && { filter: source }),
      ...flags,
    }).flatMap(([key, value]) =>
      value === false ? [] : [[key, String(value)]],
    ),
  );
  return { query, reported };
}
