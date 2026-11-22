import { graphMermaid } from "@todo/client-core";
import { type DependencyEdge, Task } from "@todo/contract";
import { Schema } from "effect";
import { renderList, type TaskOutputRow, taskLine } from "./task-output.ts";

export const ObsidianResponse = Schema.Struct({
  outside_projection: Schema.optionalKey(Schema.Array(Task.fields.id)),
  generated_at: Schema.String,
  path: Schema.String,
});

const start = "<!-- todo-cli:begin -->";
const end = "<!-- todo-cli:end -->";
const wikiLabel = (title: string) =>
  title
    .replace(/[\r\n]+/gu, " ")
    .replace(/[&|[\]<>"\\]/gu, (character) => `&#${character.charCodeAt(0)};`);

export function obsidianNote(
  existing: string,
  rows: readonly TaskOutputRow[],
  edges: readonly DependencyEdge[],
  now: string,
) {
  const titles = new Map(rows.map(({ view: { id, title } }) => [id, title]));
  const outside = [
    ...new Set(
      edges
        .flatMap(({ blocker_id, dependent_id }) => [blocker_id, dependent_id])
        .filter((id) => !titles.has(id)),
    ),
  ].sort();
  const content = edges.length
    ? dependencyNote(rows, edges, titles, outside)
    : renderList(rows, "md", {});
  const managed = `${start}\n# CLI Tasks\n\nLast synced: ${now}\n\n${content}${end}\n`;
  const begin = existing.indexOf(start);
  const finish = existing.indexOf(end, begin);
  const text =
    begin >= 0 && finish > begin
      ? existing.slice(0, begin) +
        managed +
        existing.slice(finish + end.length).replace(/^\n/u, "")
      : existing +
        (existing.trim() && !existing.endsWith("\n") ? "\n" : "") +
        managed;
  return { text, outside };
}

type TaskId = typeof Task.fields.id.Type;

function dependencyNote(
  rows: readonly TaskOutputRow[],
  edges: readonly DependencyEdge[],
  titles: ReadonlyMap<TaskId, string>,
  outside: readonly TaskId[],
) {
  const nodes = [
    ...rows.map(({ view: { id, title } }) => ({ id, title })),
    ...outside.map((id) => ({ id, title: id })),
  ];
  const taskLines = rows.map(({ view, day }) => {
    const title = `${taskLine(view, day)} ^task-${view.id}`;
    if (!view.depends_on?.length) return title;
    const links = view.depends_on.map(
      (id) => `[[#^task-${id}|${wikiLabel(titles.get(id) ?? id)}]]`,
    );
    return `${title}\n  Depends on: ${links.join(", ")}`;
  });
  const outsideLines = outside.length
    ? `Dependencies outside this projection:\n${outside.map((id) => `- ${id} ^task-${id}`).join("\n")}\n\n`
    : "";
  return `# Tasks\n\n${taskLines.join("\n")}\n\n${outsideLines}\`\`\`mermaid\n${graphMermaid(nodes, edges).text}\`\`\`\n`;
}
