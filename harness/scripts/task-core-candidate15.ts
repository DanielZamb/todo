import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { Schema } from "effect";
import { withCleanup } from "../src/cleanup-error.mjs";
import {
  type Candidate15Runner,
  type Candidate15Session,
  cliDriver,
  decodeScenario,
  httpDriver,
  loadScenario,
  runScenario,
  type Scenario,
  type ScenarioResult,
  type ScenarioStep,
  sseDriver,
  withCandidate15Runner,
} from "../src/index.ts";
import { bindPointer, JsonPointer } from "../src/scenario-pointer.ts";

const [binDirectory, evidenceDirectory] = process.argv.slice(2);
assert.ok(binDirectory && isAbsolute(binDirectory));
assert.ok(evidenceDirectory && isAbsolute(evidenceDirectory));
assert.equal(statSync(evidenceDirectory).mode & 0o077, 0);
const evidenceRoot = evidenceDirectory;
const receipt: unknown = JSON.parse(
  readFileSync(join(binDirectory, "receipt.json"), "utf8"),
);
assert.ok(receipt && typeof receipt === "object" && "identity" in receipt);

const interrupted = new AbortController();
for (const name of ["SIGINT", "SIGTERM"] as const)
  process.once(name, () => interrupted.abort(new Error(name)));
const signal = AbortSignal.any([
  interrupted.signal,
  AbortSignal.timeout(90_000),
]);
const roots = new Set<string>();
const ports = new Set<number>();
const groups = new Map<number, { remaining: number; unreaped: number }>();
const report = (entry: unknown) => console.log(JSON.stringify(entry));
const pointer = Schema.decodeUnknownSync(JsonPointer);

const negatives = [
  {
    id: "wrong-title",
    step: "show",
    path: "/body/title",
    actual: "Task core fixture",
    change: (step: ScenarioStep) => ({
      ...step,
      expect: step.expect.map((check) =>
        check.path === "/body/title"
          ? { path: check.path, value: "Wrong Task title" }
          : check,
      ),
    }),
  },
  {
    id: "wrong-id",
    step: "show",
    path: "/status",
    actual: 404,
    change: (step: ScenarioStep) => ({
      ...step,
      input: bindPointer(
        step.input,
        pointer("/segments/3"),
        "00000000-0000-4000-8000-000000000001",
      ),
      bindings:
        step.bindings?.filter(({ inputPath }) => inputPath !== "/segments/3") ??
        [],
    }),
  },
  {
    id: "current-version-instead-of-stale",
    step: "stale-edit",
    path: "/status",
    actual: 200,
    change: (step: ScenarioStep) => ({
      ...step,
      bindings:
        step.bindings?.map((binding) =>
          binding.inputPath === "/json/from_version"
            ? { ...binding, step: "edit" }
            : binding,
        ) ?? [],
    }),
  },
  {
    id: "wrong-frame-sequence",
    step: "edited",
    path: "/frame/id",
    actual: undefined,
    change: (step: ScenarioStep) => ({
      ...step,
      expect: step.expect.map((check) =>
        check.path === "/frame/id"
          ? {
              path: check.path,
              bytes: [
                {
                  step: "create",
                  path: pointer("/body/operation_position/seq"),
                },
              ],
            }
          : check,
      ),
    }),
  },
] satisfies readonly {
  id: string;
  step: string;
  path: string;
  actual: string | number | undefined;
  change(step: ScenarioStep): ScenarioStep;
}[];

function withSession<A>(
  runner: Candidate15Runner,
  use: (session: Candidate15Session) => Promise<A>,
) {
  return runner.withSession(async (session) => {
    const root = dirname(session.home);
    assert.ok(!roots.has(root), "Scenario reused a scratch root");
    assert.ok(existsSync(session.database));
    roots.add(root);
    return use(session);
  });
}

function save(scenario: Scenario, run: string, result: ScenarioResult) {
  const path = `${scenario.id}-${run}.json`;
  writeFileSync(join(evidenceRoot, path), JSON.stringify(result), {
    mode: 0o600,
    flag: "wx",
  });
  const failure = result.kind === "failed" ? result.failure : undefined;
  report({
    scenario: scenario.id,
    run,
    result: result.kind,
    steps: result.steps.length,
    evidence: path,
    ...(failure && {
      failure: failure.kind,
      ...("step" in failure && { step: failure.step }),
      ...(failure.kind === "assertion" && {
        paths: failure.differences.map(({ path }) => path),
      }),
    }),
  });
}

const run = async () => {
  await withCandidate15Runner(
    {
      binDirectory,
      signal,
      onIsolation: console.log,
      onListen(pgid, port) {
        ports.add(port);
        report({ pgid, port });
      },
      onGroupExit(pgid, remaining, unreaped) {
        groups.set(pgid, { remaining, unreaped });
        report({ pgid, remaining, unreaped });
      },
    },
    async (runner) => {
      assert.deepEqual(runner.identity, receipt.identity);
      report({ identity: runner.identity });
      const drivers = {
        http: httpDriver,
        cli: cliDriver(),
        sse: sseDriver((stream, item) => report({ stream, ...item })),
      };
      const options = {
        drivers,
        signal,
        withSession: <A>(use: (session: Candidate15Session) => Promise<A>) =>
          withSession(runner, use),
      };
      let completed = 0;
      for (const name of ["http", "cli"]) {
        const scenario = await loadScenario(
          new URL(
            `../fixtures/m1-9/m1-9-${name}-task-core.json`,
            import.meta.url,
          ),
        );
        for (const run of ["first", "repeat"]) {
          const result = await runScenario(scenario, options);
          save(scenario, run, result);
          if (result.kind === "passed") completed++;
        }
        if (name === "http") {
          for (const { id, step, path, actual, change } of negatives) {
            const altered = decodeScenario({
              ...scenario,
              steps: scenario.steps.map((item) =>
                item.id === step ? change(item) : item,
              ),
            });
            const result = await runScenario(altered, options);
            save(scenario, id, result);
            assert.equal(result.kind, "failed");
            assert.equal(result.failure.kind, "assertion");
            assert.equal(result.failure.step, step);
            const difference = result.failure.differences.find(
              (item) => item.path === path,
            );
            assert.ok(difference && difference.actual.kind === "value");
            if (actual === undefined) {
              assert.equal(typeof difference.actual.value, "string");
              assert.notEqual(difference.actual.value, difference.expected);
            } else {
              assert.equal(difference.actual.value, actual);
            }
            report({
              sensitivity: id,
              scenarioSha256: createHash("sha256")
                .update(JSON.stringify(altered))
                .digest("hex"),
              result: "expected assertion failure",
            });
          }
        }
      }
      assert.equal(completed, 4, "Both Task core Scenarios must pass twice");
    },
  );
  assert.equal(roots.size, 8);
  assert.equal(ports.size, 8);
};

await withCleanup(run, () => {
  for (const root of roots) assert.equal(existsSync(root), false, root);
  for (const members of groups.values())
    assert.deepEqual(members, { remaining: 0, unreaped: 0 });
  report({
    releasedSessions: roots.size,
    distinctPorts: ports.size,
    endedGroups: groups.size,
  });
});
