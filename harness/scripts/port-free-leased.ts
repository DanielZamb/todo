import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { binderChains, readTree, renderLeased } from "../src/binder-reach.ts";

// P1 13717444: the list of test files that need the 14310 lease, as the code gives it (harness/src/binder-reach.ts).
//   bun harness/scripts/port-free-leased.ts          exits 1 if harness/test/support/leased.json is not what the code gives
//   bun harness/scripts/port-free-leased.ts --write  writes it
// harness/test/port-free-membership.test.ts runs the same comparison, and says to run this with --write when it fails.
const repository = fileURLToPath(new URL("../../", import.meta.url));
const file = `${repository}harness/test/support/leased.json`;
const text = renderLeased(binderChains(readTree(repository)));
if (process.argv.includes("--write")) {
  writeFileSync(file, text);
  console.log("wrote harness/test/support/leased.json");
} else if (!existsSync(file) || readFileSync(file, "utf8") !== text) {
  console.error(
    "harness/test/support/leased.json is stale: run bun harness/scripts/port-free-leased.ts --write",
  );
  process.exit(1);
} else console.log("harness/test/support/leased.json is current");
