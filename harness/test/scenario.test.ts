import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it } from "@effect/vitest";
import type { Schema } from "effect";
import { withCleanup } from "../src/cleanup-error.mjs";
import {
  loadScenario,
  runScenario,
  type ScenarioDriver,
  ScenarioValidationError,
} from "../src/index.ts";

type Json = Schema.Json;
type Session = { seen: Json[] };

function target() {
  const sessions: Session[] = [];
  const released: Session[] = [];
  const echo: ScenarioDriver<Session> = async ({ input, session }) => {
    session.seen.push(input);
    return input;
  };
  async function withSession<A>(use: (session: Session) => Promise<A>) {
    const session: Session = { seen: [] };
    sessions.push(session);
    try {
      return await use(session);
    } finally {
      released.push(session);
    }
  }
  return {
    sessions,
    released,
    withSession,
    drivers: { http: echo, cli: echo },
  };
}

const step = (id: string, input: Json) => ({
  id,
  surface: "http",
  input,
  expect: [],
});

async function expectInvalid(document: unknown, reason: RegExp) {
  const backend = target();
  const run = runScenario(document, backend);
  await expect(run).rejects.toBeInstanceOf(ScenarioValidationError);
  await expect(run).rejects.toThrow(reason);
  expect(backend.sessions).toEqual([]);
}

describe("Scenario validation before acquiring a session", () => {
  it("loads a JSON fixture with named public steps in order", async () => {
    await expect(
      loadScenario(
        new URL("../fixtures/m1-3/compiled-health.json", import.meta.url),
      ),
    ).resolves.toMatchObject({
      id: "m1-3-compiled-health",
      steps: [
        {
          id: "http-health",
          surface: "http",
          input: { kind: "request", method: "GET", path: "/health" },
          capture: ["/body/build"],
        },
        {
          id: "cli-version",
          surface: "cli",
          input: { argv: ["--version"], output: "bytes" },
        },
      ],
      normalize: [],
    });
  });

  it("rejects unknown fields in a later step before running any step", async () => {
    await expectInvalid(
      {
        id: "bad-step",
        steps: [
          step("first", null),
          { ...step("second", null), callback: "fetch()" },
        ],
        normalize: [],
      },
      /Scenario "bad-step".*callback/s,
    );
  });

  it("rejects a Scenario with no steps", async () => {
    await expectInvalid(
      { id: "empty-scenario", steps: [], normalize: [] },
      /Scenario "empty-scenario".*steps/s,
    );
  });

  it("rejects duplicate step ids", async () => {
    await expectInvalid(
      {
        id: "duplicate",
        steps: [step("first", null), step("first", null)],
        normalize: [],
      },
      /Scenario "duplicate": Duplicate step id "first"/,
    );
  });

  it("rejects wildcard normalization even with a literal assertion beside it", async () => {
    await expectInvalid(
      {
        id: "wildcard",
        steps: [
          {
            ...step("first", {
              rows: [{ id: "generated" }, { id: "changed" }],
            }),
            expect: [{ path: "/rows/1/id", value: "fixed" }],
          },
        ],
        normalize: [{ step: "first", path: "/rows/*/id" }],
      },
      /Scenario "wildcard".*exact JSON Pointer.*normalize/s,
    );
  });

  it("rejects whole-output normalization", async () => {
    await expectInvalid(
      {
        id: "root-mask",
        steps: [step("first", null)],
        normalize: [{ step: "first", path: "" }],
      },
      /Scenario "root-mask".*Cannot normalize the whole observation.*normalize/s,
    );
  });

  it("rejects a malformed escape in a normalization path", async () => {
    await expectInvalid(
      {
        id: "bad-escape",
        steps: [step("first", null)],
        normalize: [{ step: "first", path: "/a~2" }],
      },
      /Scenario "bad-escape".*exact JSON Pointer.*normalize/s,
    );
  });

  it("rejects normalization for an unknown step", async () => {
    await expectInvalid(
      {
        id: "unknown-step",
        steps: [step("first", null)],
        normalize: [{ step: "other", path: "/id" }],
      },
      /Scenario "unknown-step": normalize names unknown step "other"/,
    );
  });

  it("rejects a repeated normalization path for one step", async () => {
    await expectInvalid(
      {
        id: "duplicate-path",
        steps: [step("first", { id: 1 })],
        normalize: [
          { step: "first", path: "/id" },
          { step: "first", path: "/id" },
        ],
      },
      /Scenario "duplicate-path": normalize repeats "\/id" for step "first"/,
    );
  });

  it("rejects a reference to a later step", async () => {
    await expectInvalid(
      {
        id: "forward-reference",
        steps: [
          {
            ...step("first", [null]),
            bindings: [{ inputPath: "/0", step: "second", path: "/id" }],
          },
          step("second", { id: "later" }),
        ],
        normalize: [],
      },
      /Step "first" binds to "second", which must be an earlier step/,
    );
  });

  it("rejects binding over a literal input", async () => {
    await expectInvalid(
      {
        id: "bad-input-slot",
        steps: [
          step("first", { id: "a" }),
          {
            ...step("second", { id: "keep" }),
            bindings: [{ inputPath: "/id", step: "first", path: "/id" }],
          },
        ],
        normalize: [],
      },
      /Step "second" needs a null input slot at "\/id"/,
    );
  });

  it("rejects binding the same input slot twice", async () => {
    await expectInvalid(
      {
        id: "duplicate-slot",
        steps: [
          step("first", { id: "a", other: "b" }),
          {
            ...step("second", { id: null }),
            bindings: [
              { inputPath: "/id", step: "first", path: "/id" },
              { inputPath: "/id", step: "first", path: "/other" },
            ],
          },
        ],
        normalize: [],
      },
      /Step "second" repeats input slot "\/id"/,
    );
  });

  it("preflights Driver registration for every step", async () => {
    const backend = target();
    await expect(
      runScenario(
        {
          id: "driver-unavailable",
          steps: [
            step("first", null),
            { ...step("second", null), surface: "sse" },
          ],
          normalize: [],
        },
        backend,
      ),
    ).rejects.toThrow(
      /Scenario "driver-unavailable" step "second": no Driver registered for "sse"/,
    );
    expect(backend.sessions).toEqual([]);
  });
});

