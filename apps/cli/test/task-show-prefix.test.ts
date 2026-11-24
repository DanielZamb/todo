import { writeFileSync } from "node:fs";
import { BunServices } from "@effect/platform-bun";
import { expect, it } from "@effect/vitest";
import { HttpRefusal, profileSnapshotFromBootstrap } from "@todo/client-core";
import {
  Bootstrap,
  exitStatus,
  NotFound,
  Task,
  TaskRead,
} from "@todo/contract";
import { Effect, Schema } from "effect";
import { Command } from "effect/cli";
import { withScratch } from "../../../harness/src/scratch.ts";
import { prepareArgv } from "../src/argv.ts";
import { cliRoot } from "../src/command-context.ts";
import { CliErrorResponse } from "../src/error-shape.ts";
import { renderFailure } from "../src/failure-output.ts";
import { asCliFailure } from "../src/output.ts";
import { sessionFile } from "../src/session-files.ts";
import { taskCommands } from "../src/task-commands.ts";
import { TaskResponse } from "../src/task-output.ts";
import {
  classifyShowInput,
  resolvePrefixInCut,
} from "../src/task-show-prefix.ts";
import { cliTrace } from "../src/trace.ts";

type Call = {
  readonly route: string;
  readonly profile: string | null;
  readonly params?: Record<string, unknown>;
};

type FixtureEntry = {
  readonly base: Task;
  readonly read: typeof TaskRead.Type;
  readonly deleted?: boolean;
};

const NOW = "2030-11-24T12:00:00.000Z";
const DEFAULT_PROFILE = {
  id: Task.fields.profile_id.make("prof-1"),
  name: "Work",
} as const;

function makeFixtureTask(
  id: string,
  {
    profile_id = DEFAULT_PROFILE.id,
    title = `Task ${id}`,
    status = "open",
    deleted = false,
  }: {
    readonly profile_id?: string;
    readonly title?: string;
    readonly status?: "open" | "done" | "cancelled" | "snoozed";
    readonly deleted?: boolean;
  } = {},
): FixtureEntry {
  const raw = {
    id,
    profile_id,
    version: 3,
    title,
    description: "Prefix resolution fixture",
    project_id: null,
    priority: "P2" as const,
    scheduled_at: null,
    due_at: null,
    energy: null,
    estimate_min: null,
    source: "manual" as const,
    tags: [] as string[],
    external_id: null,
    occurrence: null,
    attachments: [],
    created_at: NOW,
    updated_at: NOW,
    completed_at: status === "done" ? NOW : null,
    deleted_at: deleted ? NOW : null,
    status,
  };
  const base = Schema.decodeUnknownSync(Task)(raw);
  const read = Schema.decodeUnknownSync(TaskRead)({
    ...raw,
    depends_on: [],
    blocks: [],
    ready: true,
    blocked: false,
  });
  return { base, read, deleted };
}

function makeBootstrap(
  profile: { readonly id: string; readonly name: string },
  visibleTasks: readonly Task[] = [],
) {
  return Schema.decodeUnknownSync(Bootstrap)({
    kind: "bootstrap",
    profile_id: profile.id,
    cursor: "cur-1",
    through: { generation: "g-1", seq: 1 },
    view_clock: { now: NOW, day: "2030-11-24", time_zone: "UTC" },
    tasks: visibleTasks,
    dependencies: [],
    graph: [],
    catalog: {
      profile: {
        id: profile.id,
        name: profile.name,
        created_at: NOW,
        updated_at: NOW,
      },
      projects: [],
      tags: [],
      counts: { all: 0, today: 0, overdue: 0, scheduled: 0, inbox: 0 },
      views: {
        all: [
          { name: "P1", task_ids: [] },
          { name: "P2", task_ids: [] },
          { name: "P3", task_ids: [] },
          { name: "P4", task_ids: [] },
        ],
        today: [
          { name: "Overdue", task_ids: [] },
          { name: "Due today", task_ids: [] },
          { name: "Scheduled today", task_ids: [] },
        ],
        overdue: [{ name: "Overdue", task_ids: [] }],
        scheduled: [{ name: "Scheduled", task_ids: [] }],
        inbox: [{ name: "Inbox", task_ids: [] }],
      },
      dependency_order: [],
      lightest_first: [],
    },
  });
}

