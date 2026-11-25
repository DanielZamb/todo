import { runCli } from "./program.ts";

declare const TODO_BUILD_ID: string;

process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EPIPE") process.exit(0);
});

const build = typeof TODO_BUILD_ID === "string" ? TODO_BUILD_ID : "dev";
process.exitCode = await runCli(process.argv.slice(2), build);