describe("Scenario execution", () => {
  it("runs ordered steps in one session and binds exact escaped scalar paths", async () => {
    const backend = target();
    const created = {
      rows: [{ "a/b": { "~1": "previous" } }, { "a/b": { "~1": "chosen" } }],
    };
    const result = await runScenario(
      {
        id: "ordered-workflow",
        steps: [
          {
            ...step("create", "create"),
            expect: [{ path: "/rows/0/a~1b/~01", value: "previous" }],
          },
          {
            ...step("read", { "lookup/id": [null] }),
            surface: "cli",
            bindings: [
              {
                inputPath: "/lookup~1id/0",
                step: "create",
                path: "/rows/1/a~1b/~01",
              },
            ],
            expect: [{ path: "", value: { "lookup/id": ["chosen"] } }],
          },
        ],
        normalize: [{ step: "create", path: "/rows/1/a~1b/~01" }],
      },
      {
        ...backend,
        drivers: {
          http: async ({ input, session }) => {
            session.seen.push(input);
            return created;
          },
          cli: async (context) => {
            created.rows.length = 0;
            return backend.drivers.cli(context);
          },
        },
      },
    );
    expect(result).toEqual({
      kind: "passed",
      scenarioId: "ordered-workflow",
      normalize: [{ step: "create", path: "/rows/1/a~1b/~01" }],
      steps: [
        {
          id: "create",
          surface: "http",
          observed: {
            rows: [
              { "a/b": { "~1": "previous" } },
              { "a/b": { "~1": "chosen" } },
            ],
          },
        },
        { id: "read", surface: "cli", observed: { "lookup/id": ["chosen"] } },
      ],
    });
    expect(backend.sessions).toEqual([
      { seen: ["create", { "lookup/id": ["chosen"] }] },
    ]);
    expect(backend.released).toEqual([
      { seen: ["create", { "lookup/id": ["chosen"] }] },
    ]);
  });

  it("asserts the neighboring literal, reports missing separately from null, and stops", async () => {
    const backend = target();
    const prior = await runScenario(
      {
        id: "prior-scenario",
        steps: [step("seed", "first session state")],
        normalize: [],
      },
      backend,
    );
    const result = await runScenario(
      {
        id: "changed-neighbor",
        steps: [
          {
            ...step("first", {
              rows: [{ id: "generated" }, { id: "changed" }],
              explicitNull: null,
            }),
            expect: [
              { path: "/rows/1/id", value: "fixed" },
              { path: "/missing", value: null },
              { path: "/explicitNull", value: null },
            ],
          },
          step("skipped", "must not run"),
        ],
        normalize: [{ step: "first", path: "/rows/0/id" }],
      },
      backend,
    );
    expect(prior.kind).toBe("passed");
    expect(result).toEqual({
      kind: "failed",
      scenarioId: "changed-neighbor",
      normalize: [{ step: "first", path: "/rows/0/id" }],
      steps: [
        {
          id: "first",
          surface: "http",
          observed: {
            rows: [{ id: "generated" }, { id: "changed" }],
            explicitNull: null,
          },
        },
      ],
      failure: {
        kind: "assertion",
        step: "first",
        differences: [
          {
            path: "/rows/1/id",
            expected: "fixed",
            actual: { kind: "value", value: "changed" },
          },
          { path: "/missing", expected: null, actual: { kind: "missing" } },
        ],
      },
    });
    expect(backend.released).toEqual([
      { seen: ["first session state"] },
      {
        seen: [
          {
            rows: [{ id: "generated" }, { id: "changed" }],
            explicitNull: null,
          },
        ],
      },
    ]);
  });

  it("refuses a normalization path to an observed object", async () => {
    const backend = target();
    const result = await runScenario(
      {
        id: "object-mask",
        steps: [step("first", { details: { literal: true } })],
        normalize: [{ step: "first", path: "/details" }],
      },
      backend,
    );
    expect(result).toMatchObject({
      kind: "failed",
      scenarioId: "object-mask",
      steps: [{ id: "first", observed: { details: { literal: true } } }],
      failure: { kind: "normalization", step: "first", path: "/details" },
    });
  });

  it("checks array indices literally and refuses missing normalized paths", async () => {
    const backend = target();
    const result = await runScenario(
      {
        id: "array-index",
        steps: [step("first", { rows: ["zero"] })],
        normalize: [{ step: "first", path: "/rows/00" }],
      },
      backend,
    );
    expect(result).toMatchObject({
      kind: "failed",
      scenarioId: "array-index",
      failure: { kind: "normalization", step: "first", path: "/rows/00" },
    });
  });

  it("declines non-scalar result bindings before calling the next Driver", async () => {
    const backend = target();
    const result = await runScenario(
      {
        id: "object-binding",
        steps: [
          step("first", { details: { key: "value" } }),
          {
            ...step("second", [null]),
            bindings: [{ inputPath: "/0", step: "first", path: "/details" }],
          },
        ],
        normalize: [],
      },
      backend,
    );
    expect(result).toMatchObject({
      kind: "failed",
      scenarioId: "object-binding",
      failure: {
        kind: "binding",
        step: "second",
        fromStep: "first",
        path: "/details",
      },
    });
    expect(backend.released).toEqual([
      { seen: [{ details: { key: "value" } }] },
    ]);
  });

  it("reports a Driver refusal and releases its session before returning", async () => {
    const backend = target();
    const result = await runScenario(
      {
        id: "refused",
        steps: [
          step("first", "denied"),
          { ...step("skipped", null), surface: "cli" },
        ],
        normalize: [],
      },
      {
        ...backend,
        drivers: {
          ...backend.drivers,
          http: async ({ input, session }) => {
            session.seen.push(input);
            throw new Error("route declined");
          },
        },
      },
    );
    expect(result).toEqual({
      kind: "failed",
      scenarioId: "refused",
      normalize: [],
      steps: [],
      failure: {
        kind: "driver",
        step: "first",
        surface: "http",
        message: "route declined",
      },
    });
    expect(backend.released).toEqual([{ seen: ["denied"] }]);
  });

  it("rejects a non-JSON Driver observation", async () => {
    const backend = target();
    const result = await runScenario(
      {
        id: "invalid-observation",
        steps: [step("first", null)],
        normalize: [],
      },
      { ...backend, drivers: { http: async () => ({ value: Infinity }) } },
    );
    expect(result).toMatchObject({
      kind: "failed",
      scenarioId: "invalid-observation",
      steps: [],
      failure: { kind: "driver", step: "first", surface: "http" },
    });
  });

  it("does not acquire a session for an already aborted run", async () => {
    const backend = target();
    const result = await runScenario(
      { id: "never-started", steps: [step("first", null)], normalize: [] },
      { ...backend, signal: AbortSignal.abort(new Error("cancelled early")) },
    );
    expect(result).toMatchObject({
      kind: "failed",
      scenarioId: "never-started",
      failure: { kind: "aborted", step: null, message: "cancelled early" },
    });
    expect(backend.sessions).toEqual([]);
  });

  it("releases the session and reports the active step when a Driver is aborted", async () => {
    const backend = target();
    const controller = new AbortController();
    const driverStarted = Promise.withResolvers<void>();
    const driverResult = Promise.withResolvers<Json>();
    const run = runScenario(
      {
        id: "cancelled",
        steps: [
          step("waiting", "entered"),
          { ...step("skipped", null), surface: "cli" },
        ],
        normalize: [],
      },
      {
        ...backend,
        signal: controller.signal,
        drivers: {
          ...backend.drivers,
          http: async ({ input, session }) => {
            session.seen.push(input);
            driverStarted.resolve();
            return driverResult.promise;
          },
        },
      },
    );
    await driverStarted.promise;
    controller.abort(new Error("stopped in test"));
    const timeout = new AbortController();
    const observe = async () => {
      const result = await Promise.race([
        run,
        delay(1000, "session still open", { signal: timeout.signal }),
      ]);
      expect(result).toEqual({
        kind: "failed",
        scenarioId: "cancelled",
        normalize: [],
        steps: [],
        failure: {
          kind: "aborted",
          step: "waiting",
          message: "stopped in test",
        },
      });
      expect(backend.released).toEqual([{ seen: ["entered"] }]);
    };
    await withCleanup(
      observe,
      () => timeout.abort(),
      () => driverResult.resolve(null),
      () => run,
    );
  });
});