const forbidden = (message: string) =>
  new HttpRefusal(403, {
    _tag: "Forbidden",
    message,
    exit_code: 3,
    exit_meaning: "not found or auth missing",
    generated_at: NOW,
    code: "forbidden",
  });

function standIn({
  profiles = [DEFAULT_PROFILE],
  knownProfiles = profiles,
  tasks = [],
  onPatches,
  onShow,
  onHistory,
  caseSensitiveShow = true,
  emptyBootstrapOnAbsent = false,
}: {
  readonly profiles?: readonly { readonly id: string; readonly name: string }[];
  readonly knownProfiles?: readonly {
    readonly id: string;
    readonly name: string;
  }[];
  readonly tasks?: readonly FixtureEntry[];
  readonly onPatches?: (profile: string | null) => unknown;
  readonly onShow?: (profile: string | null, taskId: string) => unknown;
  readonly onHistory?: (profile: string | null, taskId: string) => unknown;
  readonly caseSensitiveShow?: boolean;
  readonly emptyBootstrapOnAbsent?: boolean;
}) {
  const calls: Call[] = [];

  const handle = (
    group: string,
    endpoint: string,
    input?: { readonly params?: Record<string, unknown> },
  ): Promise<unknown> => {
    const profile =
      typeof input?.params?.profile === "string" ? input.params.profile : null;
    calls.push({
      route: `${group}.${endpoint}`,
      profile,
      ...(input?.params !== undefined && { params: input.params }),
    });

    if (group === "reads" && endpoint === "profiles") {
      return Promise.resolve(profiles);
    }

    if (group === "reads" && endpoint === "history") {
      const taskId = String(input?.params?.task ?? "");
      if (onHistory) return Promise.reject(onHistory(profile, taskId));
      return Promise.resolve([]);
    }

    if (group === "tasks" && endpoint === "show") {
      const taskId = String(input?.params?.task ?? "");
      if (onShow) return Promise.reject(onShow(profile, taskId));
      const known = knownProfiles.find((p) => p.id === profile);
      if (!known) {
        return Promise.reject(
          new HttpRefusal(
            404,
            new NotFound({ message: "Task not found", ...exitStatus(3) }),
          ),
        );
      }
      const found = tasks.find((entry) => {
        if (entry.deleted || entry.base.profile_id !== known.id) return false;
        return caseSensitiveShow
          ? entry.base.id === taskId
          : entry.base.id.toLowerCase() === taskId.toLowerCase();
      });
      if (!found) {
        return Promise.reject(
          new HttpRefusal(
            404,
            new NotFound({
              message: "Task not found",
              details: {
                profile: {
                  id: Task.fields.profile_id.make(known.id),
                  name: known.name,
                },
                task_id: taskId,
                recovery: `Run todo list --profile ${known.id} --prefix ${taskId}`,
              },
              ...exitStatus(3),
            }),
          ),
        );
      }
      return Promise.resolve(found.read);
    }

    return Promise.reject(
      new Error(`Unexpected RPC in test: ${group}.${endpoint}`),
    );
  };

  const api = new Proxy(
    {},
    {
      get: (_, group: string) =>
        new Proxy(
          {},
          {
            get:
              (_, endpoint: string) =>
              (input?: { readonly params?: Record<string, unknown> }) =>
                handle(group, endpoint, input),
          },
        ),
    },
  );

  const scoped = (profile: string | null) => ({
    profile,
    request: async (
      call: (api: unknown, profile: string | null) => Promise<unknown>,
    ) => call(api, profile),
    patches: () => {
      calls.push({ route: "patches.stream", profile });
      if (onPatches) {
        const refusal = onPatches(profile);
        return {
          next: () => Promise.reject(refusal),
          return: () => Promise.resolve({ done: true, value: undefined }),
        };
      }
      const known = knownProfiles.find((p) => p.id === profile);
      if (!known && !emptyBootstrapOnAbsent) {
        return {
          next: () =>
            Promise.reject(
              new HttpRefusal(404, {
                ...exitStatus(3),
                generated_at: NOW,
                code: "not_found",
                message:
                  "Profile not found; choose a Profile from GET /profiles",
              }),
            ),
          return: () => Promise.resolve({ done: true, value: undefined }),
        };
      }
      const active = known ?? {
        id: profile ?? DEFAULT_PROFILE.id,
        name: DEFAULT_PROFILE.name,
      };
      const visible = tasks
        .filter(
          (entry) => !entry.deleted && entry.base.profile_id === active.id,
        )
        .map((entry) => entry.base);
      return {
        next: () =>
          Promise.resolve({
            done: false,
            value: makeBootstrap(active, visible),
          }),
        return: () => Promise.resolve({ done: true, value: undefined }),
      };
    },
  });

  const client = {
    setScope: ({ profile }: { profile: string | null }) => scoped(profile),
    signOut: () => undefined,
  };

  return { calls, client };
}

