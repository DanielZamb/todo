import { expect, it, vi } from "vitest";
import { m63Normalization } from "../src/oracle-m63.ts";
import { m63Plan, matchesM63Step } from "../src/oracle-m63-steps.ts";
import { m65CutPlans } from "../src/oracle-m65-cut-plans.ts";
import type { ScenarioStep } from "../src/scenario.ts";

const calls: { input: unknown; sessionKeys: string[] }[] = [];
vi.mock("../src/sse/driver.ts", () => ({
  sseDriver: () => async (context: { input: unknown; session: object }) => {
    calls.push({
      input: context.input,
      sessionKeys: Object.keys(context.session),
    });
    return { kind: "recorded" };
  },
}));
const { m63SseDriver } = await import("../src/m63-driver.ts");

type Plan = (typeof m65CutPlans)[number];
const plan = (id: string) => {
  const found = m65CutPlans.find((each) => each.id === id);
  if (!found) throw new Error(id);
  return found;
};
/** The stream step as its author writes it, on the surface a stream step runs on. */
function streamStep(
  each: Plan,
  change: Record<string, unknown> = {},
  surface = "sse",
) {
  return {
    id: each.id,
    surface,
    input: {
      kind: each.kind,
      ...(each.segments && { segments: each.segments }),
      ...(each.bearer && { bearer: each.bearer }),
      ...each.pins,
      ...change,
    },
    expect: [],
  } as unknown as ScenarioStep;
}

it("plans the stream steps on the sse surface and no other, with the stream and its deadline pinned", () => {
  const opens = m65CutPlans.filter(({ kind }) => kind === "open");
  const reads = m65CutPlans.filter(({ kind }) => kind === "read");
  expect([opens.length, reads.length]).toEqual([2, 15]);
  for (const each of [...opens, ...reads]) {
    expect(m63Plan(each.id)).toBe(each);
    expect(matchesM63Step(streamStep(each))).toBe(true);
    // The same input run on the HTTP surface is not that step.
    expect(matchesM63Step(streamStep(each, {}, "http"))).toBe(false);
  }
  // A plan of an HTTP step is not an sse step either.
  expect(
    matchesM63Step({
      id: "dc-apply",
      surface: "sse",
      input: {
        kind: "request",
        method: "DELETE",
        segments: ["profiles", "m63-b"],
        bearer: "owner",
        json: { with_tasks: true, dry_run: false },
      },
      expect: [],
    } as unknown as ScenarioStep),
  ).toBe(false);
  const open = plan("dc-open-other");
  expect(open.pins).toEqual({ stream: "other", timeoutMs: 12000 });
  for (const change of [
    { stream: "owner" },
    { timeoutMs: 20000 },
    { timeoutMs: undefined },
    { bearer: "owner" },
    { segments: ["profiles", "m63-a", "events"] },
  ])
    expect(matchesM63Step(streamStep(open, change))).toBe(false);
  // A read names its stream and carries no credential.
  const read = plan("dc-back-owner-1");
  expect(read.pins).toEqual({ stream: "owner" });
  expect(matchesM63Step(streamStep(read, { stream: "other" }))).toBe(false);
  expect(matchesM63Step(streamStep(read, { bearer: "owner" }))).toBe(false);
});

