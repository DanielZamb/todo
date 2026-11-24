import { homedir } from "node:os";
import { CONTRACT_ID } from "@todo/contract";
import { formatServerVersion } from "@todo/contract/lifecycle";
import { runRecorderWorker } from "@todo/profiler/recorder";
import { Cause, Effect, Exit } from "effect";
import { parseCommand } from "./command.ts";
import { serverConfig } from "./config.ts";
import { initializeEngine } from "./initialize-engine.ts";
import { lifecycleRefusalLine } from "./lifecycle/failure.ts";
import { launchctl } from "./lifecycle/launchctl.ts";
import { runLifecycle } from "./lifecycle/run.ts";
import { serveTodo } from "./lifetime.ts";
import { runMigrateCommand } from "./migrate.ts";

declare const TODO_BUILD_ID: string;

const build = typeof TODO_BUILD_ID === "string" ? TODO_BUILD_ID : "dev";

function failed(error: unknown, code: number) {
  process.stderr.write(
    `todo-server: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = code;
}

async function lifecycle(verb: "install" | "uninstall" | "status") {
  const exit = await Effect.runPromiseExit(
    runLifecycle(verb, {
      platform: process.platform,
      uid: process.getuid?.(),
      env: process.env,
      home: homedir(),
      run: launchctl,
      build,
      contract: CONTRACT_ID,
      executable: process.execPath,
      compiled: Bun.main.startsWith("/$bunfs/"),
    }),
  );
  if (Exit.isFailure(exit)) {
    const cause = Cause.squash(exit.cause);
    const line = lifecycleRefusalLine(cause);
    if (line !== null) process.stdout.write(line);
    failed(cause, 1);
  } else process.stdout.write(`${JSON.stringify(exit.value)}\n`);
}

async function serve() {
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
  // What was asked is decided from argv alone, before the Engine, the
  // configuration, the service or any database is touched: `--version`, a usage
  // error and the lifecycle verbs run on a binary with no Engine beside it.
  const command = parseCommand(process.argv);
  if (command.kind === "version")
    process.stdout.write(
      `${formatServerVersion({ build, contract: CONTRACT_ID })}\n`,
    );
  else if (command.kind === "refused") failed(new Error(command.message), 1);
  else if (command.kind === "lifecycle") await lifecycle(command.verb);
  else if (command.kind === "migrate") runMigrateCommand(command.args);
  else await serve();
}
