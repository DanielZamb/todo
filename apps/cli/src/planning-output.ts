import type { ReviewPeriod } from "@todo/client-core";
import { Schema, Struct } from "effect";
import { type Format, json } from "./output.ts";
import {
  ListResponse,
  ListTaskView,
  renderList,
  type TaskOutputRow,
  taskLine,
} from "./task-output.ts";

export const ReviewResponse = Schema.Struct({
  ...ListResponse.fields,
  tasks: Schema.optionalKey(ListResponse.fields.tasks),
});

const ExportTaskView = Schema.Struct({
  ...Struct.omit(ListTaskView.fields, [
    "depends_on",
    "blocks",
    "ready",
    "blocked",
    "remaining_energy",
    "search_matches",
  ]),
  depends_on: Schema.optionalKey(
    Schema.Array(ListTaskView.fields.id).check(Schema.isMinLength(1)),
  ),
});

export const ExportResponse = Schema.Struct({
  ...ReviewResponse.fields,
  tasks: Schema.optionalKey(Schema.Array(ExportTaskView)),
});

export function renderReviewRows(
  rows: readonly TaskOutputRow[],
  period: ReviewPeriod,
  format: "json" | "table",
  now: string,
) {
  if (format === "table") return renderList(rows, format, {});
  return json(
    Schema.encodeSync(ReviewResponse)({
      generated_at: now,
      filters: { review: period },
      ...(rows.length > 0 && { tasks: rows.map(({ view }) => view) }),
    }),
  );
}

export function renderReviewMarkdown(
  groups: readonly {
    readonly name: string;
    readonly rows: readonly TaskOutputRow[];
  }[],
  period: ReviewPeriod,
) {
  const heading = period === "daily" ? "Today" : "Weekly";
  const sections = groups.map(
    ({ name, rows }) =>
      `## ${name}\n${rows.length ? rows.map(({ view, day }) => taskLine(view, day)).join("\n") : "_None_"}\n`,
  );
  return `# ${heading}\n\n${sections.join("\n")}`;
}

export type ExportTemplate = "default" | "jira-context";

export function renderExport(
  rows: readonly TaskOutputRow[],
  format: Format,
  now: string,
  scope: string,
  template: ExportTemplate,
) {
  if (format === "json") {
    const tasks = rows.map(({ view }) => {
      const {
        blocks: _blocks,
        ready: _ready,
        blocked: _blocked,
        remaining_energy: _energy,
        search_matches: _matches,
        depends_on,
        ...task
      } = view;
      return { ...task, ...(depends_on?.length && { depends_on }) };
    });
    return json(
      Schema.encodeSync(ExportResponse)({
        generated_at: now,
        filters: { scope, template },
        ...(tasks.length > 0 && { tasks }),
      }),
    );
  }
  const body = rows.some(({ view }) => view.depends_on?.length)
    ? `# Tasks\n\n${rows
        .map(({ view, day }) => {
          const dependencies = view.depends_on?.length
            ? `\n  Depends on: ${view.depends_on.join(", ")}`
            : "";
          return taskLine(view, day) + dependencies;
        })
        .join("\n")}\n`
    : renderList(rows, "md", {});
  return template === "jira-context"
    ? `# Jira Context\n\n## Summary\n\n- total_tasks: ${rows.length}\n\n## Tasks\n\n${body}\n## Agent Instructions\n\nUse this context and transform into Jira markdown.\n`
    : body;
}
