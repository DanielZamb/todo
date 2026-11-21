import { Console, Effect } from "effect";

declare const TODO_BUILD_ID: string;

const build = typeof TODO_BUILD_ID === "string" ? TODO_BUILD_ID : "dev";

Effect.runPromise(
  Console.log(
    JSON.stringify({ name: "todo-server", build, state: "skeleton" }),
  ),
);