async function withCredential(
  runTest: (database: string) => Promise<void>,
  profileName = DEFAULT_PROFILE.id,
) {
  await withScratch("cli-show-prefix", async (root) => {
    const database = `${root}/todo.db`;
    writeFileSync(database, "");
    sessionFile(database, { profile: profileName }).save("ses_test_token");
    await runTest(database);
  });
}

async function runCli(
  argv: readonly string[],
  world: ReturnType<typeof standIn>,
  database: string,
) {
  const fullArgv = ["--profile", DEFAULT_PROFILE.id, ...argv];
  const { args, format, graphMermaid, validate } = prepareArgv(fullArgv);
  validate();
  const written: string[] = [];
  const host = {
    trace: cliTrace(undefined, "test"),
    graphMermaid,
    write: (text: string) =>
      Effect.sync(() => {
        written.push(text);
      }),
    local: () => ({
      database,
      connect: async () => ({ client: world.client }),
    }),
  } as never;
  const app = cliRoot.pipe(Command.withSubcommands(taskCommands(host)));
  try {
    await Effect.runPromise(
      Command.runWith(app, { version: "test", renderErrors: false })([
        ...args,
      ]).pipe(Effect.provide(BunServices.layer)),
    );
    return { exitCode: 0 as const, text: written.join("") };
  } catch (error) {
    const failure = asCliFailure(error);
    return {
      exitCode: failure.exitCode,
      text: renderFailure(failure, format),
    };
  }
}

it("classifies empty, canonical lowercase UUID, hex prefixes, uppercase UUIDs, and direct fallbacks", () => {
  expect(classifyShowInput("")).toEqual({ kind: "empty" });
  expect(classifyShowInput("   \t ")).toEqual({ kind: "empty" });

  const uuidLower = "461b5b5b-1b94-4de1-ac3e-dcf5bcd98105";
  expect(classifyShowInput(uuidLower)).toEqual({
    kind: "direct",
    id: uuidLower,
  });

  const uuidUpper = "461B5B5B-1B94-4DE1-AC3E-DCF5BCD98105";
  expect(classifyShowInput(uuidUpper)).toEqual({
    kind: "prefix",
    raw: uuidUpper,
    prefix: uuidLower,
  });

  expect(classifyShowInput("461b5b5b")).toEqual({
    kind: "prefix",
    raw: "461b5b5b",
    prefix: "461b5b5b",
  });
  expect(classifyShowInput("4")).toEqual({
    kind: "prefix",
    raw: "4",
    prefix: "4",
  });
  expect(classifyShowInput("461B5B5B-1B")).toEqual({
    kind: "prefix",
    raw: "461B5B5B-1B",
    prefix: "461b5b5b-1b",
  });
  expect(classifyShowInput("461b5b5b-")).toEqual({
    kind: "prefix",
    raw: "461b5b5b-",
    prefix: "461b5b5b-",
  });

  for (const direct of [
    "task-1",
    "not-a-uuid",
    "461b5b5b!",
    " 461b5b5b",
    "a".repeat(37),
    "-",
    "---",
  ]) {
    expect(classifyShowInput(direct), direct).toEqual({
      kind: "direct",
      id: direct,
    });
  }
});

