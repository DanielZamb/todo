import { readFileSync } from "node:fs";
import { Effect, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { booleanFlag } from "./argv.ts";
import { type CommandHost, cliRoot, remoteName } from "./command-context.ts";
import {
  type DiagnosticsSettings,
  scopedDiagnosticsOwner,
} from "./diagnostics-scope.ts";
import { parseDiagnosticsServerUrl } from "./diagnostics-shape.ts";
import { asCliFailure, CliFailure, invalidArgs } from "./output.ts";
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
import { refuseRemote } from "./remote-server.ts";

/** The server answers its profiler routes only on loopback, so no route to a remote host can reach them. */
const profilerOwner: typeof scopedDiagnosticsOwner = async (
  host,
  cfg,
  run,
  serverUrl,
) => {
  if (serverUrl === undefined) refuseRemote("The profiler", remoteName(cfg));
  return scopedDiagnosticsOwner(host, cfg, run, serverUrl);
};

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

function executeProfilerIngest(
  host: CommandHost,
  cfg: DiagnosticsSettings & { readonly format: "md" | "json" | "table" },
  input: {
    readonly file: string;
    readonly dryRun: boolean;
    readonly ndjson: boolean;
    readonly serverUrl: string | undefined;
  },
  readText: (file: string) => string,
) {
  return Effect.gen(function* () {
    const payload = yield* Effect.try({
      try: () => parseIngestBatch(readBatchFile(input.file, readText)),
      catch: asCliFailure,
    });
    const receipt = yield* Effect.tryPromise({
      try: () =>
        profilerOwner(
          host,
          cfg,
          async (scope) => {
            const { body } = await scope.request(
              (api) =>
                api.profiler.ingest({
                  query: input.dryRun ? { dry_run: "true" } : {},
                  payload,
                }),
              host.trace.request(),
            );
            return body;
          },
          input.serverUrl,
        ),
      catch: asCliFailure,
    });
    yield* host.write(renderProfilerIngest(receipt, cfg.format, input.ndjson));
  });
}

function executeProfilerRuns(
  host: CommandHost,
  cfg: DiagnosticsSettings & { readonly format: "md" | "json" | "table" },
  input: {
    readonly cursor: Option.Option<string>;
    readonly ndjson: boolean;
    readonly serverUrl: string | undefined;
  },
) {
  return Effect.gen(function* () {
    const parsedCursor = yield* Effect.try({
      try: () => parseRunsCursor(input.cursor),
      catch: asCliFailure,
    });
    const list = yield* Effect.tryPromise({
      try: () =>
        profilerOwner(
          host,
          cfg,
          async (scope) => {
            const { body } = await scope.request(
              (api) =>
                api.profiler.runs({
                  query:
                    parsedCursor === undefined ? {} : { cursor: parsedCursor },
                }),
              host.trace.request(),
            );
            return body;
          },
          input.serverUrl,
        ),
      catch: asCliFailure,
    });
    yield* host.write(renderProfilerRuns(list, cfg.format, input.ndjson));
  });
}

function executeProfilerShow(
  host: CommandHost,
  cfg: DiagnosticsSettings & { readonly format: "md" | "json" | "table" },
  input: {
    readonly run: string;
    readonly runLabel: string;
    readonly ndjson: boolean;
    readonly serverUrl: string | undefined;
  },
) {
  return Effect.gen(function* () {
    const runId = yield* Effect.try({
      try: () => parseRunId(input.run, input.runLabel),
      catch: asCliFailure,
    });
    const summary = yield* Effect.tryPromise({
      try: () =>
        profilerOwner(
          host,
          cfg,
          async (scope) => {
            const { body } = await scope.request(
              (api) => api.profiler.show({ params: { run: runId } }),
              host.trace.request(),
            );
            return body;
          },
          input.serverUrl,
        ),
      catch: asCliFailure,
    });
    yield* host.write(renderProfilerShow(summary, cfg.format, input.ndjson));
  });
}

function executeProfilerExport(
  host: CommandHost,
  cfg: DiagnosticsSettings & { readonly format: "md" | "json" | "table" },
  input: {
    readonly run: string;
    readonly runLabel: string;
    readonly cursor: Option.Option<string>;
    readonly ndjson: boolean;
    readonly serverUrl: string | undefined;
  },
) {
  return Effect.gen(function* () {
    const parsed = yield* Effect.try({
      try: () => ({
        runId: parseRunId(input.run, input.runLabel),
        cursor: parseExportCursor(input.cursor),
      }),
      catch: asCliFailure,
    });
    if (!input.ndjson) {
      const page = yield* Effect.tryPromise({
        try: () =>
          profilerOwner(
            host,
            cfg,
            async (scope) => {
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
            },
            input.serverUrl,
          ),
        catch: asCliFailure,
      });
      yield* host.write(renderProfilerExport(page, cfg.format, false));
      return;
    }
    yield* Effect.tryPromise({
      try: async () => {
        let wroteAny = false;
        await profilerOwner(
          host,
          cfg,
          async (scope) => {
            let currentCursor = parsed.cursor;
            for (;;) {
              const { body } = await scope.request(
                (api) =>
                  api.profiler.export({
                    params: { run: parsed.runId },
                    query:
                      currentCursor === undefined
                        ? {}
                        : { cursor: currentCursor },
                  }),
                host.trace.request(),
              );
              const nextCursor = body.next_cursor;
              const hasMore =
                nextCursor !== null &&
                (currentCursor === undefined || nextCursor > currentCursor);
              await Effect.runPromise(
                host.write(
                  renderProfilerExport(body, cfg.format, true),
                  process.stdout,
                  !hasMore,
                ),
              );
              wroteAny = true;
              if (!hasMore) break;
              currentCursor = nextCursor;
            }
          },
          input.serverUrl,
        ).catch((error) => {
          if (
            wroteAny &&
            error instanceof CliFailure &&
            error.stream === undefined
          ) {
            throw new CliFailure(
              error.exitCode,
              error.code,
              error.message,
              error.details,
              error.humanDetails,
              error.expiredSession,
              "stderr",
            );
          }
          throw error;
        });
      },
      catch: asCliFailure,
    });
  });
}

function executeProfilerCompare(
  host: CommandHost,
  cfg: DiagnosticsSettings & { readonly format: "md" | "json" | "table" },
  input: {
    readonly before: Option.Option<string>;
    readonly after: Option.Option<string>;
    readonly ndjson: boolean;
    readonly serverUrl: string | undefined;
  },
) {
  return Effect.gen(function* () {
    const ids = yield* Effect.try({
      try: () => {
        if (Option.isNone(input.before))
          throw invalidArgs("--before <run> is required");
        if (Option.isNone(input.after))
          throw invalidArgs("--after <run> is required");
        return {
          before: parseRunId(input.before.value, "--before"),
          after: parseRunId(input.after.value, "--after"),
        };
      },
      catch: asCliFailure,
    });
    const comparison = yield* Effect.tryPromise({
      try: () =>
        profilerOwner(
          host,
          cfg,
          async (scope) => {
            const { body } = await scope.request(
              (api) =>
                api.profiler.compare({
                  query: { before: ids.before, after: ids.after },
                }),
              host.trace.request(),
            );
            return body;
          },
          input.serverUrl,
        ),
      catch: asCliFailure,
    });
    yield* host.write(
      renderProfilerCompare(comparison, cfg.format, input.ndjson),
    );
  });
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
        yield* executeProfilerIngest(
          host,
          cfg,
          { file, dryRun, ndjson: false, serverUrl: undefined },
          readText,
        );
      }),
  ).pipe(withGuide("profiler ingest"));

  const runs = Command.make(
    "runs",
    { cursor: Flag.String("cursor").pipe(Flag.optional) },
    ({ cursor }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        yield* executeProfilerRuns(host, cfg, {
          cursor,
          ndjson: false,
          serverUrl: undefined,
        });
      }),
  ).pipe(withGuide("profiler runs"));

  const show = Command.make(
    "show",
    { run: Argument.String("run") },
    ({ run }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        yield* executeProfilerShow(host, cfg, {
          run,
          runLabel: "run",
          ndjson: false,
          serverUrl: undefined,
        });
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
        yield* executeProfilerExport(host, cfg, {
          run,
          runLabel: "run",
          cursor,
          ndjson: false,
          serverUrl: undefined,
        });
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
        yield* executeProfilerCompare(host, cfg, {
          before,
          after,
          ndjson: false,
          serverUrl: undefined,
        });
      }),
  ).pipe(withGuide("profiler compare"));

  return Command.make("profiler").pipe(
    Command.withSubcommands([ingest, runs, show, exportCmd, compare]),
    withGuide("profiler"),
  );
}

