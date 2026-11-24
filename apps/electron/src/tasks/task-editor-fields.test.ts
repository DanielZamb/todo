import { expect, it } from "@effect/vitest";
import { taskDisplayFields } from "@todo/contract";
import {
  compactFieldOf,
  compactOptions,
  compactOptionsFor,
  compactSummary,
  drilledSection,
  opensHistoryView,
  sectionFields,
  sectionHeading,
  writableFields,
} from "./task-editor-fields.ts";
import { compactFieldKeys } from "./task-editor-state.ts";
import { fixtureTask } from "./task-fixture.ts";

const catalog = {
  projects: [{ id: "project-1", name: "Launch" }],
  tags: [{ id: "tag-1", name: "writing" }],
} as never;
const task = fixtureTask();
const values = {
  title: task.title,
  description: task.description,
  priority: task.priority,
  energy: task.energy,
};
const summary = (
  field: (typeof compactFieldKeys)[number],
  overrides: Parameters<typeof fixtureTask>[0] = {},
  draft = values,
) =>
  compactSummary(field, fixtureTask(overrides), draft, catalog, {
    zone: "America/Bogota",
    now: new Date("2026-11-21T15:00:00Z"),
  });

it("maps every contract descriptor to a Compact option", () => {
  expect(taskDisplayFields.map(({ key }) => compactFieldOf.get(key))).toEqual([
    "title",
    "description",
    "when",
    "when",
    "recurrence",
    "priority",
    "project",
    "tags",
    "external_id",
    "energy",
    "estimate",
    "attachments",
  ]);
  // Dependencies and History are sections of the panel, not descriptors of the Task.
  expect(compactFieldOf.get("dependencies")).toBeUndefined();
  expect(compactFieldOf.get("history")).toBeUndefined();
  expect(compactOptions.map(({ key }) => key)).toEqual([...compactFieldKeys]);
});

it("labels the options from the descriptors, with Dates for the pair", () => {
  expect(compactOptions.map(({ label }) => label)).toEqual([
    "Title",
    "Description",
    "Dates",
    "Recurrence",
    "Priority",
    "Project",
    "Tags",
    "Energy",
    "Estimate",
    "External id",
    "Attachments",
    "Dependencies",
    "History",
  ]);
});

it("draws Dependencies and History as the last rows of More about this Task, with Attachments before them", () => {
  expect(
    compactOptionsFor({ external_id: null })
      .map(({ key }) => key)
      .slice(-3),
  ).toEqual(["attachments", "dependencies", "history"]);
  expect(
    compactOptionsFor({ external_id: "x" })
      .map(({ key }) => key)
      .slice(-4),
  ).toEqual(["external_id", "attachments", "dependencies", "history"]);
  expect([...sectionFields]).toEqual(["dependencies", "history"]);
});

it("marks editable Task fields including metadata, dates, and attachments as writable", () => {
  expect([...writableFields]).toEqual([
    "title",
    "description",
    "when",
    "recurrence",
    "priority",
    "project",
    "tags",
    "energy",
    "estimate",
    "external_id",
    "attachments",
  ]);
});

it("shows each field's current value in the question", () => {
  expect(summary("title")).toBe("Prepare launch notes");
  expect(summary("description")).toBe("Summarize the three headline changes.");
  expect(summary("priority")).toBe("P1");
  expect(summary("energy")).toBe("4");
  expect(summary("estimate")).toBe("90 min");
  expect(summary("recurrence")).toBe("Once");
  expect(summary("project")).toBe("No Project");
  expect(summary("tags")).toBe("None");
  expect(summary("when")).toBe("No dates");
  expect(summary("external_id")).toBe("None");
  expect(summary("attachments")).toBe("None");
});

it("counts the relations on the Dependencies row and says nothing on History's", () => {
  const relations = (count: number) =>
    compactSummary("dependencies", fixtureTask(), values, catalog, {}, count);
  expect(relations(0)).toBe("None");
  expect(relations(3)).toBe("3");
  expect(summary("history")).toBe("");
});

it("shows the draft's values, not the saved ones", () => {
  const draft = { ...values, title: "", priority: "P3" as const, energy: null };
  expect(summary("title", {}, draft)).toBe("Empty");
  expect(summary("priority", {}, draft)).toBe("P3");
  expect(summary("energy", {}, draft)).toBe("None");
});

it("reads real dates, Project, Tags and counts without revealing hidden values", () => {
  expect(
    summary("when", { due_at: { kind: "date", date: "2026-11-21" } as never }),
  ).toBe("Due November 21");
  expect(
    summary("when", {
      scheduled_at: {
        kind: "instant",
        utc: "2026-11-21T15:00:00Z",
        time_zone: "America/Bogota",
      } as never,
    }),
  ).toBe("November 21 at 10:00 AM");
  expect(summary("project", { project_id: "project-1" as never })).toBe(
    "Launch",
  );
  expect(summary("tags", { tags: ["tag-1" as never] })).toBe("#writing");
  expect(summary("external_id", { external_id: "private-fixture-id" })).toBe(
    "Hidden",
  );
});

it("sends only History to its own view; every other row is a view of the editor", () => {
  expect(compactFieldKeys.filter(opensHistoryView)).toEqual(["history"]);
});

it("gives a drilled section, and only Compact's, the section header instead of the field chips", () => {
  expect(drilledSection(true, "dependencies")).toBe("dependencies");
  expect(drilledSection(true, "history")).toBe("history");
  expect(drilledSection(true, "attachments")).toBeNull();
  expect(drilledSection(true, "title")).toBeNull();
  expect(drilledSection(true, null)).toBeNull();
  expect(drilledSection(false, "dependencies")).toBeNull();
});

it("names a drilled section's header: the Task as the way back, the section on the right", () => {
  expect(sectionHeading(true, "dependencies", "Prepare launch notes")).toEqual({
    section: "dependencies",
    backLabel: "Back to Task",
    backTitle: "Prepare launch notes",
    name: "Dependencies",
  });
  expect(sectionHeading(true, "history", "A")?.name).toBe("History");
  expect(sectionHeading(true, "priority", "A")).toBeNull();
  expect(sectionHeading(false, "dependencies", "A")).toBeNull();
  expect(sectionHeading(true, null, "A")).toBeNull();
});
