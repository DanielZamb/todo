import { BunServices } from "@effect/platform-bun";
import { describe, expect, it } from "@effect/vitest";
import { HttpRefusal } from "@todo/client-core";
import {
  Conflict,
  exitStatus,
  InvalidTask,
  NotFound,
  Task,
} from "@todo/contract";
import { Effect } from "effect";
import { CliError, Command } from "effect/cli";
import { withScratch } from "../../../harness/src/scratch.ts";
import { prepareArgv } from "../src/argv.ts";
import { cliRoot } from "../src/command-context.ts";
import { renderFailure } from "../src/failure-output.ts";
import { asCliFailure, invalidArgs, PrintedFailure } from "../src/output.ts";
import { manualPage, schemaOutput } from "../src/reference.ts";
import { sessionFile } from "../src/session-files.ts";
import { taskDependencies } from "../src/task-dependencies.ts";
import { cliTrace } from "../src/trace.ts";

const TaskId = Task.fields.id;
const ProfileId = Task.fields.profile_id;
const Instant = Task.fields.created_at;
const Version = Task.fields.version;

const makeTask = (id: string, title: string, version = 1) => ({
  title,
  description: null,
  project_id: null,
  priority: "P2" as const,
  scheduled_at: null,
  due_at: null,
  energy: 2,
  estimate_min: null,
  source: "manual" as const,
  tags: [],
  attachments: [],
  id: TaskId.make(id),
  profile_id: ProfileId.make("default"),
  version: Version.make(version),
  status: "open" as const,
  occurrence: null,
  created_at: Instant.make("2026-11-24T00:00:00.000Z"),
  updated_at: Instant.make("2026-11-24T00:00:00.000Z"),
  completed_at: null,
  deleted_at: null,
});

const sampleGraph = (shape: "tree" | "dag" = "tree") => ({
  shape,
  ...(shape === "tree" ? { orientation: "converging" as const } : {}),
  generated_at: Instant.make("2026-11-24T00:00:00.000Z"),
  profile_id: ProfileId.make("default"),
  task_id: TaskId.make("task-a"),
  ancestors: shape === "tree" ? [TaskId.make("task-b")] : [],
  descendants: [],
  lightest_next: shape === "tree" ? [TaskId.make("task-b")] : [],
  nodes: [
    {
      mermaid_id: "n0",
      task: makeTask("task-a", "Finish report", 2),
      in_degree: shape === "tree" ? 1 : 0,
      out_degree: 0,
      ready: false,
      blocked: true,
      depth: 1,
      remaining_energy: { energy: 3, unweighted: 1 },
    },
    {
      mermaid_id: "n1",
      task: {
        ...makeTask("task-b", "Gather metrics", 1),
        status: "done" as const,
      },
      in_degree: 0,
      out_degree: 1,
      ready: false,
      blocked: false,
      depth: 0,
      remaining_energy: { energy: 0, unweighted: 0 },
    },
  ],
  edges: [
    {
      profile_id: ProfileId.make("default"),
      dependent_id: TaskId.make("task-a"),
      blocker_id: TaskId.make("task-b"),
    },
  ],
  sources: [TaskId.make("task-b")],
  sinks: [TaskId.make("task-a")],
  topological_order: [TaskId.make("task-b"), TaskId.make("task-a")],
  mermaid: "graph TD\n  n1 --> n0",
});

type Call = { readonly route: string; readonly input: unknown };

function fakeClient(
  handlers: Partial<
    Record<
      "depend" | "undepend" | "graph" | "batchDepend",
      (input: unknown) => Promise<unknown>
    >
  >,
) {
  const calls: Call[] = [];
  const api = {
    reads: {
      profiles: async () => [{ id: "default", name: "default" }],
    },
    tasks: {
      depend: async (input: unknown) => {
        calls.push({ route: "tasks.depend", input });
        if (handlers.depend) return handlers.depend(input);
        throw new Error("unexpected depend call");
      },
      undepend: async (input: unknown) => {
        calls.push({ route: "tasks.undepend", input });
        if (handlers.undepend) return handlers.undepend(input);
        throw new Error("unexpected undepend call");
      },
      graph: async (input: unknown) => {
        calls.push({ route: "tasks.graph", input });
        if (handlers.graph) return handlers.graph(input);
        throw new Error("unexpected graph call");
      },
      batchDepend: async (input: unknown) => {
        calls.push({ route: "tasks.batchDepend", input });
        if (handlers.batchDepend) return handlers.batchDepend(input);
        throw new Error("unexpected batchDepend call");
      },
    },
  };
  const scoped = {
    request: async (call: (a: typeof api) => Promise<unknown>) => call(api),
    patches: () => ({
      next: () => Promise.reject(new Error("no bootstrap")),
      return: () => Promise.resolve({ done: true, value: undefined }),
    }),
  };
  return {
    calls,
    client: {
      setScope: () => scoped,
      signOut: () => undefined,
    },
  };
}

