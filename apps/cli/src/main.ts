import { runCli } from "./program.ts";

declare const TODO_BUILD_ID: string;

const build = typeof TODO_BUILD_ID === "string" ? TODO_BUILD_ID : "dev";
process.exitCode = await runCli(process.argv.slice(2), build);
