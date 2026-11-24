import { readFileSync } from "node:fs";
import { Effect, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { booleanFlag } from "./argv.ts";
import { type CommandHost, cliRoot } from "./command-context.ts";
import { scopedDiagnosticsOwner } from "./diagnostics-commands.ts";
import { asCliFailure, invalidArgs } from "./output.ts";
import {
  parseExportCursor,
  parseIngestBatch,
  parseRunId,
  parseRunsCursor,
  renderProfilerCompare,
  renderProfilerExport,
  renderProfilerIngest,
  renderProfilerRuns,
  renderProfilerShow,
} from "./profiler-shape.ts";
import { withGuide } from "./reference.ts";

const defaultRead = (file: string) =>
  readFileSync(file === "-" ? 0 : file, "utf8");

function readBatchFile(
  file: string,
  readText: (path: string) => string,
): string {
  try {
    return readText(file);
  } catch (error) {
    throw invalidArgs(`Could not read recording batch file: ${String(error)}`);
  }
}

/** `todo profiler <ingest|runs|show|export|compare>`: Owner-only persistent profiler commands. */
export function profilerCommand(
  host: CommandHost,
  readText: (file: string) => string = defaultRead,
) {
  const ingest = Command.make(
    "ingest",
    {
      file: Argument.String("file"),
      dryRun: booleanFlag("dry-run"),
    },
    ({ file, dryRun }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const payload = yield* Effect.try({
          try: () => parseIngestBatch(readBatchFile(file, readText)),
          catch: asCliFailure,
        });
        const receipt = yield* Effect.tryPromise({
          try: () =>
            scopedDiagnosticsOwner(host, cfg, async (scope) => {
              const { body } = await scope.request(
                (api) =>
                  api.profiler.ingest({
                    query: dryRun ? { dry_run: "true" } : {},
                    payload,
                  }),
                host.trace.request(),
              );
              return body;
            }),
          catch: asCliFailure,
        });
        yield* host.write(renderProfilerIngest(receipt, cfg.format));
      }),
  ).pipe(withGuide("profiler ingest"));

  const runs = Command.make(
    "runs",
    { cursor: Flag.String("cursor").pipe(Flag.optional) },
    ({ cursor }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const parsedCursor = yield* Effect.try({
          try: () => parseRunsCursor(cursor),
          catch: asCliFailure,
        });
        const list = yield* Effect.tryPromise({
          try: () =>
            scopedDiagnosticsOwner(host, cfg, async (scope) => {
              const { body } = await scope.request(
                (api) =>
                  api.profiler.runs({
                    query:
                      parsedCursor === undefined
                        ? {}
                        : { cursor: parsedCursor },
                  }),
                host.trace.request(),
              );
              return body;
            }),
          catch: asCliFailure,
        });
        yield* host.write(renderProfilerRuns(list, cfg.format));
      }),
  ).pipe(withGuide("profiler runs"));

  const show = Command.make(
    "show",
    { run: Argument.String("run") },
    ({ run }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const runId = yield* Effect.try({
          try: () => parseRunId(run, "run"),
          catch: asCliFailure,
        });
        const summary = yield* Effect.tryPromise({
          try: () =>
            scopedDiagnosticsOwner(host, cfg, async (scope) => {
              const { body } = await scope.request(
                (api) => api.profiler.show({ params: { run: runId } }),
                host.trace.request(),
              );
              return body;
            }),
          catch: asCliFailure,
        });
        yield* host.write(renderProfilerShow(summary, cfg.format));
      }),
  ).pipe(withGuide("profiler show"));

  const exportCmd = Command.make(
    "export",
    {
      run: Argument.String("run"),
      cursor: Flag.String("cursor").pipe(Flag.optional),
    },
    ({ run, cursor }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const parsed = yield* Effect.try({
          try: () => ({
            runId: parseRunId(run, "run"),
            cursor: parseExportCursor(cursor),
          }),
          catch: asCliFailure,
        });
        const page = yield* Effect.tryPromise({
          try: () =>
            scopedDiagnosticsOwner(host, cfg, async (scope) => {
              const { body } = await scope.request(
                (api) =>
                  api.profiler.export({
                    params: { run: parsed.runId },
                    query:
                      parsed.cursor === undefined
                        ? {}
                        : { cursor: parsed.cursor },
                  }),
                host.trace.request(),
              );
              return body;
            }),
          catch: asCliFailure,
        });
        yield* host.write(renderProfilerExport(page, cfg.format));
      }),
  ).pipe(withGuide("profiler export"));

  const compare = Command.make(
    "compare",
    {
      before: Flag.String("before").pipe(Flag.optional),
      after: Flag.String("after").pipe(Flag.optional),
    },
    ({ before, after }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const ids = yield* Effect.try({
          try: () => {
            if (Option.isNone(before))
              throw invalidArgs("--before <run> is required");
            if (Option.isNone(after))
              throw invalidArgs("--after <run> is required");
            return {
              before: parseRunId(before.value, "--before"),
              after: parseRunId(after.value, "--after"),
            };
          },
          catch: asCliFailure,
        });
        const comparison = yield* Effect.tryPromise({
          try: () =>
            scopedDiagnosticsOwner(host, cfg, async (scope) => {
              const { body } = await scope.request(
                (api) =>
                  api.profiler.compare({
                    query: { before: ids.before, after: ids.after },
                  }),
                host.trace.request(),
              );
              return body;
            }),
          catch: asCliFailure,
        });
        yield* host.write(renderProfilerCompare(comparison, cfg.format));
      }),
  ).pipe(withGuide("profiler compare"));

  return Command.make("profiler").pipe(
    Command.withSubcommands([ingest, runs, show, exportCmd, compare]),
    withGuide("profiler"),
  );
}
