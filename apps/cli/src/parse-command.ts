import { ClientFailure, HttpRefusal, serverRequired } from "@todo/client-core";
import {
  InvalidTaskInput,
  type QuickAddDraft,
  QuickAddInput,
} from "@todo/contract";
import { Effect, Option, Schema } from "effect";
import { Argument, Command } from "effect/cli";
import { type CommandHost, cliRoot } from "./command-context.ts";
import {
  asCliFailure,
  type Format,
  generatedAt,
  invalidArgs,
  iso,
  printJson,
} from "./output.ts";
import { ParseResponse15, parseResponse15 } from "./reference.ts";
import { scopedTask } from "./task-scope.ts";

// Standalone `todo parse <text...>` command wired through `reads.quickAdd` with
// frozen output projection (`ParseResponse15`) and pre-connect input validation.

const MAX_QUICK_ADD_LENGTH = 2_000;

export { ParseResponse15, parseResponse15 };

/** Format a parsed `TaskTime` consistently with `task-output.ts`. */
export const formatDraftTime = (time: QuickAddDraft["due_at"]) =>
  time === null ? null : time.kind === "date" ? time.date : iso(time.utc);

/** Join and validate `todo parse <text...>` arguments pre-connect against `QuickAddInput`. */
export function prepareParseInput(
  words: readonly string[],
  now?: string,
  timeZone?: string,
): QuickAddInput {
  const text = words.join(" ");
  if (text.trim().length === 0)
    throw invalidArgs("Quick-add text must not be empty");
  if (text.length > MAX_QUICK_ADD_LENGTH)
    throw invalidArgs("Quick-add text must be at most 2000 characters.");
  const parsed = Schema.decodeUnknownOption(QuickAddInput)({
    text,
    now: now ?? generatedAt(),
    time_zone: timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  if (Option.isNone(parsed))
    throw invalidArgs("Quick-add text must not be empty");
  return parsed.value;
}

/** Project a `QuickAddDraft` into the frozen `ParseResponse15` output shape. */
export function parseResponse(
  draft: QuickAddDraft,
): typeof ParseResponse15.Type {
  return {
    generated_at: generatedAt(),
    title: draft.title,
    due_at: formatDraftTime(draft.due_at),
    scheduled_at: formatDraftTime(draft.scheduled_at),
    priority: draft.priority,
    tags: [...draft.tags],
    project: draft.project,
  };
}

/** Render a parsed draft across `json`, `md`, and `table` formats. */
export function renderParse(draft: QuickAddDraft, format: Format): string {
  const view = parseResponse(draft);
  if (format === "json") return printJson(ParseResponse15, view);
  if (format === "table")
    return `TITLE\tPRIORITY\tDUE_AT\tSCHEDULED_AT\tPROJECT\tTAGS\n${view.title}\t${view.priority}\t${view.due_at ?? ""}\t${view.scheduled_at ?? ""}\t${view.project ?? ""}\t${view.tags.join(",")}\n`;
  return `# Parsed Task\n\n- title: ${view.title}\n- priority: ${view.priority}\n- due_at: ${view.due_at ?? "none"}\n- scheduled_at: ${view.scheduled_at ?? "none"}\n- project: ${view.project ?? "none"}\n- tags: ${view.tags.length > 0 ? view.tags.join(", ") : "none"}\n`;
}

/** Standalone `todo parse <text...>` command (`C07`, `reads.quickAdd`). */
export function parseCommand(host: CommandHost) {
  return Command.make(
    "parse",
    { words: Argument.String("text").pipe(Argument.variadic()) },
    ({ words }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const text = yield* Effect.tryPromise({
          try: async () => {
            const payload = prepareParseInput(words);
            const draft = await scopedTask(host, cfg, async ({ scope }) => {
              try {
                return await scope.request(
                  (api, profile) =>
                    api.reads.quickAdd({ params: { profile }, payload }),
                  host.trace.request(),
                );
              } catch (error) {
                if (
                  error instanceof HttpRefusal &&
                  error.status === 422 &&
                  Schema.is(InvalidTaskInput)(error.body)
                )
                  throw invalidArgs(error.body.message);
                if (
                  error instanceof ClientFailure &&
                  error.code === "write_outcome_unknown"
                )
                  throw serverRequired();
                throw error;
              }
            });
            return renderParse(draft, cfg.format);
          },
          catch: asCliFailure,
        });
        yield* host.write(text);
      }),
  );
}
