import { readFileSync } from "node:fs";
import { HttpRefusal, type ProfileScope } from "@todo/client-core";
import {
  BatchEdgeRequest,
  DependencyRejected,
  DependRequest,
  InvalidTaskInput,
  Task,
  TaskConflict,
} from "@todo/contract";
import { Effect, Option, Schema } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { booleanFlag } from "./argv.ts";
import { type CommandHost, cliRoot } from "./command-context.ts";
import {
  BatchEdgeReport15,
  EdgeReport15,
  GraphReport15,
} from "./dependency-shape.ts";
import {
  asCliFailure,
  CliFailure,
  type Format,
  invalidArgs,
  PrintedFailure,
  printJson,
} from "./output.ts";
import {
  depthProblem,
  readProfileGraph,
  renderProfileGraph,
} from "./profile-graph.ts";
import { withGuide } from "./reference.ts";
import {
  scopedTask,
  type TaskSettings,
  taskFailure,
  withCurrent,
  writeReceiptCut,
} from "./task-scope.ts";

const idLimit = 200;
const TaskId = Task.fields.id;
const dependBody = Schema.Struct({
  task_id: TaskId,
  ...DependRequest.fields,
});
const defaultReadBatchFile = (path: string) =>
  readFileSync(path === "-" ? 0 : path, "utf8");

export function renderEdge(
  report: typeof EdgeReport15.Type,
  format: Format,
): string {
  if (format === "json") return printJson(EdgeReport15, report);
  return `${report.outcome}: ${report.dependent_id} depends on ${report.blocker_id}\n${report.warnings.map((w) => `${w.message}\n`).join("")}`;
}

export function renderGraph(
  graph: typeof GraphReport15.Type,
  format: Format,
  mermaid: boolean,
): string {
  if (mermaid) return graph.mermaid;
  if (format === "json") return printJson(GraphReport15, graph);
  return `# Task graph\n\n${graph.shape}${graph.shape === "tree" ? ` (${graph.orientation})` : ""}\n\nRequested Task: ${graph.task_id}\nAncestors: ${graph.ancestors.join(", ") || "none"}\nDescendants: ${graph.descendants.join(", ") || "none"}\nReady next: ${graph.lightest_next.join(", ") || "none"}\n\n\`\`\`mermaid\n${graph.mermaid}\`\`\`\n\n${graph.nodes.map((n) => `- ${n.task.title} (${n.task.id}), ${n.ready ? "Ready" : n.blocked ? "Blocked" : n.task.status}, remaining energy ${n.remaining_energy.energy}, unweighted ${n.remaining_energy.unweighted}\n`).join("")}`;
}

export function renderBatchDepend(
  report: typeof BatchEdgeReport15.Type,
  format: Format,
): string {
  if (format === "json") return printJson(BatchEdgeReport15, report);
  return `${report.dry_run ? "Dry run\n" : ""}${report.results.map((row) => `${row.index}: ${"result" in row ? row.result.outcome : row.error.message}`).join("\n")}\n`;
}

function decodeEdgeInput(
  action: "depend" | "undepend",
  id: string,
  blocker: string,
  expected: number,
) {
  try {
    return Schema.decodeUnknownSync(dependBody)({
      task_id: id,
      blocker_id: blocker,
      from_version: expected,
    });
  } catch {
    throw invalidArgs(
      `${action} requires a nonempty task-id, --${action === "depend" ? "on" : "from"} <nonempty blocker-id, at most ${idLimit} characters> and --expected-version <positive integer>. Choose visible Tasks in the same Profile and retry.`,
    );
  }
}

async function dependFailure(
  host: CommandHost,
  cfg: TaskSettings,
  scope: ProfileScope,
  error: unknown,
) {
  if (error instanceof HttpRefusal) {
    const conflict = Schema.decodeUnknownOption(TaskConflict)(error.body);
    if (Option.isSome(conflict)) {
      return withCurrent(
        4,
        "occ_conflict",
        "Task changed. Reload and retry with its current --expected-version.",
        conflict.value.latest,
        await writeReceiptCut(host, scope),
      );
    }
    const invalid = Schema.decodeUnknownOption(InvalidTaskInput)(error.body);
    if (
      Option.isSome(invalid) &&
      Option.isNone(Schema.decodeUnknownOption(DependencyRejected)(error.body))
    ) {
      return invalidArgs(
        "Dependency change rejected. Check both Task ids and --expected-version, then retry.",
      );
    }
  }
  return taskFailure(host, cfg, scope, error);
}

