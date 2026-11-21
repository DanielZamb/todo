import { expect, it } from "@effect/vitest";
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
