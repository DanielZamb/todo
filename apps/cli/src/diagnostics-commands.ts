import { Effect } from "effect";
import { Command, Flag } from "effect/cli";
import { booleanFlag } from "./argv.ts";
import { authRejectionsCommand } from "./auth-rejections.ts";
import { type CommandHost, cliRoot } from "./command-context.ts";
import {
  type DiagnosticsOwnerScope,
  type DiagnosticsSettings,
  diagnosticsFailure,
  readDiagnosticsSnapshot,
  scopedDiagnosticsOwner,
} from "./diagnostics-scope.ts";
import {
  parseDiagnosticsOptions,
  parseTopOptions,
  renderDiagnostics,
  renderTop,
} from "./diagnostics-shape.ts";
import { asCliFailure, CliFailure } from "./output.ts";
import { diagnosticsRecordingSubcommands } from "./profiler-commands.ts";
import { withGuide } from "./reference.ts";

export {
  type DiagnosticsOwnerScope,
  type DiagnosticsSettings,
  diagnosticsFailure,
  scopedDiagnosticsOwner,
};

export type DiagnosticsRuntime = {
  readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly signal?: AbortSignal;
  readonly maxTicks?: number;
};

const defaultSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error("aborted"));
      return;
    }
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(signal?.reason ?? new Error("aborted"));
    };
    const cleanup = () => {
      signal?.removeEventListener("abort", onAbort);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });

const defaultDiagnosticsRuntime: DiagnosticsRuntime = {
  sleep: defaultSleep,
};

async function runPollLoop(
  host: CommandHost,
  cfg: DiagnosticsSettings,
  options: {
    readonly detail: boolean;
    readonly intervalMs: number;
    readonly serverUrl: string | undefined;
    readonly render: (
      snapshot: Awaited<ReturnType<typeof readDiagnosticsSnapshot>>,
      tick: number,
    ) => string;
  },
  runtime: DiagnosticsRuntime,
) {
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort(runtime.signal?.reason);
  const onStopSignal = () => controller.abort();
  runtime.signal?.addEventListener("abort", onExternalAbort, { once: true });
  process.on("SIGINT", onStopSignal);
  process.on("SIGTERM", onStopSignal);
  let wroteAny = false;
  try {
    if (runtime.signal?.aborted) return;
    await scopedDiagnosticsOwner(
      host,
      cfg,
      async (scope) => {
        for (let tick = 0; ; tick++) {
          if (controller.signal.aborted) break;
          const snapshot = await readDiagnosticsSnapshot(
            host,
            scope,
            options.detail,
            controller.signal,
          ).catch((error) => {
            if (controller.signal.aborted) return undefined;
            throw error;
          });
          if (!snapshot) break;
          await Effect.runPromise(
            host.write(options.render(snapshot, tick), process.stdout, false),
          );
          wroteAny = true;
          if (runtime.maxTicks !== undefined && tick + 1 >= runtime.maxTicks)
            break;
          try {
            await runtime.sleep(options.intervalMs, controller.signal);
          } catch {
            if (controller.signal.aborted) break;
            throw new Error("sleep interrupted");
          }
        }
        await Effect.runPromise(host.write("", process.stdout, true));
      },
      options.serverUrl,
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
  } finally {
    runtime.signal?.removeEventListener("abort", onExternalAbort);
    process.off("SIGINT", onStopSignal);
    process.off("SIGTERM", onStopSignal);
  }
}

/** `todo diagnostics` and `todo top`: Owner-only runtime diagnostics commands. */
export function diagnosticsCommands(
  host: CommandHost,
  runtime: DiagnosticsRuntime = defaultDiagnosticsRuntime,
  readText?: (file: string) => string,
) {
  const diagnosticsBase = Command.make("diagnostics", {
    detail: booleanFlag("detail"),
    follow: booleanFlag("follow"),
    interval: Flag.String("interval").pipe(Flag.optional),
  }).pipe(
    Command.withSharedFlags({
      server: Flag.String("server").pipe(Flag.optional),
    }),
  );

  const server = Effect.map(diagnosticsBase, (flags) => flags.server);

  const diagnostics = diagnosticsBase.pipe(
    Command.withHandler((input) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const opts = yield* Effect.try({
          try: () => parseDiagnosticsOptions(input),
          catch: asCliFailure,
        });
        if (!opts.follow) {
          const snapshot = yield* Effect.tryPromise({
            try: () =>
              scopedDiagnosticsOwner(
                host,
                cfg,
                (scope) => readDiagnosticsSnapshot(host, scope, opts.detail),
                opts.serverUrl,
              ),
            catch: asCliFailure,
          });
          yield* host.write(renderDiagnostics(snapshot, cfg.format, false));
          return;
        }
        yield* Effect.tryPromise({
          try: () =>
            runPollLoop(
              host,
              cfg,
              {
                detail: opts.detail,
                intervalMs: opts.intervalMs,
                serverUrl: opts.serverUrl,
                render: (snapshot) =>
                  renderDiagnostics(snapshot, cfg.format, true),
              },
              runtime,
            ),
          catch: asCliFailure,
        });
      }),
    ),
    Command.withSubcommands([
      authRejectionsCommand(host, server),
      ...diagnosticsRecordingSubcommands(host, server, readText),
    ]),
    withGuide("diagnostics"),
  );

  const top = Command.make(
    "top",
    {
      detail: booleanFlag("detail"),
      interval: Flag.String("interval").pipe(Flag.optional),
      server: Flag.String("server").pipe(Flag.optional),
    },
    (input) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const opts = yield* Effect.try({
          try: () => parseTopOptions(input),
          catch: asCliFailure,
        });
        yield* Effect.tryPromise({
          try: () =>
            runPollLoop(
              host,
              cfg,
              {
                detail: opts.detail,
                intervalMs: opts.intervalMs,
                serverUrl: opts.serverUrl,
                render: (snapshot, tick) =>
                  renderTop(snapshot, cfg.format, tick),
              },
              runtime,
            ),
          catch: asCliFailure,
        });
      }),
  ).pipe(withGuide("top"));

  return [diagnostics, top] as const;
}
