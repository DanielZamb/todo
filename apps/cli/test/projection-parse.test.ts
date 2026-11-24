import { QuickAddDraft } from "@todo/contract";
import { Schema } from "effect";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { printJson } from "../src/output.ts";
import {
  formatDraftTime,
  ParseResponse15,
  parseResponse,
  parseResponse15,
  renderParse,
} from "../src/parse-command.ts";
import { extra, withExtras } from "./extras.ts";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2030-01-01T00:00:00.000Z"));
});
afterEach(() => vi.useRealTimers());

const instantDraft = Schema.decodeUnknownSync(QuickAddDraft)({
  title: "Buy milk",
  due_at: {
    kind: "instant",
    utc: "2030-11-24T14:00:00.000Z",
    time_zone: "America/Bogota",
  },
  scheduled_at: { kind: "date", date: "2030-11-23" },
  priority: "P1",
  tags: ["errands", "home"],
  project: "Personal",
});

const emptyTimeDraft = Schema.decodeUnknownSync(QuickAddDraft)({
  title: "Plain task",
  due_at: null,
  scheduled_at: null,
  priority: "P3",
  tags: [],
  project: null,
});

it("drops extra fields across json, md, and table and keeps frozen key order", () => {
  const cleanJson = renderParse(instantDraft, "json");
  const grownJson = renderParse(withExtras(instantDraft), "json");
  expect(grownJson).toBe(cleanJson);
  expect(grownJson).not.toContain(extra);

  expect(renderParse(withExtras(instantDraft), "md")).toBe(
    renderParse(instantDraft, "md"),
  );
  expect(renderParse(withExtras(instantDraft), "table")).toBe(
    renderParse(instantDraft, "table"),
  );

  const parsed = JSON.parse(cleanJson) as Record<string, unknown>;
  expect(Object.keys(parsed)).toEqual([
    "generated_at",
    "title",
    "due_at",
    "scheduled_at",
    "priority",
    "tags",
    "project",
  ]);
  expect(parsed).toEqual({
    generated_at: "2030-01-01T00:00:00Z",
    title: "Buy milk",
    due_at: "2030-11-24T14:00:00Z",
    scheduled_at: "2030-11-23",
    priority: "P1",
    tags: ["errands", "home"],
    project: "Personal",
  });
});

it("formats TaskTime consistently with task-output and formats empty drafts", () => {
  expect(formatDraftTime(null)).toBeNull();
  expect(formatDraftTime(instantDraft.scheduled_at)).toBe("2030-11-23");
  expect(formatDraftTime(instantDraft.due_at)).toBe("2030-11-24T14:00:00Z");

  expect(parseResponse(emptyTimeDraft)).toEqual({
    generated_at: "2030-01-01T00:00:00Z",
    title: "Plain task",
    due_at: null,
    scheduled_at: null,
    priority: "P3",
    tags: [],
    project: null,
  });
  expect(renderParse(emptyTimeDraft, "md")).toContain("- due_at: none");
  expect(renderParse(emptyTimeDraft, "table")).toBe(
    "TITLE\tPRIORITY\tDUE_AT\tSCHEDULED_AT\tPROJECT\tTAGS\nPlain task\tP3\t\t\t\t\n",
  );
});

it("freezes ParseResponse15 even when QuickAddDraft gains fields", () => {
  const grownSchema = parseResponse15(
    Schema.Struct({
      ...QuickAddDraft.fields,
      future_confidence: Schema.optionalKey(Schema.Number),
    }),
  ) as unknown as typeof ParseResponse15;
  const raw = {
    ...parseResponse(instantDraft),
    future_confidence: 0.99,
  };
  expect(printJson(grownSchema, raw)).toBe(
    printJson(ParseResponse15, parseResponse(instantDraft)),
  );
});