function dependencyCommand(host: CommandHost, action: "depend" | "undepend") {
  return Command.make(
    action,
    {
      id: Argument.String("task-id"),
      blocker: Flag.String(action === "depend" ? "on" : "from"),
      expected: Flag.Int("expected-version").pipe(Flag.withDefault(0)),
    },
    ({ id, blocker, expected }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const { task_id, blocker_id, from_version } = yield* Effect.try({
          try: () => decodeEdgeInput(action, id, blocker, expected),
          catch: asCliFailure,
        });
        const report = yield* Effect.tryPromise({
          try: () =>
            scopedTask(host, cfg, async (bound) => {
              const call = {
                params: { profile: bound.profile.id, task: task_id },
                payload: { blocker_id, from_version },
              };
              try {
                if (action === "depend")
                  return await bound.scope.request(
                    (api) => api.tasks.depend(call),
                    host.trace.request(),
                  );
                return await bound.scope.request(
                  (api) => api.tasks.undepend(call),
                  host.trace.request(),
                );
              } catch (error) {
                throw await dependFailure(host, cfg, bound.scope, error);
              }
            }),
          catch: asCliFailure,
        });
        yield* host.write(renderEdge(report, cfg.format));
      }),
  ).pipe(withGuide(action));
}

function graphCommand(host: CommandHost) {
  return Command.make(
    "graph",
    {
      id: Argument.String("task-id").pipe(Argument.optional),
      depth: Flag.Int("depth").pipe(Flag.optional),
      critical: booleanFlag("critical"),
    },
    ({ id: named, depth: levels, critical }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const id = Option.getOrUndefined(named);
        const depth = Option.getOrUndefined(levels);
        const problem = depthProblem(depth, id);
        if (problem) return yield* Effect.fail(problem);
        const task =
          id === undefined
            ? undefined
            : yield* Effect.try({
                try: () => {
                  try {
                    return Schema.decodeUnknownSync(TaskId)(id);
                  } catch {
                    throw invalidArgs(
                      "graph requires a nonempty task-id. Read todo list and retry with a full Task id.",
                    );
                  }
                },
                catch: asCliFailure,
              });
        if (cfg.format === "table") {
          return yield* Effect.fail(
            invalidArgs(
              "graph accepts json, md or mermaid. Choose --format json, md or mermaid.",
            ),
          );
        }
        if (task === undefined || depth !== undefined || critical) {
          const report = yield* Effect.tryPromise({
            try: () => readProfileGraph(host, cfg, { task, depth, critical }),
            catch: asCliFailure,
          });
          yield* host.write(
            renderProfileGraph(report, cfg.format, host.graphMermaid),
          );
          return;
        }
        const report = yield* Effect.tryPromise({
          try: () =>
            scopedTask(host, cfg, ({ scope, profile }) =>
              scope.request(
                (api) =>
                  api.tasks.graph({ params: { profile: profile.id, task } }),
                host.trace.request(),
              ),
            ),
          catch: asCliFailure,
        });
        yield* host.write(renderGraph(report, cfg.format, host.graphMermaid));
      }),
  ).pipe(withGuide("graph"));
}

function batchDependCommand(
  host: CommandHost,
  readBatchFile: (path: string) => string,
) {
  return Command.make(
    "batch-depend",
    {
      file: Flag.String("file"),
      dryRun: booleanFlag("dry-run"),
    },
    ({ file, dryRun }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const text = yield* Effect.try({
          try: () => readBatchFile(file),
          catch: (error) =>
            error instanceof CliFailure
              ? error
              : new CliFailure(1, "runtime_error", String(error)),
        });
        const body = yield* Effect.try({
          try: () => {
            try {
              return Schema.decodeUnknownSync(BatchEdgeRequest, {
                onExcessProperty: "error",
              })(JSON.parse(text));
            } catch {
              throw invalidArgs(
                "Invalid --file input. Supply a JSON object with items containing action depend|undepend, nonempty dependent_id/blocker_id and a positive integer from_version. Check todo schema batch-depend-input, fix the file and retry.",
              );
            }
          },
          catch: asCliFailure,
        });
        const report = yield* Effect.tryPromise({
          try: () =>
            scopedTask(host, cfg, ({ scope, profile }) =>
              scope.request(
                (api) =>
                  api.tasks.batchDepend({
                    params: { profile: profile.id },
                    payload: {
                      ...body,
                      dry_run: dryRun || body.dry_run || false,
                    },
                  }),
                host.trace.request(),
              ),
            ),
          catch: asCliFailure,
        });
        const exit = report.results.reduce<0 | 1 | 2 | 3 | 4>(
          (max, row) =>
            "error" in row && row.exit_code > max ? row.exit_code : max,
          0,
        );
        yield* host.write(
          renderBatchDepend(report, cfg.format),
          process.stdout,
          exit === 0,
        );
        if (exit > 0) {
          return yield* Effect.fail(
            new PrintedFailure(
              exit,
              "batch_depend_failed",
              "Batch dependency change failed.",
            ),
          );
        }
      }),
  ).pipe(withGuide("batch-depend"));
}

export const taskDependencies = (
  host: CommandHost,
  readBatchFile: (path: string) => string = defaultReadBatchFile,
) =>
  [
    dependencyCommand(host, "depend"),
    dependencyCommand(host, "undepend"),
    graphCommand(host),
    batchDependCommand(host, readBatchFile),
  ] as const;
