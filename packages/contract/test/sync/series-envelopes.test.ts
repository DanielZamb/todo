import { expect, it } from "@effect/vitest";
import { Bootstrap, Patch, Reset } from "@todo/contract";
import { Schema } from "effect";
import { bootstrap, nextDay, unchanged } from "./fixtures.ts";
import {
  Bootstrap as PriorBootstrap,
  Patch as PriorPatch,
} from "./pre-series-envelopes.ts";

const decodeBootstrap = Schema.decodeUnknownSync(Bootstrap);
const decodePatch = Schema.decodeUnknownSync(Patch);
const definition = {
  id: "series-1",
  recurrence: {
    dtstart: { kind: "date", date: "2026-11-21" },
    rrule: "FREQ=DAILY;COUNT=5",
    exdate: [],
  },
};
const changes = { upserted: [definition], removed: ["series-2"] };
const empty = { upserted: [], removed: [] };

it("reads the exact previous major-1 Bootstrap and Patch shapes", () => {
  expect(decodeBootstrap(bootstrap)).toEqual(bootstrap);
  expect(decodePatch(unchanged)).toEqual(unchanged);
  expect(decodeBootstrap({ ...bootstrap, series: [] }).series).toEqual([]);
  expect(decodePatch({ ...unchanged, series: empty }).series).toEqual(empty);
});

it("lets the previous major-1 decoder drop the new Series fields", () => {
  expect(
    Schema.decodeUnknownSync(PriorBootstrap)({
      ...bootstrap,
      series: [definition],
    }),
  ).toEqual(bootstrap);
  expect(
    Schema.decodeUnknownSync(PriorPatch)({
      ...unchanged,
      series: changes,
    }),
  ).toEqual(unchanged);
});

it("keeps only the Series id and recurrence, with removals represented by id", () => {
  const extra = {
    ...definition,
    deleted_at: null,
    row_version: 7,
    task: { title: "private" },
  };
  expect(
    decodeBootstrap({ ...bootstrap, series: [extra], unknown: [] }),
  ).toEqual({
    ...bootstrap,
    series: [definition],
  });
  expect(
    decodePatch({
      ...unchanged,
      series: { ...changes, upserted: [extra], unknown: [] },
    }),
  ).toEqual({ ...unchanged, series: changes });
  expect(() =>
    decodePatch({
      ...unchanged,
      series: { ...changes, removed: [definition] },
    }),
  ).toThrow();
  expect(
    Schema.decodeUnknownSync(Reset)({
      kind: "reset",
      reason: "cursor_invalid",
      series: [definition],
    }),
  ).toEqual({ kind: "reset", reason: "cursor_invalid" });
});

it("accepts a zero Series delta at position zero and rejects rule changes there", () => {
  const rollover = { ...nextDay, through: { ...nextDay.through, seq: 0 } };
  expect(decodePatch({ ...rollover, series: empty }).series).toEqual(empty);
  expect(() => decodePatch({ ...rollover, series: changes })).toThrow();
});
