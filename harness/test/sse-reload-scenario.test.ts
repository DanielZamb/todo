import { appendFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import type { Schema } from "effect";
import {
  loadScenario,
  type OracleBuild,
  runOracle,
  runScenario,
} from "../src/index.ts";

const document = await loadScenario(
  new URL("../fixtures/m1-6/raw-events.json", import.meta.url),
);

const ok = { status: 200 };
const opened = {
  kind: "stream",
  status: 200,
  headers: { "content-type": "text/event-stream", "cache-control": "no-store" },
};
const closed = { kind: "closed" };
const invalidId = {
  kind: "response",
  status: 400,
  body: { _tag: "BadRequest", message: "Invalid Last-Event-ID", exit_code: 2 },
};
const ready = { kind: "frame", frame: { event: "ready", data: null } };
const reloadFrame = {
  event: "reload",
  data: { generation: "fixture-restored", seq: 37 },
};
const reload = { kind: "frame", frame: reloadFrame };
const reloadSteps = [
  "live-reload",
  "stale-reload",
  "ahead-reload",
  "missing-reload",
] as const;

function operation(id: string, event: Schema.Json) {
  return {
    kind: "frame",
    frame: { event: "operation", id, data: { outcome: "committed", event } },
  };
}

function created(id: string, title: string) {
  return operation(id, { kind: "TaskCreated", task: { title } });
}

const transcript: Readonly<Record<string, Schema.Json>> = {
  "sign-in": { ...ok, body: { kind: "session", credential: "fixture-token" } },
  profiles: {
    ...ok,
    body: [
      { id: "fixture-alpha", name: "fixture-alpha" },
      { id: "fixture-bravo", name: "fixture-bravo" },
    ],
  },
  unauthorized: {
    kind: "response",
    status: 401,
    headers: { "content-type": "application/json" },
    body: { _tag: "Unauthorized", exit_code: 3 },
  },
  "invalid-1": invalidId,
  "invalid-2": invalidId,
  "invalid-3": invalidId,
  "invalid-4": invalidId,
  open: opened,
  ready,
  create: {
    ...ok,
    body: {
      title: "First Task",
      id: "fixture-task",
      operation_position: { generation: "initial" },
    },
  },
  created: created("4", "First Task"),
  close: closed,
  edit: ok,
  resume: opened,
  "resumed-ready": ready,
  edited: operation("5", {
    kind: "TaskEdited",
    after: { title: "Edited Task" },
  }),
  refuse: { status: 409 },
  history: ok,
  "write-foreign": { ...ok, body: { title: "Foreign Task" } },
  "write-fence": { ...ok, body: { title: "Fence Task" } },
  fence: created("8", "Fence Task"),
  snapshot: {
    ...ok,
    body: { id: "fixture-snapshot", reason: "M1-6 controlled Generation" },
  },
  restore: {
    ...ok,
    body: {
      dry_run: false,
      generation: "fixture-restored",
      operation_position: { seq: 37 },
    },
  },
  "live-reload": reload,
  "close-before-stale": closed,
  "open-stale": opened,
  "stale-ready": ready,
  "stale-reload": reload,
  "close-stale": closed,
  "open-ahead": opened,
  "ahead-ready": ready,
  "ahead-reload": reload,
  "close-ahead": closed,
  "open-missing-generation": opened,
  "missing-ready": ready,
  "missing-reload": reload,
  "close-missing": closed,
  "open-after-restore": opened,
  "after-restore-ready": ready,
  "write-new-generation": {
    ...ok,
    body: {
      title: "New Generation Task",
      operation_position: { generation: "fixture-restored" },
    },
  },
  "new-generation": created("38", "New Generation Task"),
  "close-after-restore": closed,
  "write-next": {
    ...ok,
    body: {
      title: "Next Task",
      operation_position: { generation: "fixture-restored" },
    },
  },
  "resume-new-generation": opened,
  "final-ready": ready,
  next: created("39", "Next Task"),
};

async function play(change?: { step: string; data: Schema.Json }) {
  let ordinal = 0;
  async function reply() {
    const id = document.steps[ordinal++]?.id;
    if (!id) throw new Error("Unexpected step past the fixture transcript");
    if (change?.step === id)
      return { kind: "frame", frame: { event: "reload", data: change.data } };
    const observation = transcript[id];
    if (observation === undefined)
      throw new Error(`No fixture response for ${id}`);
    return observation;
  }
  const result = await runScenario(document, {
    withSession: async (use) => use(undefined),
    drivers: { http: reply, sse: reply },
  });
  const receipt = process.env.TODO_SSE_TEST_EVIDENCE;
  if (receipt)
    appendFileSync(
      receipt,
      `${JSON.stringify({
        case: change ?? "valid",
        steps: result.steps.map(({ id }) => id),
        result: result.kind === "failed" ? result.failure : "passed",
      })}\n`,
    );
  return result;
}

it("accepts all four exact reload frames through the shared JSON alone", async () => {
  const result = await play();
  expect(result.kind).toBe("passed");
  expect(result.steps.at(-1)?.id).toBe("next");
  expect(result.steps).toHaveLength(46);
});

const faults = [
  { name: "wrong Generation", data: { generation: "fixture-wrong", seq: 37 } },
  { name: "missing sequence", data: { generation: "fixture-restored" } },
  {
    name: "extra data key",
    data: { generation: "fixture-restored", seq: 37, extra: true },
  },
];

for (const step of reloadSteps) {
  for (const { name, data } of faults) {
    it(`rejects ${name} at ${step} through the shared JSON alone`, async () => {
      const result = await play({ step, data });
      expect(result.kind === "failed" && result.failure).toEqual({
        kind: "assertion",
        step,
        differences: [
          {
            path: "/frame",
            expected: {
              event: "reload",
              data: { generation: "fixture-restored", seq: 37 },
            },
            actual: { kind: "value", value: { event: "reload", data } },
          },
        ],
      });
      expect(result.steps.at(-1)?.id).toBe(step);
    });
  }
}

it("keeps the four full reload frame bindings in the Oracle", async () => {
  function build(generation: string) {
    return {
      identity: { kind: "fixture", source: "M1-6 controlled transcript" },
      withSession: async (use) => use({ step: 0 }),
      drivers: {
        http: reply,
        sse: reply,
      },
    } satisfies OracleBuild<{ step: number }>;
    async function reply({ session }: { session: { step: number } }) {
      const item = document.steps[session.step++];
      if (!item) throw new Error("Unexpected fixture step");
      switch (item.id) {
        case "restore":
          return {
            ...ok,
            body: {
              dry_run: false,
              generation,
              operation_position: { seq: 37 },
            },
          };
        case "write-new-generation":
          return {
            ...ok,
            body: {
              title: "New Generation Task",
              operation_position: { generation },
            },
          };
        case "write-next":
          return {
            ...ok,
            body: { title: "Next Task", operation_position: { generation } },
          };
        case "live-reload":
        case "stale-reload":
        case "ahead-reload":
        case "missing-reload":
          return {
            kind: "frame",
            frame: { event: "reload", data: { generation, seq: 37 } },
          };
        default: {
          const observation = transcript[item.id];
          if (observation === undefined)
            throw new Error("No fixture observation");
          return observation;
        }
      }
    }
  }
  const result = await runOracle(document, {
    candidate: build("left-restore"),
    rewrite: build("right-restore"),
  });
  expect(result.kind).toBe("matched");
  expect(
    result.differences
      .filter(({ step }) => reloadSteps.some((id) => id === step))
      .map(({ step, path, kind }) => [step, path, kind]),
  ).toEqual([
    ["live-reload", "/frame/data/generation", "binding"],
    ["stale-reload", "/frame/data/generation", "binding"],
    ["ahead-reload", "/frame/data/generation", "binding"],
    ["missing-reload", "/frame/data/generation", "binding"],
  ]);
});
