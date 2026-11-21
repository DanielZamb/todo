import { loadPackagedEngine } from "@todo/store";
import { Console, Effect } from "effect";

declare const TODO_BUILD_ID: string;

const build = typeof TODO_BUILD_ID === "string" ? TODO_BUILD_ID : "dev";

await Effect.runPromise(
  Effect.try(loadPackagedEngine).pipe(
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
      onSuccess: (engine) =>
        Console.log(
          JSON.stringify({
            name: "todo-server",
            build,
            state: "skeleton",
            engine,
          }),
        ),
    }),
  ),
);
