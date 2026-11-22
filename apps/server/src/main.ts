import { runRecorderWorker } from "@todo/profiler/recorder";
import { Cause, Effect, Exit } from "effect";
import { serverConfig } from "./config.ts";
import { initializeEngine } from "./initialize-engine.ts";
import { serveTodo } from "./lifetime.ts";

declare const TODO_BUILD_ID: string;

const build = typeof TODO_BUILD_ID === "string" ? TODO_BUILD_ID : "dev";

function failed(error: unknown, code: number) {
  process.stderr.write(
    `todo-server: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = code;
}

if (!runRecorderWorker()) {
  // The CLI starts the server detached and destroys its end of stderr once the
  // server is up, so a later stderr write fails with EPIPE. Bun raises that as an
  // unhandled `error` event on process.stderr; the process exits 1 at its next
  // exit, and may stop at once. stderr is a diagnostic channel: whatever fails on
  // it (EPIPE, EBADF, ENOSPC), losing a line must never stop a serving server or
  // change its exit code, so every stderr error is ignored. Nothing is logged:
  // stderr is the only place to log. This is the server's thread only: the
  // recorder's worker re-enters this file, writes no stderr and is left untouched.
  process.stderr.on("error", () => undefined);
  const engine = Effect.runSyncExit(
    Effect.try({
      try: initializeEngine,
      catch: (cause) => cause,
    }),
  );
  if (Exit.isFailure(engine)) failed(Cause.squash(engine.cause), 78);
  else {
    const exit = await Effect.runPromiseExit(
      Effect.try({
        try: () => serverConfig(process.env),
        catch: (cause) => cause,
      }).pipe(
        Effect.flatMap((config) =>
          serveTodo(new URL(import.meta.url), build, engine.value, config),
        ),
      ),
    );
    if (Exit.isFailure(exit)) failed(Cause.squash(exit.cause), 1);
  }
}