async function exec(
  argv: readonly string[],
  handlers: Parameters<typeof fakeClient>[0] = {},
  readBatchFile?: (path: string) => string,
) {
  return withScratch("cli-deps", async (root) => {
    const database = `${root}/todo.db`;
    sessionFile(database, { profile: "default" }).save("tok_test");
    const world = fakeClient(handlers);
    const { args, format, graphMermaid, validate } = prepareArgv(argv);
    validate();
    const stdout: string[] = [];
    const stderr: string[] = [];
    const host = {
      trace: cliTrace(undefined, "test"),
      graphMermaid,
      write: (text: string, stream?: { fd?: number }) =>
        Effect.sync(() => {
          (stream === process.stderr ? stderr : stdout).push(text);
        }),
      local: () => ({
        database,
        connect: async () => ({ client: world.client }),
      }),
    } as never;
    const app = cliRoot.pipe(
      Command.withSubcommands(taskDependencies(host, readBatchFile)),
    );
    try {
      await Effect.runPromise(
        Command.runWith(app, { version: "test", renderErrors: false })([
          ...args,
        ]).pipe(Effect.provide(BunServices.layer)),
      );
      return {
        exitCode: 0,
        stdout: stdout.join(""),
        stderr: stderr.join(""),
        calls: world.calls,
      };
    } catch (error) {
      if (error instanceof PrintedFailure) {
        return {
          exitCode: error.exitCode,
          stdout: stdout.join(""),
          stderr: stderr.join(""),
          calls: world.calls,
        };
      }
      const failure = CliError.isCliError(error)
        ? invalidArgs(
            error._tag === "ShowHelp"
              ? error.errors.map(({ message }) => message).join("; ") ||
                  "a subcommand is required; run todo --help"
              : String(error),
          )
        : asCliFailure(error);
      const rendered = renderFailure(failure, format);
      return {
        exitCode: failure.exitCode,
        stdout: stdout.join("") + (format === "json" ? rendered : ""),
        stderr: stderr.join("") + (format === "json" ? "" : rendered),
        calls: world.calls,
      };
    }
  });
}

describe("prepareArgv dependency & graph flags", () => {
  it("normalizes --on/--from dash values and graph --format mermaid", () => {
    const dep = prepareArgv([
      "depend",
      "t1",
      "--on",
      "-dash",
      "--expected-version",
      "1",
    ]);
    expect(dep.args).toContain("--on=-dash");

    const undep = prepareArgv([
      "undepend",
      "t1",
      "--from",
      "-dash",
      "--expected-version",
      "1",
    ]);
    expect(undep.args).toContain("--from=-dash");

    const ambig = prepareArgv(["depend", "t1", "--on", "--expected-version"]);
    expect(() => ambig.validate()).toThrow(/requires a value/u);

    const g1 = prepareArgv(["graph", "t1", "--format", "mermaid"]);
    expect(g1.graphMermaid).toBe(true);
    expect(g1.format).toBe("md");
    expect(g1.args).toEqual(["graph", "t1", "--format", "md"]);

    const g2 = prepareArgv(["--format=mermaid", "graph", "t1"]);
    expect(g2.graphMermaid).toBe(true);
    expect(g2.format).toBe("md");
    expect(g2.args).toEqual(["--format=md", "graph", "t1"]);

    const listMermaid = prepareArgv(["list", "--format", "mermaid"]);
    expect(listMermaid.graphMermaid).toBe(false);
    expect(listMermaid.args).toEqual(["list", "--format", "mermaid"]);

    const afterDash = prepareArgv(["graph", "t1", "--", "--format", "mermaid"]);
    expect(afterDash.graphMermaid).toBe(false);

    const dup = prepareArgv([
      "graph",
      "t1",
      "--format",
      "mermaid",
      "--format",
      "json",
    ]);
    expect(dup.graphMermaid).toBe(false);
    expect(() => dup.validate()).toThrow(/supplied only once/u);
  });
});