it("resolves a canonical lowercase UUID directly in 1 RPC before patches.stream, and skips patches.stream when missing", async () => {
  const fullId = "461b5b5b-1b94-4de1-ac3e-dcf5bcd98105";
  await withCredential(async (database) => {
    for (const format of ["md", "json", "table"] as const) {
      const world = standIn({ tasks: [makeFixtureTask(fullId)] });
      const result = await runCli(
        ["show", fullId, "--format", format],
        world,
        database,
      );
      expect(result.exitCode).toBe(0);
      expect(world.calls.map((c) => c.route)).toEqual([
        "reads.profiles",
        "tasks.show",
        "patches.stream",
      ]);
      if (format === "json") {
        const parsed = Schema.decodeUnknownSync(TaskResponse)(
          JSON.parse(result.text),
        );
        expect(parsed.task.id).toBe(fullId);
      } else {
        expect(result.text).toContain(fullId);
      }
    }

    const missingWorld = standIn({ tasks: [] });
    const missingRes = await runCli(
      ["show", fullId, "--format", "json"],
      missingWorld,
      database,
    );
    expect(missingRes.exitCode).toBe(3);
    expect(missingWorld.calls.map((c) => c.route)).toEqual([
      "reads.profiles",
      "tasks.show",
    ]);
  });
});

it("resolves unique short, uppercase, hyphenated prefixes, and uppercase full UUIDs using one reused cut", async () => {
  const fullId = "461b5b5b-1b94-4de1-ac3e-dcf5bcd98105";
  const otherId = "99999999-1b94-4de1-ac3e-dcf5bcd98105";
  await withCredential(async (database) => {
    for (const raw of [
      "461b5b5b",
      "461B5B5B",
      "461b5b5b-1b",
      "461B5B5B-1B94-4DE1-AC3E-DCF5BCD98105",
    ]) {
      for (const format of ["md", "json", "table"] as const) {
        const world = standIn({
          tasks: [makeFixtureTask(fullId), makeFixtureTask(otherId)],
        });
        const result = await runCli(
          ["show", raw, "--format", format],
          world,
          database,
        );
        expect(result.exitCode, `${raw}:${format}`).toBe(0);
        // Single patches.stream cut prefetched and reused after tasks.show without a second cut call.
        expect(world.calls.map((c) => c.route)).toEqual([
          "reads.profiles",
          "patches.stream",
          "tasks.show",
        ]);
        expect(world.calls[2]?.params?.task).toBe(fullId);
        if (format === "json") {
          const parsed = Schema.decodeUnknownSync(TaskResponse)(
            JSON.parse(result.text),
          );
          expect(parsed.task.id).toBe(fullId);
        } else {
          expect(result.text).toContain(fullId);
        }
      }
    }
  });
});

it("resolves all visible statuses, ignores deleted Tasks defensively in cut, and falls through cleanly", () => {
  // Synthetic snapshot containing a non-visible Task (deleted_at !== null) tests resolvePrefixInCut defense.
  const baseCut = profileSnapshotFromBootstrap(
    makeBootstrap(DEFAULT_PROFILE, []),
  );
  const visible = makeFixtureTask("b1000001-0000-4000-8000-000000000001").base;
  const deletedInCut = makeFixtureTask("b1000002-0000-4000-8000-000000000002", {
    deleted: true,
  }).base;
  const syntheticTasks = new Map([
    [visible.id, visible],
    [deletedInCut.id, deletedInCut],
  ]);
  expect(
    resolvePrefixInCut({ ...baseCut, tasks: syntheticTasks }, DEFAULT_PROFILE, {
      kind: "prefix",
      raw: "b100",
      prefix: "b100",
    }),
  ).toBe(visible.id);
  expect(
    resolvePrefixInCut(
      { ...baseCut, tasks: new Map([[deletedInCut.id, deletedInCut]]) },
      DEFAULT_PROFILE,
      { kind: "prefix", raw: "b1000002", prefix: "b1000002" },
    ),
  ).toBe("b1000002");
});

