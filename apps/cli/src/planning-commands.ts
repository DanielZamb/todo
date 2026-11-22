import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  type ExportScope,
  type ReviewPeriod,
  reviewTaskGroups,
  selectExportTasks,
} from "@todo/client-core";
import { ViewClock } from "@todo/contract";
import { Effect, Option, Schema } from "effect";
import { Command, Flag } from "effect/cli";
import { type CommandHost, cliRoot } from "./command-context.ts";
import { obsidianDestination } from "./obsidian-file.ts";
import { ObsidianResponse, obsidianNote } from "./obsidian-note.ts";
import {
  asCliFailure,
  CliFailure,
  generatedAt,
  invalidArgs,
  json,
} from "./output.ts";
import {
  renderExport,
  renderReviewMarkdown,
  renderReviewRows,
} from "./planning-output.ts";
import { withGuide } from "./reference.ts";
import { readTaskList } from "./task-list-read.ts";
import { taskOutputRows } from "./task-output.ts";
import { taskNotFound } from "./task-scope.ts";

function machineClock() {
  const now = Schema.decodeUnknownSync(ViewClock.fields.now)(generatedAt());
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const timeZone = Option.getOrElse(
    Schema.decodeUnknownOption(ViewClock.fields.time_zone)(zone),
    () => "UTC",
  );
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(now));
  return { now, day: Schema.decodeUnknownSync(ViewClock.fields.day)(date) };
}

function exportScope(value: string): ExportScope {
  if (value === "all" || value === "today" || value === "weekly")
    return { kind: value };
  if (value.startsWith("project:"))
    return { kind: "project", name: value.slice("project:".length) };
  if (value.startsWith("id:") && value.length > "id:".length)
    return { kind: "id", id: value.slice("id:".length) };
  throw invalidArgs("invalid export scope");
}

function fileIO<A>(run: () => A) {
  try {
    return run();
  } catch (error) {
    throw new CliFailure(1, "runtime_error", String(error));
  }
}

export function planningCommands(host: CommandHost) {
  const reviewCommand = (period: ReviewPeriod) =>
    Command.make(period, {}, () =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const { cut, tasks } = yield* Effect.tryPromise({
          try: () => readTaskList(host, cfg),
          catch: asCliFailure,
        });
        const text = host.trace.measure("projection", () => {
          if (cfg.format !== "md")
            return renderReviewRows(
              taskOutputRows(tasks, cut),
              period,
              cfg.format,
              generatedAt(),
            );
          const groups = reviewTaskGroups(
            tasks,
            period,
            machineClock(),
            cut.catalog.projects,
          );
          return renderReviewMarkdown(
            groups.map(({ name, tasks }) => ({
              name,
              rows: taskOutputRows(tasks, cut),
            })),
            period,
          );
        });
        yield* host.write(text);
      }),
    ).pipe(withGuide(`review ${period}`));

  const review = Command.make("review").pipe(
    Command.withSubcommands([reviewCommand("daily"), reviewCommand("weekly")]),
    withGuide("review"),
  );
  const exportCommand = Command.make(
    "export",
    {
      scope: Flag.String("scope").pipe(Flag.withDefault("all")),
      template: Flag.Literals("template", ["default", "jira-context"]).pipe(
        Flag.withDefault("default"),
      ),
      output: Flag.String("output").pipe(Flag.withDefault("")),
    },
    (input) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const { cut, tasks, profile } = yield* Effect.tryPromise({
          try: () => readTaskList(host, cfg),
          catch: asCliFailure,
        });
        const text = yield* Effect.try({
          try: () =>
            host.trace.measure("projection", () => {
              const scope = exportScope(input.scope);
              const selected = selectExportTasks(
                tasks,
                scope,
                machineClock(),
                cut.catalog.projects,
              );
              if (scope.kind === "id" && selected.length === 0)
                throw taskNotFound(cfg, profile, scope.id);
              const bytes = renderExport(
                taskOutputRows(selected, cut),
                cfg.format,
                generatedAt(),
                input.scope,
                input.template,
              );
              if (input.output)
                fileIO(() => writeFileSync(input.output, bytes));
              return input.output && cfg.format !== "json"
                ? `${input.output}\n`
                : bytes;
            }),
          catch: asCliFailure,
        });
        yield* host.write(text);
      }),
  ).pipe(withGuide("export"));

  const obsidian = Command.make(
    "obsidian",
    {
      vault: Flag.String("vault"),
      file: Flag.String("file").pipe(Flag.withDefault("Todo/CLI Tasks.md")),
    },
    (input) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const { cut, tasks } = yield* Effect.tryPromise({
          try: () => readTaskList(host, cfg),
          catch: asCliFailure,
        });
        const text = yield* Effect.try({
          try: () =>
            host.trace.measure("projection", () => {
              const { path, canonicalTarget } = obsidianDestination(
                input.vault,
                input.file,
              );
              const { outside } = fileIO(() => {
                mkdirSync(dirname(canonicalTarget), { recursive: true });
                const previous = existsSync(canonicalTarget)
                  ? readFileSync(canonicalTarget, "utf8")
                  : "";
                const note = obsidianNote(
                  previous,
                  taskOutputRows(tasks, cut),
                  [...cut.dependencies.values()],
                  generatedAt(),
                );
                writeFileSync(canonicalTarget, note.text);
                return note;
              });
              return cfg.format === "json"
                ? json(
                    Schema.encodeSync(ObsidianResponse)({
                      ...(outside.length > 0 && {
                        outside_projection: outside,
                      }),
                      generated_at: generatedAt(),
                      path,
                    }),
                  )
                : `${path}\n`;
            }),
          catch: asCliFailure,
        });
        yield* host.write(text);
      }),
  ).pipe(withGuide("sync obsidian"));
  const sync = Command.make("sync").pipe(
    Command.withSubcommands([obsidian]),
    withGuide("sync"),
  );
  return [review, exportCommand, sync] as const;
}
