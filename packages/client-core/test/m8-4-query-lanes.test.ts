import { expect, it } from "@effect/vitest";
import { profileSnapshotFromBootstrap } from "../src/index.ts";
import { createTaskQueries } from "../src/query/task-query.ts";
import { full, task, work } from "./sync-fixture.ts";

async function captureCode(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
    return "resolved";
  } catch (error) {
    return typeof error === "object" && error !== null && "code" in error
      ? (error as { code: unknown }).code
      : error;
  }
}

it("P2-2: isolates concurrent queryTasks calls across lanes while keeping per-lane supersession and cut suspension", async () => {
  const bootstrap = full({
    tasks: [
      task("a", work.id, { title: "Alpha launch", priority: "P1" }),
      task("b", work.id, { title: "Beta follow-up", priority: "P2" }),
    ],
  });
  const cut = profileSnapshotFromBootstrap(bootstrap);
  const queries = createTaskQueries(undefined);
  queries.setCut(cut);

  // Different lanes can execute concurrently without cancelling each other
  const [mainResult, depResult] = await Promise.all([
    queries.queryTasks({ view: { kind: "catalog", name: "all" } }),
    queries.queryTasks(
      { view: { kind: "list" }, input: { kind: "text", text: "Alpha" } },
      { lane: "dependency-search" },
    ),
  ]);
  expect(mainResult.kind).toBe("catalog");
  expect(depResult.kind).toBe("list");
  if (depResult.kind === "list") {
    expect(depResult.tasks.map((row) => row.id)).toEqual(["a"]);
  }

  // Calls sharing a lane still supersede earlier in-flight queries on that lane
  const depFirst = queries.queryTasks(
    { view: { kind: "list" }, input: { kind: "text", text: "Alpha" } },
    { lane: "dependency-search" },
  );
  const depSecond = queries.queryTasks(
    { view: { kind: "list" }, input: { kind: "text", text: "Beta" } },
    { lane: "dependency-search" },
  );
  expect(await captureCode(depFirst)).toBe("cancelled");
  const depResolved = await depSecond;
  expect(depResolved.kind).toBe("list");
  if (depResolved.kind === "list") {
    expect(depResolved.tasks.map((row) => row.id)).toEqual(["b"]);
  }

  // suspend() closes every active lane and causes in-flight queries to fail with stale_scope
  const suspendedMain = queries.queryTasks({
    view: { kind: "catalog", name: "all" },
  });
  const suspendedDep = queries.queryTasks(
    { view: { kind: "list" }, input: { kind: "text", text: "Alpha" } },
    { lane: "dependency-search" },
  );
  queries.suspend();
  expect(
    await Promise.all([captureCode(suspendedMain), captureCode(suspendedDep)]),
  ).toEqual(["stale_scope", "stale_scope"]);
});