it("resolves all visible statuses and hides deleted Tasks end-to-end", async () => {
  await withCredential(async (database) => {
    for (const [idx, status] of (
      ["open", "done", "cancelled", "snoozed"] as const
    ).entries()) {
      const id = `a${idx}000000-0000-4000-8000-00000000000${idx}`;
      const deletedSamePrefix = `a${idx}000000-0000-4000-8000-ffffffffffff`;
      const world = standIn({
        tasks: [
          makeFixtureTask(id, { status }),
          makeFixtureTask(deletedSamePrefix, { deleted: true }),
        ],
      });
      const result = await runCli(
        ["show", `a${idx}00`, "--format", "json"],
        world,
        database,
      );
      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.text).task.id).toBe(id);
      expect(JSON.parse(result.text).task.status).toBe(status);
    }

    const deletedOnlyId = "dead0001-0000-4000-8000-000000000001";
    const worldDeleted = standIn({
      tasks: [makeFixtureTask(deletedOnlyId, { deleted: true })],
    });
    const deletedRes = await runCli(
      ["show", "dead0001", "--format", "json"],
      worldDeleted,
      database,
    );
    expect(deletedRes.exitCode).toBe(3);
    expect(worldDeleted.calls.map((c) => c.route)).toEqual([
      "reads.profiles",
      "patches.stream",
      "tasks.show",
    ]);
    const parsed = Schema.decodeUnknownSync(CliErrorResponse)(
      JSON.parse(deletedRes.text),
    );
    expect(parsed.code).toBe("not_found");
    expect(parsed.details).toMatchObject({
      profile: DEFAULT_PROFILE,
      task_id: "dead0001",
    });
  });
});

it("falls through on zero matches to preserve taskNotFound in an existing Profile and profileNotFound on an absent Profile", async () => {
  await withCredential(async (database) => {
    const existingWorld = standIn({ tasks: [] });
    const existingRes = await runCli(
      ["show", "0000abcd", "--format", "json"],
      existingWorld,
      database,
    );
    expect(existingRes.exitCode).toBe(3);
    expect(existingWorld.calls.map((c) => c.route)).toEqual([
      "reads.profiles",
      "patches.stream",
      "tasks.show",
    ]);
    const existingErr = Schema.decodeUnknownSync(CliErrorResponse)(
      JSON.parse(existingRes.text),
    );
    expect(existingErr.code).toBe("not_found");
    expect(existingErr.details).toMatchObject({
      profile: DEFAULT_PROFILE,
      task_id: "0000abcd",
    });

    const absentStreamWorld = standIn({
      profiles: [],
      knownProfiles: [],
      tasks: [],
    });
    const absentStreamRes = await runCli(
      ["show", "0000abcd", "--format", "json"],
      absentStreamWorld,
      database,
    );
    expect(absentStreamRes.exitCode).toBe(3);
    expect(absentStreamWorld.calls.map((c) => c.route)).toEqual([
      "reads.profiles",
      "patches.stream",
    ]);
    expect(JSON.parse(absentStreamRes.text)).toMatchObject({
      code: "not_found",
      message: "Profile not found; run todo init --profile <name>",
      exit_code: 3,
    });

    const absentFallbackWorld = standIn({
      profiles: [],
      knownProfiles: [],
      tasks: [],
      emptyBootstrapOnAbsent: true,
    });
    const absentFallbackRes = await runCli(
      ["show", "0000abcd", "--format", "json"],
      absentFallbackWorld,
      database,
    );
    expect(absentFallbackRes.exitCode).toBe(3);
    expect(absentFallbackWorld.calls.map((c) => c.route)).toEqual([
      "reads.profiles",
      "patches.stream",
      "tasks.show",
    ]);
    expect(JSON.parse(absentFallbackRes.text)).toMatchObject({
      code: "not_found",
      message: "Profile not found; run todo init --profile <name>",
      exit_code: 3,
    });
  });
});