/** `todo diagnostics <import|runs|show|export|compare>`: Candidate 15 diagnostics recording subcommands. */
export function diagnosticsRecordingSubcommands<R = never>(
  host: CommandHost,
  readServer: Effect.Effect<Option.Option<string>, never, R>,
  readText: (file: string) => string = defaultRead,
) {
  const importCmd = Command.make(
    "import",
    {
      file: Flag.String("file").pipe(Flag.optional),
      dryRun: booleanFlag("dry-run"),
      ndjson: booleanFlag("ndjson"),
    },
    ({ file, dryRun, ndjson }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const server = yield* readServer;
        const serverUrl = yield* Effect.try({
          try: () => parseDiagnosticsServerUrl(server),
          catch: asCliFailure,
        });
        if (Option.isNone(file)) {
          return yield* Effect.fail(invalidArgs("--file <path> is required"));
        }
        yield* executeProfilerIngest(
          host,
          cfg,
          { file: file.value, dryRun, ndjson, serverUrl },
          readText,
        );
      }),
  ).pipe(withGuide("diagnostics import"));

  const runs = Command.make(
    "runs",
    {
      cursor: Flag.String("cursor").pipe(Flag.optional),
      ndjson: booleanFlag("ndjson"),
    },
    ({ cursor, ndjson }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const server = yield* readServer;
        const serverUrl = yield* Effect.try({
          try: () => parseDiagnosticsServerUrl(server),
          catch: asCliFailure,
        });
        yield* executeProfilerRuns(host, cfg, { cursor, ndjson, serverUrl });
      }),
  ).pipe(withGuide("diagnostics runs"));

  const show = Command.make(
    "show",
    {
      run: Flag.String("run").pipe(Flag.optional),
      ndjson: booleanFlag("ndjson"),
    },
    ({ run, ndjson }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const server = yield* readServer;
        const serverUrl = yield* Effect.try({
          try: () => parseDiagnosticsServerUrl(server),
          catch: asCliFailure,
        });
        if (Option.isNone(run)) {
          return yield* Effect.fail(invalidArgs("--run <uuid> is required"));
        }
        yield* executeProfilerShow(host, cfg, {
          run: run.value,
          runLabel: "--run",
          ndjson,
          serverUrl,
        });
      }),
  ).pipe(withGuide("diagnostics show"));

  const exportCmd = Command.make(
    "export",
    {
      run: Flag.String("run").pipe(Flag.optional),
      cursor: Flag.String("cursor").pipe(Flag.optional),
      ndjson: booleanFlag("ndjson"),
    },
    ({ run, cursor, ndjson }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const server = yield* readServer;
        const serverUrl = yield* Effect.try({
          try: () => parseDiagnosticsServerUrl(server),
          catch: asCliFailure,
        });
        if (Option.isNone(run)) {
          return yield* Effect.fail(invalidArgs("--run <uuid> is required"));
        }
        yield* executeProfilerExport(host, cfg, {
          run: run.value,
          runLabel: "--run",
          cursor,
          ndjson,
          serverUrl,
        });
      }),
  ).pipe(withGuide("diagnostics export"));

  const compare = Command.make(
    "compare",
    {
      before: Flag.String("before").pipe(Flag.optional),
      after: Flag.String("after").pipe(Flag.optional),
      ndjson: booleanFlag("ndjson"),
    },
    ({ before, after, ndjson }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const server = yield* readServer;
        const serverUrl = yield* Effect.try({
          try: () => parseDiagnosticsServerUrl(server),
          catch: asCliFailure,
        });
        yield* executeProfilerCompare(host, cfg, {
          before,
          after,
          ndjson,
          serverUrl,
        });
      }),
  ).pipe(withGuide("diagnostics compare"));

  return [importCmd, runs, show, exportCmd, compare] as const;
}