describe("depend and undepend", () => {
  it("prints json and md/table outputs for added, removed, and unchanged edges", async () => {
    const addedRes = await exec(
      [
        "depend",
        "task-a",
        "--on",
        "task-b",
        "--expected-version",
        "1",
        "--format",
        "json",
      ],
      {
        depend: async () => ({
          operation_position: { generation: "g1", seq: 5 },
          generated_at: "2026-11-24T00:00:00.000Z",
          outcome: "added",
          dependent_id: "task-a",
          blocker_id: "task-b",
          from_version: 1,
          to_version: 2,
          seq: 5,
          warnings: [
            {
              code: "many_dependencies",
              dependent_id: "task-a",
              count: 9,
              message:
                "This Task depends on 9 Tasks. That's a lot for one Task. It might be a whole Project, or it might be clearer to add a few intermediate Tasks that each depend on part of this work.",
            },
          ],
        }),
      },
    );
    expect(addedRes.exitCode).toBe(0);
    expect(JSON.parse(addedRes.stdout)).toMatchObject({
      outcome: "added",
      dependent_id: "task-a",
      blocker_id: "task-b",
      warnings: [{ code: "many_dependencies", count: 9 }],
    });

    const mdUndep = await exec(
      ["undepend", "task-a", "--from", "task-b", "--expected-version", "2"],
      {
        undepend: async () => ({
          generated_at: "2026-11-24T00:00:00.000Z",
          outcome: "unchanged",
          dependent_id: "task-a",
          blocker_id: "task-b",
          from_version: 2,
          to_version: 2,
          seq: null,
          warnings: [],
        }),
      },
    );
    expect(mdUndep.exitCode).toBe(0);
    expect(mdUndep.stdout).toBe("unchanged: task-a depends on task-b\n");
  });

  it("validates arguments and required flags before calling the API", async () => {
    const missingOn = await exec([
      "depend",
      "task-a",
      "--expected-version",
      "1",
      "--format",
      "json",
    ]);
    expect(missingOn.exitCode).toBe(2);
    expect(missingOn.calls).toEqual([]);
    expect(JSON.parse(missingOn.stdout)).toMatchObject({
      code: "invalid_args",
    });
    expect(JSON.parse(missingOn.stdout).message).toContain("--on");

    const missingFrom = await exec([
      "undepend",
      "task-a",
      "--expected-version",
      "1",
      "--format",
      "json",
    ]);
    expect(missingFrom.exitCode).toBe(2);
    expect(missingFrom.calls).toEqual([]);
    expect(JSON.parse(missingFrom.stdout)).toMatchObject({
      code: "invalid_args",
    });
    expect(JSON.parse(missingFrom.stdout).message).toContain("--from");

    const emptyOn = await exec([
      "depend",
      "task-a",
      "--on",
      "",
      "--expected-version",
      "1",
      "--format",
      "json",
    ]);
    expect(emptyOn.exitCode).toBe(2);
    expect(emptyOn.calls).toEqual([]);
    expect(JSON.parse(emptyOn.stdout)).toMatchObject({
      code: "invalid_args",
      message:
        "depend requires a nonempty task-id, --on <nonempty blocker-id, at most 200 characters> and --expected-version <positive integer>. Choose visible Tasks in the same Profile and retry.",
    });

    const badVersion = await exec([
      "depend",
      "task-a",
      "--on",
      "task-b",
      "--expected-version",
      "0",
      "--format",
      "json",
    ]);
    expect(badVersion.exitCode).toBe(2);
    expect(badVersion.calls).toEqual([]);
    expect(JSON.parse(badVersion.stdout)).toMatchObject({
      code: "invalid_args",
      message:
        "depend requires a nonempty task-id, --on <nonempty blocker-id, at most 200 characters> and --expected-version <positive integer>. Choose visible Tasks in the same Profile and retry.",
    });

    const emptyFrom = await exec([
      "undepend",
      "task-a",
      "--from",
      "",
      "--expected-version",
      "1",
      "--format",
      "json",
    ]);
    expect(emptyFrom.exitCode).toBe(2);
    expect(emptyFrom.calls).toEqual([]);
    expect(JSON.parse(emptyFrom.stdout)).toMatchObject({
      code: "invalid_args",
      message:
        "undepend requires a nonempty task-id, --from <nonempty blocker-id, at most 200 characters> and --expected-version <positive integer>. Choose visible Tasks in the same Profile and retry.",
    });

    const longBlocker = await exec([
      "undepend",
      "task-a",
      "--from",
      "x".repeat(201),
      "--expected-version",
      "1",
      "--format",
      "json",
    ]);
    expect(longBlocker.exitCode).toBe(2);
    expect(longBlocker.calls).toEqual([]);
    expect(JSON.parse(longBlocker.stdout)).toMatchObject({
      code: "invalid_args",
      message:
        "undepend requires a nonempty task-id, --from <nonempty blocker-id, at most 200 characters> and --expected-version <positive integer>. Choose visible Tasks in the same Profile and retry.",
    });
  });

  it("maps 409 conflicts, dependency refusals, and plain 422 InvalidTaskInput to candidate 15 shapes", async () => {
    const conflictRes = await exec(
      [
        "depend",
        "task-a",
        "--on",
        "task-b",
        "--expected-version",
        "1",
        "--format",
        "json",
      ],
      {
        depend: async () => {
          throw new HttpRefusal(
            409,
            new Conflict({
              ...exitStatus(4),
              latest: makeTask("task-a", "Changed", 4),
            }),
          );
        },
      },
    );
    expect(conflictRes.exitCode).toBe(4);
    expect(conflictRes.stderr).toContain("enrichment_unavailable");
    expect(JSON.parse(conflictRes.stdout)).toMatchObject({
      code: "occ_conflict",
      message:
        "Task changed. Reload and retry with its current --expected-version.",
      details: {
        current_version: 4,
        latest: { id: "task-a", version: 4 },
      },
    });

    const depErrRes = await exec(
      [
        "depend",
        "task-a",
        "--on",
        "task-b",
        "--expected-version",
        "1",
        "--format",
        "json",
      ],
      {
        depend: async () => {
          throw new HttpRefusal(422, {
            generated_at: "2026-11-24T00:00:00.000Z",
            message: "Cycle detected.",
            exit_code: 2,
            exit_meaning: "validation or usage",
            code: "dependency_cycle",
            details: {
              dependent_id: "task-a",
              blocker_id: "task-b",
              path: ["task-a", "task-b", "task-a"],
            },
          });
        },
      },
    );
    expect(depErrRes.exitCode).toBe(2);
    expect(JSON.parse(depErrRes.stdout)).toMatchObject({
      code: "dependency_cycle",
      message: "Cycle detected.",
      details: { dependent_id: "task-a", blocker_id: "task-b" },
    });

    const invalid422 = await exec(
      [
        "undepend",
        "task-a",
        "--from",
        "task-b",
        "--expected-version",
        "1",
        "--format",
        "json",
      ],
      {
        undepend: async () => {
          throw new HttpRefusal(
            422,
            new InvalidTask({
              ...exitStatus(2),
              message: "server text",
            }),
          );
        },
      },
    );
    expect(invalid422.exitCode).toBe(2);
    expect(JSON.parse(invalid422.stdout)).toMatchObject({
      code: "invalid_args",
      message:
        "Dependency change rejected. Check both Task ids and --expected-version, then retry.",
    });
  });
});

