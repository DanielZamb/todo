// Runs one pair of every two-sided Scenario that compares an Operation-log position, on candidate 15 and a rewrite build.
// usage: bun harness/scripts/position-batch.ts <candidate bin dir> <rewrite bin dir> <build receipt> <batch dir>
//          [--only id,id,...] [--dry] [--allow-missing] [--timeout-seconds N]
// The Scenarios come from position-scenarios.ts (the authority), each runs through the runner position-runners.ts names for it,
// and the batch stops at the first pair that is not `matched`. The batch dir must not exist: it is created (0700) and holds one
// folder per runner, position-batch.jsonl and summary.json. Nothing is deleted. A Scenario with no runner is reported as
// `no-runner` and makes the exit code 4 unless --allow-missing is given. --dry prints the commands and runs nothing.
// Exit: 0 every pair matched (and none missing, or --allow-missing), 1 a pair did not match, 2 bad arguments, 4 a Scenario
// has no runner. The window script around it holds the 14310 lease and checks the disk, ~/.todo and the builds.
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runBatch, spawnToFiles } from "../src/position-batch.ts";
import { runners } from "../src/position-runners.ts";
import { listPositionScenarios } from "../src/position-scenarios.ts";
import { readRewriteBuild } from "../src/rewrite/build.ts";

const usage =
  "usage: position-batch.ts <candidate bin dir> <rewrite bin dir> <build receipt> <batch dir> [--only id,id] [--dry] [--allow-missing] [--timeout-seconds N]";
const args = process.argv.slice(2);
const flags = new Map<string, string | true>();
const positional: string[] = [];
for (let at = 0; at < args.length; at += 1) {
  const arg = args[at] ?? "";
  if (arg === "--dry" || arg === "--allow-missing") flags.set(arg, true);
  else if (arg === "--only" || arg === "--timeout-seconds") {
    const value = args[at + 1];
    if (value === undefined) {
      console.error(usage);
      process.exit(2);
    }
    flags.set(arg, value);
    at += 1;
  } else if (arg.startsWith("--")) {
    console.error(`${usage}\nunknown flag ${arg}`);
    process.exit(2);
  } else positional.push(arg);
}
const [candidate, rewrite, receipt, folder] = positional;
if (
  positional.length !== 4 ||
  !candidate ||
  !rewrite ||
  !receipt ||
  !folder ||
  ![candidate, rewrite, receipt, folder].every((path) => isAbsolute(path))
) {
  console.error(`${usage}\nSupply four absolute paths.`);
  process.exit(2);
}
const timeoutSeconds = Number(flags.get("--timeout-seconds") ?? 300);
if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 1) {
  console.error(`${usage}\n--timeout-seconds takes a positive whole number.`);
  process.exit(2);
}
const only = flags.get("--only");
const build = readRewriteBuild(rewrite, receipt);
const repo = fileURLToPath(new URL("../..", import.meta.url)).replace(
  /\/$/u,
  "",
);
try {
  const { code, stoppedAt } = await runBatch({
    scenarios: listPositionScenarios(),
    runners,
    context: {
      repo,
      candidate,
      rewrite,
      receipt,
      source: build.source,
      contract: build.contract,
    },
    folder,
    ...(typeof only === "string" && { only: only.split(",") }),
    allowMissing: flags.get("--allow-missing") === true,
    dry: flags.get("--dry") === true,
    spawn: spawnToFiles(),
    forbidden: [join(homedir(), ".todo")],
    timeoutMs: timeoutSeconds * 1000,
    print: (line) => console.log(line),
  });
  if (stoppedAt !== undefined) console.error(`stopped at ${stoppedAt}`);
  process.exit(code);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(2);
}
