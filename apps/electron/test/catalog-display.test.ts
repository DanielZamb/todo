import type { TaskQuery } from "@todo/client-core";
import { Bootstrap } from "@todo/contract";
import { expect, test } from "vitest";
import { displayCatalogGroups } from "../src/search/catalog-display.ts";

const taskId = (value: string) =>
  Bootstrap.fields.tasks.value.fields.id.make(value);
const [renew, fix, prepare, ship, blocked, other] = [
  taskId("e1"),
  taskId("81"),
  taskId("41"),
  taskId("a1"),
  taskId("b1"),
  taskId("01"),
] as const;
const catalog = [
  { name: "P1", task_ids: [renew, fix, prepare, ship] },
  { name: "P2", task_ids: [blocked, other] },
] as const;
const defaultAll: TaskQuery = {
  view: { kind: "catalog", name: "all" },
  order: "planning",
};

test("unfiltered All tasks uses stock ID order within each priority without changing the Catalog", () => {
  expect(displayCatalogGroups(catalog, defaultAll)).toEqual([
    { name: "P1", task_ids: [prepare, fix, ship, renew] },
    { name: "P2", task_ids: [other, blocked] },
  ]);
  expect(catalog[0].task_ids).toEqual([renew, fix, prepare, ship]);
});

test("planning views, queries and explicit orders retain their published order", () => {
  const cases: readonly TaskQuery[] = [
    { ...defaultAll, view: { kind: "catalog", name: "today" } },
    { ...defaultAll, input: { kind: "text", text: "release" } },
    {
      ...defaultAll,
      filter: {
        kind: "And",
        predicates: [{ kind: "Status", status: "closed" }],
      },
    },
    { ...defaultAll, order: "topo" },
    { ...defaultAll, order: "lightest" },
  ];
  for (const query of cases)
    expect(displayCatalogGroups(catalog, query)).toBe(catalog);
});
