import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { loadScenario } from "../../src/index.ts";
import {
  boundary,
  controlledScenario,
  lookupScenario,
} from "../../test/electron-fixture.ts";

const [search, complete] = process.argv.slice(2);
assert.ok(search && complete);

const roots: string[] = [];
const afterCleanup = (root: string) => roots.push(root);
const report = (proof: unknown) =>
  console.log(
    JSON.stringify({
      boundary,
      evidence: "controlled Chromium pipe fixture",
      proof,
    }),
  );

for (const file of [search, complete]) {
  const result = await controlledScenario(await loadScenario(file), {
    afterCleanup,
  });
  assert.equal(result.kind, "passed");
  assert.equal(result.boundary, boundary);
  report(result);
}
const expected = [
  ["Search task", false, 'Missing role "textbox" and name "Search task"'],
  [
    "Search tasks",
    true,
    'Ambiguous role "textbox" and name "Search tasks" (2 matches)',
  ],
] as const;
for (const [name, duplicate, message] of expected) {
  const result = await controlledScenario(
    lookupScenario("click", "textbox", name),
    { duplicate, afterCleanup },
  );
  assert.ok(result.kind === "failed");
  assert.deepEqual(result.failure, {
    kind: "driver",
    step: "lookup",
    surface: "electron",
    message,
  });
  assert.deepEqual(result.steps, []);
  report(result);
}
const aborted = await controlledScenario(
  lookupScenario("read", "textbox", "Search tasks"),
  {
    abortAtRead: new AbortController(),
    afterCleanup,
  },
);
assert.ok(aborted.kind === "failed");
assert.deepEqual(aborted.failure, {
  kind: "aborted",
  step: "lookup",
  message: "controlled cancellation",
});
report(aborted);

assert.equal(new Set(roots).size, 5);
assert.deepEqual(roots.map(existsSync), [false, false, false, false, false]);
report({ releasedScenarioRoots: 5 });