it("preserves foreign token 403 profile_scope and 401 auth_required refusals on patches.stream", async () => {
  await withCredential(async (database) => {
    const scopeWorld = standIn({
      onPatches: () => forbidden("profile_scope"),
    });
    const scopeRes = await runCli(
      ["show", "461b5b5b", "--format", "json"],
      scopeWorld,
      database,
    );
    expect(scopeRes.exitCode).toBe(3);
    expect(scopeWorld.calls.map((c) => c.route)).toEqual([
      "reads.profiles",
      "patches.stream",
    ]);
    expect(JSON.parse(scopeRes.text)).toMatchObject({
      code: "not_found",
      message: "Profile not found; run todo init --profile <name>",
    });

    const authWorld = standIn({
      onPatches: () => new HttpRefusal(401, { _tag: "Unauthorized" }),
    });
    const authRes = await runCli(
      ["show", "461b5b5b", "--format", "json"],
      authWorld,
      database,
    );
    expect(authRes.exitCode).toBe(3);
    expect(authWorld.calls.map((c) => c.route)).toEqual([
      "reads.profiles",
      "patches.stream",
    ]);
    expect(JSON.parse(authRes.text)).toMatchObject({
      code: "auth_required",
      message: "invalid or expired session; run todo login --profile prof-1",
    });
  });
});

it("refuses ambiguous prefixes (2, 3, and 12 unsorted matches) cleanly in json, md, and table without tasks.show", async () => {
  const twoMatches = [
    "ab120002-0000-4000-8000-000000000002",
    "ab120001-0000-4000-8000-000000000001",
  ] as const;

  await withCredential(async (database) => {
    for (const format of ["json", "md", "table"] as const) {
      const world = standIn({
        tasks: twoMatches.map((id) => makeFixtureTask(id)),
      });
      const res = await runCli(
        ["show", "AB12", "--format", format],
        world,
        database,
      );
      expect(res.exitCode, format).toBe(2);
      expect(world.calls.map((c) => c.route)).toEqual([
        "reads.profiles",
        "patches.stream",
      ]);
      if (format === "json") {
        const parsed = Schema.decodeUnknownSync(CliErrorResponse)(
          JSON.parse(res.text),
        );
        expect(parsed.code).toBe("invalid_args");
        expect(parsed.exit_code).toBe(2);
        expect("details" in parsed).toBe(false);
        expect(parsed.message).toContain(
          'Ambiguous Task id prefix "AB12" matched 2 Tasks in Profile Work (prof-1): ab120001-0000-4000-8000-000000000001, ab120002-0000-4000-8000-000000000002.',
        );
      } else if (format === "table") {
        const lines = res.text.trimEnd().split("\n");
        expect(lines).toHaveLength(2);
        expect(lines[1]?.startsWith("ERROR\tinvalid_args\t")).toBe(true);
        expect(lines[1]).toContain("matched 2 Tasks");
      } else {
        expect(res.text).toContain("- code: invalid_args");
        expect(res.text).toContain("matched 2 Tasks");
      }
    }

    const threeWorld = standIn({
      tasks: [
        "ab120003-0000-4000-8000-000000000003",
        "ab120001-0000-4000-8000-000000000001",
        "ab120002-0000-4000-8000-000000000002",
      ].map((id) => makeFixtureTask(id)),
    });
    const threeRes = await runCli(
      ["show", "ab12", "--format", "json"],
      threeWorld,
      database,
    );
    expect(threeRes.exitCode).toBe(2);
    expect(JSON.parse(threeRes.text).message).toContain(
      "matched 3 Tasks in Profile Work (prof-1): ab120001-0000-4000-8000-000000000001, ab120002-0000-4000-8000-000000000002, ab120003-0000-4000-8000-000000000003.",
    );

    const twelveIds = Array.from({ length: 12 }, (_, idx) => {
      const n = String(idx + 1).padStart(2, "0");
      return `cd0000${n}-0000-4000-8000-0000000000${n}`;
    });
    const reversed = [...twelveIds].reverse();
    const twelveWorld = standIn({
      profiles: [{ id: DEFAULT_PROFILE.id, name: "Work\tTeam\nOps" }],
      knownProfiles: [{ id: DEFAULT_PROFILE.id, name: "Work\tTeam\nOps" }],
      tasks: reversed.map((id) => makeFixtureTask(id)),
    });
    const twelveRes = await runCli(
      ["show", "cd00", "--format", "table"],
      twelveWorld,
      database,
    );
    expect(twelveRes.exitCode).toBe(2);
    const tableLines = twelveRes.text.trimEnd().split("\n");
    expect(tableLines).toHaveLength(2);
    const errorLine = tableLines[1] ?? "";
    expect(errorLine).toContain("Profile Work Team Ops (prof-1):");
    expect(errorLine).toContain("matched 12 Tasks");
    expect(errorLine).toContain(", and 2 more.");
    for (const id of twelveIds.slice(0, 10)) expect(errorLine).toContain(id);
    for (const id of twelveIds.slice(10)) expect(errorLine).not.toContain(id);
  });
});

