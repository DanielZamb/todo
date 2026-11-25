import { expect, it } from "@effect/vitest";
import { vi } from "vitest";
import {
  applyProfilePatch,
  profileSnapshotFromBootstrap,
} from "../src/index.ts";
import { createTaskQueries } from "../src/query/task-query.ts";
import {
  patchFields,
  preparedFields,
  scopeChange,
  superseded,
} from "./query-cut-cases.ts";
import {
  binaryOrder,
  planningStages,
  stageMeter,
  typedWords,
} from "./query-pipeline-cases.ts";
import { searchPaths } from "./query-search-cases.ts";
import { delta, full, task, work } from "./sync-fixture.ts";

const check = (actual: unknown, expected: unknown) =>
  expect(actual).toEqual(expected);
it("preserves Unicode and typed words with one graph and Planning clock", () =>
  typedWords(check));
it("keeps the List and Catalog Today stages distinct", () =>
  planningStages(check));
it(
  "uses the search meter before List flags and after Catalog membership",
  { timeout: 30_000 },
  () => stageMeter(check),
);
it("bounds and updates prepared fields by original source", () =>
  preparedFields(check));
it("publishes changed Match ranges after a same-Generation Patch", () =>
  patchFields(check));
it("suppresses a computed result after an active query changes Profile", () =>
  scopeChange(check));
it("cancels an obsolete search before evaluation and keeps work off input", () =>
  superseded(check));

it("keeps ranges, order and meter on cold, partially prepared and warm fields", () =>
  searchPaths(check));

it("uses SQLite BINARY ID order for default and explicit List order", () =>
  binaryOrder(check));

it("caches per-cut planning and id orderings in createTaskQueries and invalidates when cut.tasks changes", async () => {
  const p3Low = task("b-task", work.id, { title: "B", priority: "P3" });
  const p1Task = task("a-task", work.id, { title: "A", priority: "P1" });
  const bootstrap = full({ tasks: [p3Low, p1Task] });
  const cut1 = profileSnapshotFromBootstrap(bootstrap);
  const valuesSpy = vi.spyOn(cut1.tasks, "values");
  const keysSpy = vi.spyOn(cut1.tasks, "keys");
  const queries = createTaskQueries(undefined);
  queries.setCut(cut1);

  const firstAll = await queries.queryTasks({
    view: { kind: "catalog", name: "all" },
    order: "planning",
  });
  expect(firstAll.kind).toBe("catalog");
  const valuesAfterFirst = valuesSpy.mock.calls.length;

  const filteredP1 = await queries.queryTasks({
    view: { kind: "catalog", name: "all" },
    order: "planning",
    filter: {
      kind: "And",
      predicates: [{ kind: "Priority", priority: "P1" }],
    },
  });
  expect(filteredP1.kind).toBe("catalog");
  if (filteredP1.kind === "catalog") {
    expect(filteredP1.tasks.map(({ id }) => id)).toEqual([p1Task.id]);
  }
  expect(valuesSpy.mock.calls.length).toBe(valuesAfterFirst);

  const firstList = await queries.queryTasks({
    view: { kind: "list" },
    order: "id",
  });
  expect(firstList.kind).toBe("list");
  const keysAfterFirst = keysSpy.mock.calls.length;

  const secondList = await queries.queryTasks({
    view: { kind: "list" },
    order: "id",
  });
  expect(secondList.kind).toBe("list");
  expect(keysSpy.mock.calls.length).toBe(keysAfterFirst);

  const promoted = task("b-task", work.id, {
    title: "B promoted",
    priority: "P1",
    version: 2 as typeof p3Low.version,
  });
  const patchEnvelope = delta({
    tasks: { upserted: [promoted], removed: [] },
  });
  const cut2 = applyProfilePatch(cut1, patchEnvelope);
  if (cut2 === null) throw new Error("Expected patch to apply");
  queries.setCut(cut2);

  const updatedP1 = await queries.queryTasks({
    view: { kind: "catalog", name: "all" },
    order: "planning",
    filter: {
      kind: "And",
      predicates: [{ kind: "Priority", priority: "P1" }],
    },
  });
  expect(updatedP1.kind).toBe("catalog");
  if (updatedP1.kind === "catalog") {
    expect(updatedP1.tasks.map(({ id }) => id)).toEqual([p1Task.id, p3Low.id]);
  }
});
