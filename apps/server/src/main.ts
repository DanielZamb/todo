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