it("prefers an exact id match over another Task sharing that hex id as a prefix", async () => {
  await withCredential(async (database) => {
    const world = standIn({
      tasks: [
        makeFixtureTask("deadbeef"),
        makeFixtureTask("deadbeef-0000-4000-8000-000000000001"),
      ],
    });
    const result = await runCli(
      ["show", "deadbeef", "--format", "json"],
      world,
      database,
    );
    expect(result.exitCode).toBe(0);
    expect(world.calls.map((c) => c.route)).toEqual([
      "reads.profiles",
      "patches.stream",
      "tasks.show",
    ]);
    expect(world.calls[2]?.params?.task).toBe("deadbeef");
    expect(JSON.parse(result.text).task.id).toBe("deadbeef");
  });
});

it("rejects empty and whitespace-only Task ids locally with 0 RPCs", async () => {
  await withCredential(async (database) => {
    for (const bad of ["", "   "]) {
      const world = standIn({ tasks: [] });
      const res = await runCli(
        ["show", bad, "--format", "json"],
        world,
        database,
      );
      expect(res.exitCode).toBe(2);
      expect(world.calls).toEqual([]);
      const parsed = Schema.decodeUnknownSync(CliErrorResponse)(
        JSON.parse(res.text),
      );
      expect(parsed).toMatchObject({
        code: "invalid_args",
        message: "Task id must not be empty.",
        exit_code: 2,
      });
    }
  });
});

it("routes non-hex and hyphen-only ids straight to tasks.show in 1 RPC without patches.stream", async () => {
  await withCredential(async (database) => {
    for (const [raw, argv] of [
      ["task-1", ["show", "task-1", "--format", "json"]],
      ["461b5b5b!", ["show", "461b5b5b!", "--format", "json"]],
      ["---", ["--format", "json", "show", "--", "---"]],
    ] as const) {
      const world = standIn({ tasks: [] });
      const res = await runCli(argv, world, database);
      expect(res.exitCode, raw).toBe(3);
      expect(world.calls.map((c) => c.route)).toEqual([
        "reads.profiles",
        "tasks.show",
      ]);
      expect(world.calls[1]?.params?.task).toBe(raw);
    }
  });
});

it("keeps todo history untouched without opening patches.stream on a short hex prefix", async () => {
  await withCredential(async (database) => {
    const world = standIn({ tasks: [] });
    const res = await runCli(
      ["history", "461b5b5b", "--format", "json"],
      world,
      database,
    );
    expect(res.exitCode).toBe(0);
    expect(world.calls.map((c) => c.route)).toEqual([
      "reads.profiles",
      "reads.history",
    ]);
    expect(world.calls[1]?.params?.task).toBe("461b5b5b");
  });
});
