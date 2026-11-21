import { channel } from "node:diagnostics_channel";
import { runCli } from "../../src/program.ts";

channel("todo.cli.interaction").subscribe((event) => {
  process.stderr.write(`M4-2 interaction ${JSON.stringify(event)}\n`);
});
process.exitCode = await runCli(process.argv.slice(2), "dev");
