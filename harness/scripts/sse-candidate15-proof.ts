import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Schema } from "effect";
import {
  type Candidate15Runner,
  type Candidate15Session,
  httpDriver,
  loadScenario,
  runScenario,
  type Scenario,
  type ScenarioResult,
  type SseEvidence,
  sseDriver,
  withCandidate15Runner,
} from "../src/index.ts";
import { JsonPointer, readPointer } from "../src/scenario-pointer.ts";

const [mode, binDirectory, ...extra] = process.argv.slice(2);
if (mode !== "--built" || !binDirectory || extra.length > 0)
  throw new Error(
    "Usage: sse-candidate15-proof.ts --built <retained bin directory>",
  );
const identity = {
  source: "d9a9ef9a8f7f1c49ba309025d33016471389669f",
  sha256: {
    cli: "fff88ee1700f96b41af5caa381f60e8dd0717ae2129ca9263bbe256ed893a1b3",
    server: "e7a4950796a41fd034fbf3ab0cace927cbb83026807ad74e8e0e980eea0d41e1",
  },
  version:
    "todo 0.1.0 build=d9a9ef9a8f7f1c49ba309025d33016471389669f contract=4c932cfc8b3dea7c53565e421b9f0c583c3b43e064d69b6034b76cfdde5cc0bc",
};
const receipt = JSON.parse(
  readFileSync(join(binDirectory, "receipt.json"), "utf8"),
);
assert.deepEqual(receipt.identity, identity);
console.log(JSON.stringify({ kind: "candidate15-receipt", identity }));

const document = await loadScenario(
  new URL("../fixtures/m1-6/raw-events.json", import.meta.url),
);
const pointer = Schema.decodeUnknownSync(JsonPointer);
const interrupted = new AbortController();
for (const name of ["SIGINT", "SIGTERM"] as const)
  process.once(name, () => interrupted.abort(new Error(name)));
const signal = AbortSignal.any([
  interrupted.signal,
  AbortSignal.timeout(60_000),
]);

const roots: string[] = [];
const ports: number[] = [];
const groups = new Map<number, { remaining: number; unreaped: number }>();
const streamReceipts: { port: number | undefined; evidence: SseEvidence }[] =
  [];
const sse = sseDriver((stream, evidence) => {
  streamReceipts.push({ port: ports.at(-1), evidence });
  console.log(JSON.stringify({ stream, ...evidence }));
});

function withSession<A>(
  runner: Candidate15Runner,
  passphrase: string,
  use: (session: Candidate15Session) => Promise<A>,
) {
  return runner.withSession(async (session) => {
    const root = dirname(session.home);
    assert.ok(!roots.includes(root), "Session reused its scratch HOME");
    roots.push(root);
    assert.ok(existsSync(session.database));
    for (const profile of ["fixture-alpha", "fixture-bravo"]) {
      const primary = profile === "fixture-alpha";
      const argv = [
        "--profile",
        profile,
        "--format",
        "json",
        "init",
        ...(primary ? ["--password-stdin"] : []),
      ];
      const init = await session.cli(
        argv,
        primary ? { stdin: `${passphrase}\n` } : {},
      );
      console.log(JSON.stringify({ kind: "setup", argv, ...init }));
      assert.equal(init.exitCode, 0, "Scratch Profile init failed");
      assert.equal(JSON.parse(init.stdout).status, "initialized");
    }
    const published = await httpDriver({
      session,
      signal,
      input: { kind: "openapi" },
    });
    const media =
      "/body/paths/~1profiles~1{profile}~1events/get/responses/200/content/text~1event-stream";
    const declarations = Schema.decodeUnknownSync(Schema.Array(Schema.Json))(
      readPointer(published, pointer(`${media}/schema/anyOf`)),
    );
    console.log(
      JSON.stringify({
        kind: "served-openapi",
        sha256: readPointer(published, pointer("/sha256")),
        events: declarations.map((variant) => ({
          event: readPointer(variant, pointer("/properties/event/enum/0")),
          hasContentSchema:
            readPointer(variant, pointer("/properties/data/contentSchema")) !==
            undefined,
        })),
        failureEvent: readPointer(
          published,
          pointer(`${media}/x-effect-stream/failureEvent`),
        ),
        hasCauseSchema:
          readPointer(
            published,
            pointer(`${media}/x-effect-stream/causeSchema`),
          ) !== undefined,
      }),
    );
    return use(session);
  });
}

function observe(result: ScenarioResult, step: string, path: string) {
  const observation = result.steps.find(({ id }) => id === step);
  assert.ok(observation, step);
  return readPointer(observation.observed, pointer(path));
}

function credentials(scenario: Scenario, passphrase: string) {
  return {
    ...scenario,
    steps: scenario.steps.map((step) =>
      step.id === "sign-in"
        ? {
            ...step,
            input: {
              kind: "request",
              method: "POST",
              path: "/auth/sessions",
              json: { passphrase },
            },
          }
        : step,
    ),
  };
}