describe("graph", () => {
  it("renders json, md (tree and dag), and raw mermaid formats", async () => {
    const treeJson = await exec(["graph", "task-a", "--format", "json"], {
      graph: async () => sampleGraph("tree"),
    });
    expect(treeJson.exitCode).toBe(0);
    expect(JSON.parse(treeJson.stdout)).toMatchObject({
      shape: "tree",
      orientation: "converging",
      task_id: "task-a",
    });

    const treeMd = await exec(["graph", "task-a"], {
      graph: async () => sampleGraph("tree"),
    });
    expect(treeMd.exitCode).toBe(0);
    expect(treeMd.stdout).toBe(
      "# Task graph\n\ntree (converging)\n\nRequested Task: task-a\nAncestors: task-b\nDescendants: none\nReady next: task-b\n\n```mermaid\ngraph TD\n  n1 --> n0```\n\n- Finish report (task-a), Blocked, remaining energy 3, unweighted 1\n- Gather metrics (task-b), done, remaining energy 0, unweighted 0\n",
    );

    const dagMd = await exec(["graph", "task-a", "--format", "md"], {
      graph: async () => sampleGraph("dag"),
    });
    expect(dagMd.exitCode).toBe(0);
    expect(dagMd.stdout).toContain(
      "\ndag\n\nRequested Task: task-a\nAncestors: none\n",
    );

    const mermaidOut = await exec(["graph", "task-a", "--format", "mermaid"], {
      graph: async () => sampleGraph("tree"),
    });
    expect(mermaidOut.exitCode).toBe(0);
    expect(mermaidOut.stdout).toBe("graph TD\n  n1 --> n0");

    const mermaidPrefix = await exec(["--format=mermaid", "graph", "task-a"], {
      graph: async () => sampleGraph("tree"),
    });
    expect(mermaidPrefix.exitCode).toBe(0);
    expect(mermaidPrefix.stdout).toBe("graph TD\n  n1 --> n0");
  });

  it("rejects empty task-id, --format table, and maps 404 via taskFailure", async () => {
    const emptyId = await exec(["graph", "", "--format", "json"]);
    expect(emptyId.exitCode).toBe(2);
    expect(emptyId.calls).toEqual([]);
    expect(JSON.parse(emptyId.stdout)).toMatchObject({
      code: "invalid_args",
      message:
        "graph requires a nonempty task-id. Read todo list and retry with a full Task id.",
    });

    const tableRes = await exec(["graph", "task-a", "--format", "table"]);
    expect(tableRes.exitCode).toBe(2);
    expect(tableRes.calls).toEqual([]);
    expect(tableRes.stderr).toContain(
      "graph accepts json, md or mermaid. Choose --format json, md or mermaid.",
    );

    const missing = await exec(["graph", "task-missing", "--format", "json"], {
      graph: async () => {
        throw new HttpRefusal(
          404,
          new NotFound({
            ...exitStatus(3),
            message: "Task not found",
            details: {
              profile: { id: ProfileId.make("default"), name: "default" },
              task_id: TaskId.make("task-missing"),
              recovery: "Read todo list",
            },
          }),
        );
      },
    });
    expect(missing.exitCode).toBe(3);
    expect(JSON.parse(missing.stdout)).toMatchObject({
      code: "not_found",
      details: { task_id: "task-missing" },
    });
  });
});

