import { HttpRefusal } from "@todo/client-core";
import {
  BadRequest,
  Forbidden,
  NotFound,
  QueryRejected,
  RecordingBadRequest,
  RecordingConflict,
  ServiceUnavailable,
} from "@todo/contract";
import { Effect, Option, Schema } from "effect";
import { Command, Flag } from "effect/cli";
import { booleanFlag } from "./argv.ts";
import {
  type CommandHost,
  cliRoot,
  selectedSession,
} from "./command-context.ts";
import {
  parseDiagnosticsOptions,
  parseTopOptions,
  renderDiagnostics,
  renderTop,
} from "./diagnostics-shape.ts";
import { asCliFailure, CliFailure, invalidArgs } from "./output.ts";
import { withGuide } from "./reference.ts";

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

export function diagnosticsFailure(error: unknown): CliFailure {
  if (error instanceof HttpRefusal) {
    if (error.status === 400) {
      const recordingBad = Schema.decodeUnknownOption(RecordingBadRequest)(
        error.body,
      );
      if (Option.isSome(recordingBad)) {
        return new CliFailure(
          2,
          recordingBad.value.reason,
          recordingBad.value.message,
        );
      }
      const rejected = Schema.decodeUnknownOption(QueryRejected)(error.body);
      if (Option.isSome(rejected)) return invalidArgs(rejected.value.message);
      const bad = Schema.decodeUnknownOption(BadRequest)(error.body);
      if (Option.isSome(bad)) return invalidArgs(bad.value.message);
    }
    if (error.status === 403) {
      const forbidden = Schema.decodeUnknownOption(Forbidden)(error.body);
      if (Option.isSome(forbidden)) {
        if (forbidden.value.message === "owner_required") {
          return new CliFailure(
            3,
            "forbidden",
            "Owner Session required for diagnostics and profiler; sign in with todo login",
          );
        }
        if (forbidden.value.message === "direct_loopback_required") {
          return new CliFailure(
            3,
            "forbidden",
            "Direct loopback connection without proxy headers is required for profiler routes.",
          );
        }
        return new CliFailure(
          3,
          "forbidden",
          forbidden.value.message || "forbidden",
        );
      }
    }
    if (error.status === 404) {
      const notFound = Schema.decodeUnknownOption(NotFound)(error.body);
      if (Option.isSome(notFound)) {
        return new CliFailure(3, "not_found", notFound.value.message);
      }
    }
    if (error.status === 409) {
      const conflict = Schema.decodeUnknownOption(RecordingConflict)(
        error.body,
      );
      if (Option.isSome(conflict)) {
        const message = conflict.value.recovery
          ? `${conflict.value.message} ${conflict.value.recovery}`
          : conflict.value.message;
        return new CliFailure(4, conflict.value.reason, message);
      }
    }
    if (error.status === 413) {
      return invalidArgs("Recording batch exceeds the 128 KiB limit.");
    }
    if (error.status === 503) {
      const unavailable = Schema.decodeUnknownOption(ServiceUnavailable)(
        error.body,
      );
      if (Option.isSome(unavailable)) {
        return new CliFailure(
          1,
          unavailable.value.reason,
          unavailable.value.message,
        );
      }
    }
  }
  return asCliFailure(error);
}

export type DiagnosticsSettings = Parameters<CommandHost["local"]>[0] &
  Parameters<typeof selectedSession>[1];

export type DiagnosticsOwnerScope = ReturnType<
  Awaited<
    ReturnType<ReturnType<CommandHost["local"]>["connect"]>
  >["client"]["setScope"]
>;

export async function scopedDiagnosticsOwner<A>(
  host: CommandHost,
  cfg: DiagnosticsSettings,
  run: (scope: DiagnosticsOwnerScope) => Promise<A>,
): Promise<A> {
  const local = host.local(cfg);
  const credential = selectedSession(local.database, cfg).read();
  const { client } = await local.connect();
  const scope = client.setScope({ credential, profile: null });
  try {
    return await run(scope);
  } catch (error) {
    throw diagnosticsFailure(error);
  } finally {
    client.signOut();
  }
}

async function readDiagnosticsSnapshot(
  host: CommandHost,
  scope: DiagnosticsOwnerScope,
  detail: boolean,
  signal?: AbortSignal,
) {
  const { body } = await scope.request(
    (api) =>
      api.diagnostics.read({
        query: detail ? { detail: "true" } : {},
      }),
    host.trace.request(signal),
  );
  return body;
}

async function runPollLoop(
  host: CommandHost,
  cfg: DiagnosticsSettings,
  options: {
    readonly detail: boolean;
    readonly intervalMs: number;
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
  try {
    if (runtime.signal?.aborted) return;
    await scopedDiagnosticsOwner(host, cfg, async (scope) => {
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
) {
  const diagnostics = Command.make(
    "diagnostics",
    {
      detail: booleanFlag("detail"),
      follow: booleanFlag("follow"),
      interval: Flag.String("interval").pipe(Flag.optional),
    },
    (input) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const opts = yield* Effect.try({
          try: () => parseDiagnosticsOptions(input),
          catch: asCliFailure,
        });
        if (!opts.follow) {
          const snapshot = yield* Effect.tryPromise({
            try: () =>
              scopedDiagnosticsOwner(host, cfg, (scope) =>
                readDiagnosticsSnapshot(host, scope, opts.detail),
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
                render: (snapshot) =>
                  renderDiagnostics(snapshot, cfg.format, true),
              },
              runtime,
            ),
          catch: asCliFailure,
        });
      }),
  ).pipe(withGuide("diagnostics"));

  const top = Command.make(
    "top",
    {
      detail: booleanFlag("detail"),
      interval: Flag.String("interval").pipe(Flag.optional),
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