try {
  await withCandidate15Runner(
    {
      binDirectory,
      signal,
      onIsolation: console.log,
      onListen(pgid, port) {
        ports.push(port);
        console.log(JSON.stringify({ kind: "listener", pgid, port }));
      },
      onGroupExit(pgid, remaining, unreaped) {
        groups.set(pgid, { remaining, unreaped });
        console.log(
          JSON.stringify({ kind: "group", pgid, remaining, unreaped }),
        );
      },
    },
    async (runner) => {
      assert.deepEqual(runner.identity, identity);
      const passphrase = randomUUID();
      const result = await runScenario<Candidate15Session>(
        credentials(document, passphrase),
        {
          signal,
          drivers: { sse, http: httpDriver },
          withSession: (use) => withSession(runner, passphrase, use),
        },
      );
      for (const { id, surface, observed } of result.steps) {
        if (surface === "sse")
          assert.equal(
            readPointer(observed, pointer("/headers/x-todo-contract-major")),
            undefined,
            id,
          );
        if (id !== "sign-in")
          console.log(JSON.stringify({ kind: "observation", id, observed }));
      }
      if (result.kind === "failed")
        throw new Error(`Scenario failed: ${JSON.stringify(result.failure)}`);

      const value = (step: string, path: string) => observe(result, step, path);
      const profile = value("profiles", "/body/0/id");
      const ordered = [
        ["create", "created"],
        ["edit", "edited"],
        ["write-fence", "fence"],
        ["write-new-generation", "new-generation"],
        ["write-next", "next"],
      ] as const;
      for (const [write, frame] of ordered) {
        const seq = value(write, "/body/operation_position/seq");
        assert.equal(typeof seq, "number", write);
        assert.equal(value(frame, "/frame/id"), String(seq), frame);
        assert.equal(value(frame, "/frame/data/seq"), seq, frame);
        assert.equal(value(frame, "/frame/data/profile"), profile, frame);
        assert.equal(value(frame, "/lastEventId"), String(seq), frame);
      }
      const history = value("history", "/body");
      assert.ok(Array.isArray(history));
      const refused = history.find(
        (entry) => readPointer(entry, pointer("/outcome")) === "rejected",
      );
      assert.ok(refused);
      const refusedSeq = readPointer(refused, pointer("/seq"));
      const foreignSeq = value("write-foreign", "/body/operation_position/seq");
      const lastSeen = value("edited", "/frame/data/seq");
      const fence = value("fence", "/frame/data/seq");
      assert.ok(
        typeof lastSeen === "number" &&
          typeof refusedSeq === "number" &&
          typeof foreignSeq === "number" &&
          typeof fence === "number" &&
          lastSeen < refusedSeq &&
          refusedSeq < foreignSeq &&
          foreignSeq < fence,
      );
      const generation = value("restore", "/body/generation");
      const restoreSeq = value("restore", "/body/operation_position/seq");
      assert.equal(typeof generation, "string");
      assert.notEqual(generation, "initial");
      assert.equal(typeof restoreSeq, "number");
      for (const frame of [
        "live-reload",
        "stale-reload",
        "ahead-reload",
        "missing-reload",
      ])
        assert.deepEqual(value(frame, "/frame"), {
          event: "reload",
          data: { generation, seq: restoreSeq },
        });
      assert.equal(
        value("resumed-ready", "/lastEventId"),
        value("created", "/frame/id"),
      );
      assert.equal(
        value("final-ready", "/lastEventId"),
        value("new-generation", "/frame/id"),
      );
      console.log(
        JSON.stringify({
          scenario: result.scenarioId,
          steps: result.steps.length,
          result: result.kind,
        }),
      );

      const cancelled = new AbortController();
      const abortSignal = AbortSignal.any([signal, cancelled.signal]);
      const abortPassphrase = randomUUID();
      const abortFixture = credentials(document, abortPassphrase);
      const abort = await runScenario<Candidate15Session>(
        {
          id: "m1-6-abort-after-ready",
          steps: abortFixture.steps.filter(({ id }) =>
            ["sign-in", "profiles", "open", "ready"].includes(id),
          ),
          normalize: [],
        },
        {
          signal: abortSignal,
          withSession: (use) => withSession(runner, abortPassphrase, use),
          drivers: {
            http: httpDriver,
            async sse(context) {
              const observed = await sse(context);
              if (
                typeof observed === "object" &&
                observed &&
                "frame" in observed
              ) {
                assert.deepEqual(readPointer(observed, pointer("/frame")), {
                  event: "ready",
                  data: null,
                });
                cancelled.abort(new Error("fixture cancelled after ready"));
              }
              return observed;
            },
          },
        },
      );
      assert.deepEqual(abort.kind === "failed" && abort.failure, {
        kind: "aborted",
        step: "ready",
        message: "fixture cancelled after ready",
      });
      assert.equal(roots.length, 2);
      console.log(
        JSON.stringify({
          scenario: abort.scenarioId,
          result: "expected abort",
        }),
      );
    },
  );
} finally {
  for (const root of roots) assert.equal(existsSync(root), false, root);
  for (const members of groups.values())
    assert.deepEqual(members, { remaining: 0, unreaped: 0 });
  for (const { port, evidence: item } of streamReceipts) {
    if (item.kind !== "started") continue;
    assert.equal(item.port, port);
    assert.deepEqual(groups.get(item.pgid), { remaining: 0, unreaped: 0 });
    assert.ok(
      streamReceipts.some(
        ({ evidence }) =>
          evidence.kind === "stopped" && evidence.pgid === item.pgid,
      ),
    );
  }
  console.log(
    JSON.stringify({ released: roots.length, emptyGroups: groups.size }),
  );
}
