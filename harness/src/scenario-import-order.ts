import { Schema } from "effect";
import { bindsSelector, matchesHttpOperation } from "./oracle-operation.ts";
import type { ScenarioStep } from "./scenario.ts";
import { JsonPointer, readPointer } from "./scenario-pointer.ts";

const pointer = Schema.decodeUnknownSync(JsonPointer);
const writerRequest = Schema.is(
  Schema.Struct({
    kind: Schema.Literal("request"),
    bearer: Schema.Literal("writer"),
  }),
);
const idPath = pointer("/body/id");
const titlePath = pointer("/body/title");
const timePath = pointer("/body/created_at");
const seeds = Array.from({ length: 13 }, (_, i) => `cap-b${i + 1}`);
const target = "cap-target";
const controls = ["distinct-first", "distinct-second"];
type Source = { step: string; path: typeof idPath };
type SortRule = {
  from: readonly Source[];
  read: (observations: ReadonlyMap<string, Schema.Json>) => string | undefined;
};
type Task = {
  step: string;
  id: string;
  title: string;
  created: string;
  observation: Schema.Json;
};

function sortedRule(
  steps: readonly string[],
  select: (
    input: readonly Task[],
    ids: readonly Task[],
    created: readonly Task[],
  ) => string | undefined,
  fields: readonly (typeof idPath)[] = [],
): SortRule {
  const paths = [...new Set([idPath, titlePath, timePath, ...fields])];
  const from = steps.flatMap((step) => paths.map((path) => ({ step, path })));
  return {
    from,
    read(observations) {
      const tasks: Task[] = [];
      for (const step of steps) {
        const observation = observations.get(step);
        if (observation === undefined) return undefined;
        const id = readPointer(observation, idPath);
        const title = readPointer(observation, titlePath);
        const created = readPointer(observation, timePath);
        if (
          typeof id !== "string" ||
          typeof title !== "string" ||
          typeof created !== "string"
        )
          return undefined;
        tasks.push({ step, id, title, created, observation });
      }
      if (new Set(tasks.map((task) => task.id)).size !== tasks.length)
        return undefined;
      const ids = [...tasks].sort((a, b) => a.id.localeCompare(b.id));
      const created = [...tasks].sort(
        (a, b) =>
          a.created.localeCompare(b.created) || a.id.localeCompare(b.id),
      );
      return select(tasks, ids, created);
    },
  };
}

// The identifiers printed by Mermaid follow lexical Task id order, independently of planning order.
function capGraph(path: string): SortRule | undefined {
  const edge = /^\/body\/edges\/(\d+)\/blocker_id$/u.exec(path);
  if (edge && Number(edge[1]) < 13)
    return sortedRule(seeds, (_input, ids) => ids[Number(edge[1])]?.id);
  const planned =
    /^\/body\/(ancestors|sources|lightest_next|topological_order)\/(\d+)$/u.exec(
      path,
    );
  if (planned && Number(planned[2]) < 13)
    return sortedRule(
      seeds,
      (_input, _ids, created) => created[Number(planned[2])]?.id,
    );
  const node =
    /^\/body\/nodes\/(\d+)\/(mermaid_id|task\/(?:id|created_at|updated_at|title|external_id))$/u.exec(
      path,
    );
  if (node?.[2] && Number(node[1]) < 14) {
    const index = Number(node[1]);
    const field = node[2];
    if (index === 13 && field !== "mermaid_id") return undefined;
    const taskField =
      field === "mermaid_id" ? undefined : pointer("/body/" + field.slice(5));
    return sortedRule(
      [...seeds, target],
      (input, ids, created) => {
        const task =
          index === 13
            ? input.at(-1)
            : created.filter((t) => t.step !== target)[index];
        if (!task) return undefined;
        if (taskField === undefined)
          return "n" + ids.findIndex((t) => t.id === task.id);
        const value = readPointer(task.observation, taskField);
        return typeof value === "string" ? value : undefined;
      },
      taskField === undefined ? [] : [taskField],
    );
  }
  if (path === "/body/mermaid")
    return sortedRule([...seeds, target], (_input, ids) => {
      const destination = ids.findIndex((t) => t.step === target);
      const nodes = ids.map((t, i) => `  n${i}["${t.title}"]`);
      const edges = ids.flatMap((t, i) =>
        t.step === target ? [] : [`  n${i} --> n${destination}`],
      );
      return ["flowchart TD", ...nodes, ...edges, ""].join("\n");
    });
  return undefined;
}

export function importOrderRule(
  scenario: string,
  step: ScenarioStep,
  path: string,
): SortRule | undefined {
  if (
    scenario !== "http-m62-import" ||
    !writerRequest(step.input) ||
    bindsSelector(step, "/kind", "/method", "/bearer") ||
    !step.expect.some(
      (e) => e.path === "/status" && "value" in e && e.value === 200,
    )
  )
    return undefined;
  if (
    (step.id === "distinct-preview" || step.id === "distinct-apply") &&
    matchesHttpOperation(step, "POST", ["profiles", "default", "import"])
  ) {
    const m =
      /^\/body\/items\/2\/error\/details\/dependency_error\/details\/blockers\/([01])\/(id|created_at|updated_at|title|priority)$/u.exec(
        path,
      );
    if (
      !m ||
      !controls.every((source, i) =>
        step.bindings?.some(
          (b) =>
            b.step === source &&
            b.path === idPath &&
            b.inputPath === `/json/items/${i}/task_id`,
        ),
      )
    )
      return undefined;
    const field = pointer("/body/" + m[2]);
    return sortedRule(
      controls,
      (_input, ids) => {
        const selected = ids[Number(m[1])];
        if (!selected) return undefined;
        const value = readPointer(selected.observation, field);
        return typeof value === "string" ? value : undefined;
      },
      [field],
    );
  }
  if (
    !step.bindings?.some(
      (b) =>
        b.step === target && b.path === idPath && b.inputPath === "/segments/3",
    )
  )
    return undefined;
  if (
    step.id === "cap-apply-show" &&
    matchesHttpOperation(step, "GET", ["profiles", "default", "tasks", null])
  ) {
    const m = /^\/body\/depends_on\/(\d+)$/u.exec(path);
    if (m && Number(m[1]) < 13)
      return sortedRule(
        [...seeds, "cap-b14"],
        (_input, ids) =>
          ids.filter((t) => t.step !== "cap-b14")[Number(m[1])]?.id,
      );
  }
  if (
    step.id === "cap-apply-graph" &&
    matchesHttpOperation(step, "GET", [
      "profiles",
      "default",
      "tasks",
      null,
      "graph",
    ])
  )
    return capGraph(path);
  return undefined;
}
