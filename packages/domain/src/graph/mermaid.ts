import type { TaskId } from "../entities/ids.ts";
import type { Task } from "../entities/task.ts";
import type { DependencyEdge } from "./dependency.ts";

const label = (title: string) =>
  Array.from(title.replace(/[\r\n\u2028\u2029]+/gu, " "), (character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127 || /["&#<>[\]{}|`\\]/u.test(character)
      ? `#${code};`
      : character;
  }).join("");

export function graphMermaid(
  tasks: readonly Pick<Task, "id" | "title">[],
  edges: readonly DependencyEdge[],
) {
  const ordered = [...tasks].sort((a, b) => a.id.localeCompare(b.id));
  const ids = new Map<TaskId, string>(
    ordered.map(({ id }, index) => [id, `n${index}`]),
  );
  const lines = [
    "flowchart TD",
    ...ordered.map(({ id, title }) => `  ${ids.get(id)}["${label(title)}"]`),
  ];
  for (const edge of [...edges].sort(
    (a, b) =>
      a.blocker_id.localeCompare(b.blocker_id) ||
      a.dependent_id.localeCompare(b.dependent_id),
  )) {
    lines.push(
      `  ${ids.get(edge.blocker_id)} --> ${ids.get(edge.dependent_id)}`,
    );
  }
  return { ids, text: `${lines.join("\n")}\n` };
}
