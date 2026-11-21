import { Effect } from "effect";
import { openAuthorityRuntime } from "../../src/provisioning/runtime.ts";

const path = process.argv[2];
if (!path) throw new Error("Expected scratch database path");
await Effect.runPromise(
  Effect.scoped(
    Effect.gen(function* () {
      const { provisioning, store } = yield* openAuthorityRuntime({
        path,
        walByteLimit: 64 * 1024 * 1024,
      });
      process.stdout.write(
        JSON.stringify({
          socket: provisioning.path,
          engine: store.engine.version,
        }) + "\n",
      );
      yield* Effect.promise(
        () =>
          new Promise<void>((resolve) => {
            process.once("SIGTERM", () => resolve());
          }),
      );
    }),
  ).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        process.stderr.write(
          "todo-server: " +
            (error instanceof Error ? error.message : "startup failed") +
            "\n",
        );
        process.exitCode = 78;
      }),
    ),
  ),
);