it("gives a frame's allocated leaves a rule, and nothing else of a frame", () => {
  const read = streamStep(plan("dc-after-owner-1"));
  const kind = (path: string, step: ScenarioStep = read) =>
    m63Normalization(step, path)?.valueType;
  // The Actor of an operation and the credential ids of an authorization event: 32 lowercase hexadecimal digits.
  for (const path of [
    "/frame/data/actor",
    "/frame/data/event/credential_id",
    "/frame/data/event/access_token_ids/0",
    "/frame/data/event/access_token_ids/12",
  ])
    expect(kind(path)).toBe("32 lowercase hexadecimal digits");
  // Instants, wherever a frame has one; ids that are UUIDs.
  for (const path of [
    "/frame/data/event/occurred_at",
    "/frame/data/event/task/created_at",
    "/frame/data/event/before/updated_at",
    "/frame/data/0/error/generated_at",
  ])
    expect(kind(path)).toBe("RFC 3339 UTC instant");
  for (const path of [
    "/frame/data/event/task/id",
    "/frame/data/event/task_id",
    "/frame/data/event/profile/id",
    // `task_ids` is carried by `TaskHistoryRedacted`, the event of a Purge's redaction (packages/domain/src/events.ts:313).
    "/frame/data/event/task_ids/0",
    "/frame/data/event/task_ids/12",
  ])
    expect(kind(path)).toBe("UUID");
  // A frame's kind, its position and order, the event's kind and fields, and the codes of a failure stay literal.
  for (const path of [
    "/kind",
    "/lastEventId",
    "/frame/event",
    "/frame/id",
    "/frame/data/seq",
    "/frame/data/profile",
    "/frame/data/from_version",
    "/frame/data/outcome",
    "/frame/data/event/kind",
    "/frame/data/event/action",
    "/frame/data/event/entity_version",
    "/frame/data/event/task/title",
    "/frame/data/event/access_token_ids",
    "/frame/data/event/task_ids",
    "/frame/data/0/error/code",
    "/frame/data/0/error/message",
    "/frame/data/0/error/_tag",
    "/frame/data/0/error/exit_code",
    "/frame/other/actor",
    "/other/data/actor",
  ])
    expect(kind(path)).toBeUndefined();
  // An open step shows no frame, and a step that is not a read of a stream has no frame rule.
  expect(
    kind("/frame/data/actor", streamStep(plan("dc-open-owner"))),
  ).toBeUndefined();
  expect(
    kind("/headers/x-todo-contract-major", streamStep(plan("dc-open-owner"))),
  ).toBeUndefined();
  const create = m63Plan("dc-create-b0");
  if (create === undefined) throw new Error("dc-create-b0");
  const http = {
    id: create.id,
    surface: "http",
    input: {
      kind: "request",
      method: "POST",
      segments: create.segments,
      bearer: create.bearer,
      json: { title: "m65-0" },
    },
    expect: [],
  } as unknown as ScenarioStep;
  expect(matchesM63Step(http)).toBe(true);
  expect(kind("/frame/data/actor", http)).toBeUndefined();
});

it("maps the alias of an opened stream to its Token, and passes every other stream step through", async () => {
  calls.length = 0;
  const session = {
    m63: { credentials: new Map([["other", "token-of-other"]]) },
    request: () => undefined,
    openSse: () => undefined,
  };
  const context = (input: unknown) => ({
    session,
    input,
    signal: new AbortController().signal,
  });
  const driver = m63SseDriver();
  await driver(
    context({
      kind: "open",
      stream: "s",
      bearer: "other",
      segments: ["profiles", "m63-b", "events"],
    }) as never,
  );
  await driver(context({ kind: "read", stream: "s" }) as never);
  await driver(context({ kind: "close", stream: "s" }) as never);
  await driver(
    context({
      kind: "open",
      stream: "t",
      segments: ["profiles", "m63-b", "events"],
    }) as never,
  );
  expect(calls.map(({ input }) => input)).toEqual([
    {
      kind: "open",
      stream: "s",
      bearer: "token-of-other",
      segments: ["profiles", "m63-b", "events"],
    },
    { kind: "read", stream: "s" },
    { kind: "close", stream: "s" },
    { kind: "open", stream: "t", segments: ["profiles", "m63-b", "events"] },
  ]);
  // The session handed on is the one the Scenario runs in, with its credentials and its way to open a stream.
  expect(calls[0]?.sessionKeys).toEqual(["m63", "request", "openSse"]);
  // An alias that no credential holds is refused before anything opens.
  expect(() =>
    driver(
      context({
        kind: "open",
        stream: "u",
        bearer: "nobody",
        segments: ["profiles", "m63-b", "events"],
      }) as never,
    ),
  ).toThrow('Unknown credential alias "nobody"');
  expect(calls).toHaveLength(4);
});