describe("batch-depend", () => {
  it("reads files and stdin '-', enforces schema strictly, and propagates highest exit code", async () => {
    const readPaths: string[] = [];
    const previewRes = await exec(
      ["batch-depend", "--file", "-", "--dry-run", "--format", "md"],
      {
        batchDepend: async (input) => {
          expect(input).toMatchObject({
            payload: { dry_run: true },
          });
          return {
            generated_at: "2026-11-24T00:00:00.000Z",
            dry_run: true,
            results: [
              {
                index: 0,
                result: {
                  generated_at: "2026-11-24T00:00:00.000Z",
                  outcome: "added",
                  dependent_id: "task-a",
                  blocker_id: "task-b",
                  from_version: 1,
                  to_version: 2,
                  seq: 1,
                  warnings: [],
                  dry_run: true,
                },
              },
            ],
          };
        },
      },
      (path) => {
        readPaths.push(path);
        return JSON.stringify({
          items: [
            {
              action: "depend",
              dependent_id: "task-a",
              blocker_id: "task-b",
              from_version: 1,
            },
          ],
        });
      },
    );
    expect(readPaths).toEqual(["-"]);
    expect(previewRes.exitCode).toBe(0);
    expect(previewRes.stdout).toBe("Dry run\n0: added\n");

    const readErr = await exec(
      ["batch-depend", "--file", "missing.json", "--format", "json"],
      {},
      () => {
        throw new Error("ENOENT");
      },
    );
    expect(readErr.exitCode).toBe(1);
    expect(JSON.parse(readErr.stdout)).toMatchObject({
      code: "runtime_error",
    });

    for (const badText of [
      "{not-json",
      JSON.stringify({ items: [] }),
      JSON.stringify({
        items: [
          {
            action: "depend",
            dependent_id: "a",
            blocker_id: "b",
            from_version: 1,
          },
        ],
        excess: true,
      }),
    ]) {
      const invalid = await exec(
        ["batch-depend", "--file", "bad.json", "--format", "json"],
        {},
        () => badText,
      );
      expect(invalid.exitCode).toBe(2);
      expect(invalid.calls).toEqual([]);
      expect(JSON.parse(invalid.stdout)).toMatchObject({
        code: "invalid_args",
        message:
          "Invalid --file input. Supply a JSON object with items containing action depend|undepend, nonempty dependent_id/blocker_id and a positive integer from_version. Check todo schema batch-depend-input, fix the file and retry.",
      });
    }

    const mixedExit4 = await exec(
      ["batch-depend", "--file", "batch.json", "--format", "json"],
      {
        batchDepend: async () => ({
          operation_position: { generation: "g1", seq: 8 },
          generated_at: "2026-11-24T00:00:00.000Z",
          dry_run: false,
          results: [
            {
              index: 0,
              result: {
                generated_at: "2026-11-24T00:00:00.000Z",
                outcome: "added",
                dependent_id: "task-a",
                blocker_id: "task-b",
                from_version: 1,
                to_version: 2,
                seq: 8,
                warnings: [],
              },
            },
            {
              index: 1,
              exit_code: 2,
              error: {
                exit_code: 2,
                exit_meaning: "validation or usage",
                generated_at: "2026-11-24T00:00:00.000Z",
                code: "invalid_args",
                message: "Bad version",
              },
            },
            {
              index: 2,
              exit_code: 4,
              error: {
                exit_code: 4,
                exit_meaning: "Conflict",
                generated_at: "2026-11-24T00:00:00.000Z",
                code: "occ_conflict",
                message:
                  "Task changed. Reload and retry with its current --expected-version.",
                details: { current_version: 3 },
              },
            },
          ],
        }),
      },
      () =>
        JSON.stringify({
          items: [
            {
              action: "depend",
              dependent_id: "task-a",
              blocker_id: "task-b",
              from_version: 1,
            },
          ],
        }),
    );
    expect(mixedExit4.exitCode).toBe(4);
    expect(JSON.parse(mixedExit4.stdout).results).toHaveLength(3);
  });

  it("publishes manual pages with credentials, concurrency rules, flags, and examples", () => {
    for (const name of ["depend", "undepend", "batch-depend"] as const) {
      const page = manualPage(name);
      expect(page).toContain("A stored credential is required.");
      expect(page).toContain("Pass the Task's current Version.");
    }
    const graphPage = manualPage("graph");
    expect(graphPage).toContain("A stored credential is required.");
    expect(graphPage).toContain("No Task Versions change.");
    expect(graphPage).toContain("--format json|md|mermaid");
  });

  it("publishes depend-input and undepend-input Draft 2020-12 schemas", () => {
    const depSchema = schemaOutput("depend-input", false) as Record<
      string,
      unknown
    >;
    const undepSchema = schemaOutput("undepend-input", false) as Record<
      string,
      unknown
    >;
    expect(depSchema).toBeDefined();
    expect(undepSchema).toBeDefined();
    const { generated_at: _a, ...depRest } = depSchema;
    const { generated_at: _b, ...undepRest } = undepSchema;
    expect(depRest).toEqual(undepRest);
    expect(depRest.$schema).toBe(
      "https://json-schema.org/draft/2020-12/schema",
    );
    expect(depRest.required).toEqual(["blocker_id", "from_version"]);
    expect(Object.keys(depRest.properties as Record<string, unknown>)).toEqual([
      "blocker_id",
      "from_version",
    ]);
  });
});
