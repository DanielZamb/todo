import { runRecorderWorker } from "@todo/profiler/recorder";
import { Console, Effect } from "effect";
import { initializeEngine } from "./initialize-engine.ts";
import { initializeRecording } from "./recording.ts";

declare const TODO_BUILD_ID: string;

const build = typeof TODO_BUILD_ID === "string" ? TODO_BUILD_ID : "dev";

if (!runRecorderWorker()) {
  await Effect.runPromise(
    Effect.try(initializeEngine).pipe(
      Effect.matchEffect({
        onFailure: ({ cause }) =>
          Effect.andThen(
            Console.error(
              `todo-server: ${cause instanceof Error ? cause.message : String(cause)}`,
            ),
            Effect.sync(() => {
              process.exitCode = 78;
            }),
          ),
        onSuccess: (initialized) =>
          Effect.promise(async () => {
            const recording = initializeRecording(
              new URL(import.meta.url),
              build,
              initialized,
            );
            await Effect.runPromise(
              Console.log(
                JSON.stringify({
                  name: "todo-server",
                  build,
                  state: "skeleton",
                  engine: initialized.engine,
                }),
              ),
            );
            try {
              const receipt = await recording?.startup;
              if (!recording || (receipt && receipt.kind !== "stored")) {
                await Effect.runPromise(
                  Console.error("todo-server: recording unavailable"),
                );
              }
            } finally {
              await recording?.recorder.close();
            }
          }),
      }),
    ),
  );
}
