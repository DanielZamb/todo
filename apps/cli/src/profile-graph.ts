import { profileGraph } from "@todo/client-core";
import type { CommandHost } from "./command-context.ts";
import { ProfileGraphResponse } from "./dependency-shape.ts";
import { type Format, invalidArgs, printJson } from "./output.ts";
import { readTaskList } from "./task-list-read.ts";
import { type TaskSettings, taskNotFound } from "./task-scope.ts";

// `todo graph` with no Task, `--depth` or `--critical`: the Dependencies of a whole Profile, or of what one Task needs.
// Candidate 15 has none of these. `todo graph <task-id>` alone prints its report, in dependency-shape.ts.

type Report = typeof ProfileGraphResponse.Type;

/** The flags' own checks: a positive depth, and a Task for it to start from. */
export function depthProblem(
  depth: number | undefined,
  id: string | undefined,
) {
  if (depth === undefined) return undefined;
  if (!Number.isSafeInteger(depth) || depth < 1)
    return invalidArgs("--depth must be a positive number of Dependencies.");
  return id === undefined
    ? invalidArgs("--depth needs a <task-id> to start from.")
    : undefined;
}

const countOf = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;
const energyText = (total: { energy: number; unweighted: number }) =>
  `${total.energy}${total.unweighted ? ` and ${countOf(total.unweighted, "Task")} without Energy` : ""}`;

export function renderProfileGraph(
  report: Report,
  format: Format,
  mermaid: boolean,
) {
  if (mermaid) return report.mermaid;
  if (format === "json") return printJson(ProfileGraphResponse, report);
  const { chain } = report.critical_path;
  const nodes = new Map(report.nodes.map((entry) => [entry.task.id, entry]));
  const state = ({ ready, blocked, task }: Report["nodes"][number]) =>
    ready ? "Ready" : blocked ? "Blocked" : task.status;
  const path = chain
    .map((id, index) => {
      const entry = nodes.get(id);
      return `${index + 1}. ${
        entry
          ? `${entry.task.title} (${id}), ${state(entry)}, energy ${entry.task.energy ?? "none"}`
          : `${id}, no Dependencies`
      }`;
    })
    .join("\n");
  const critical = `## Critical path\n\n${
    chain.length
      ? `Energy ${energyText(report.critical_path)}\n\n${path}`
      : "No open Tasks."
  }\n`;
  if (report.critical_only) return critical;
  const levels = new Map<number, Report["nodes"][number][]>();
  for (const entry of report.nodes)
    levels.set(entry.level, [...(levels.get(entry.level) ?? []), entry]);
  const list = [...levels]
    .map(
      ([level, entries]) =>
        `## Level ${level}\n\n${entries
          .map(
            (entry) =>
              `- ${entry.task.title} (${entry.task.id}), ${state(entry)}, energy ${entry.task.energy ?? "none"}, remaining ${energyText(entry.remaining_energy)}${entry.critical ? ", Critical path" : ""}\n`,
          )
          .join("")}`,
    )
    .join("\n");
  const unlinked = report.unlinked_tasks
    ? ` ${countOf(report.unlinked_tasks, "Task")} without Dependencies not shown.`
    : "";
  return `# Dependencies\n\n${countOf(report.nodes.length, "Task")}, ${countOf(report.edges.length, "Dependency", "Dependencies")}.${unlinked}\n\n${critical}${list && `\n${list}`}`;
}

export async function readProfileGraph(
  host: CommandHost,
  cfg: TaskSettings,
  query: {
    readonly task: Report["nodes"][number]["task"]["id"] | undefined;
    readonly depth: number | undefined;
    readonly critical: boolean;
  },
) {
  const { cut, profile } = await readTaskList(host, cfg);
  const report = profileGraph(cut, query);
  if (!report) throw taskNotFound(cfg, profile, query.task ?? "");
  return report;
}
