// Prints every two-sided Scenario that compares an Operation-log position, with the steps that do it.
// usage: bun harness/scripts/position-scenarios.ts [--why] [--count]
//   (no flag)  one line per Scenario: id<TAB>step,step,...
//   --why      one line per step: id<TAB>step<TAB>the rules that matched (see positionRules in src/position-scenarios.ts)
//   --count    one line: how many Scenarios and how many steps
// It reads harness/scenarios/*.json only: no build, no port, no HOME. The output is deterministic, and
// harness/test/position-scenarios.test.ts pins it, so a new position-comparing Scenario is added there on purpose.
import {
  formatPositionScenarios,
  listPositionScenarios,
} from "../src/position-scenarios.ts";

const flags = process.argv.slice(2);
const unknown = flags.filter((flag) => flag !== "--why" && flag !== "--count");
if (unknown.length > 0) {
  console.error(
    "usage: position-scenarios.ts [--why] [--count]  (unknown: " +
      `${unknown.join(" ")})`,
  );
  process.exit(2);
}
const scenarios = listPositionScenarios();
if (flags.includes("--count"))
  console.log(
    `${scenarios.length} Scenarios, ${scenarios.reduce((n, { steps }) => n + steps.length, 0)} steps`,
  );
else
  process.stdout.write(
    formatPositionScenarios(scenarios, flags.includes("--why")),
  );
