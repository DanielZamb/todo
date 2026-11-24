import { BunServices } from "@effect/platform-bun";
import { createClient, type HttpHost } from "@todo/client-core";
import { exitStatus } from "@todo/contract";
import { Effect } from "effect";
import { Command } from "effect/cli";
import { expect, it } from "vitest";
import { withScratch } from "../../../harness/src/scratch.ts";
import { prepareArgv } from "../src/argv.ts";
import { cliRoot } from "../src/command-context.ts";
import { renderFailure } from "../src/failure-output.ts";
import { asCliFailure } from "../src/output.ts";
import { profileCommands } from "../src/profile-commands.ts";
import { sessionFile } from "../src/session-files.ts";
import { cliTrace } from "../src/trace.ts";

function json(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { "X-Todo-Contract-Major": "1" },
  });
}

async function runCli(
  argv: readonly string[],
  http: HttpHost,
  database: string,
) {
  const { args, format, validate } = prepareArgv(argv);
  const written: string[] = [];
  const host = {
    trace: cliTrace(undefined, "test"),
    graphMermaid: false,
    write: (text: string) =>
      Effect.sync(() => {
        written.push(text);
      }),
    local: () => ({
      database,
      connect: async () => ({
        client: createClient({ baseUrl: "http://fixture.invalid", http }),
      }),
    }),
  } as never;
  const app = cliRoot.pipe(Command.withSubcommands(profileCommands(host)));
  try {
    validate();
    await Effect.runPromise(
      Command.runWith(app, { version: "test", renderErrors: false })([
        ...args,
      ]).pipe(Effect.provide(BunServices.layer)),
    );
    return { exitCode: 0, text: written.join("") };
  } catch (error) {
    const failure = asCliFailure(error);
    return { exitCode: failure.exitCode, text: renderFailure(failure, format) };
  }
}

it("routes `todo profile delete` through real createClient/createHttp on an unscoped session", async () => {
  const seen: Array<{
    method: string;
    path: string;
    auth: string | null;
    body: unknown;
  }> = [];
  const profiles = [
    {
      id: "prof-work",
      name: "Work",
      created_at: "2030-01-01T00:00:00.000Z",
      updated_at: "2030-01-01T00:00:00.000Z",
      open_task_count: 1,
      inbox_task_count: 1,
      visible_task_count: 1,
    },
    {
      id: "planning/Review + South",
      name: "planning/Review + South",
      created_at: "2030-01-01T00:00:00.000Z",
      updated_at: "2030-01-01T00:00:00.000Z",
      open_task_count: 0,
      inbox_task_count: 0,
      visible_task_count: 0,
    },
  ];
  let refuseNotEmpty = false;
  const http: HttpHost = async (request) => {
    const { pathname } = new URL(request.url);
    const body = request.method === "GET" ? null : await request.json();
    seen.push({
      method: request.method,
      path: pathname,
      auth: request.headers.get("authorization"),
      body,
    });
    if (request.method === "GET" && pathname === "/profiles") {
      return json(profiles);
    }
    if (request.method === "DELETE" && pathname.startsWith("/profiles/")) {
      if (refuseNotEmpty) {
        return json(
          {
            ...exitStatus(2),
            generated_at: "2030-01-01T00:00:00.000Z",
            code: "profile_not_empty",
            message:
              "Profile has 3 visible Tasks; use --with-tasks to delete them recoverably first",
            details: { visible_task_count: 3 },
          },
          422,
        );
      }
      const id = decodeURIComponent(pathname.slice("/profiles/".length));
      const matched = profiles.find((item) => item.id === id);
      if (!matched) {
        return json(
          {
            ...exitStatus(3),
            generated_at: "2030-01-01T00:00:00.000Z",
            code: "not_found",
            message: "Profile not found",
          },
          404,
        );
      }
      const dryRun = Boolean((body as { dry_run: boolean }).dry_run);
      return json({
        ...(dryRun
          ? {}
          : { operation_position: { generation: "gen-1", seq: 9 } }),
        generated_at: "2030-01-01T00:00:00.000Z",
        profile: {
          id: matched.id,
          name: matched.name,
          created_at: matched.created_at,
          updated_at: matched.updated_at,
        },
        dry_run: dryRun,
        tasks_affected: 1,
        sessions_revoked: 0,
        access_tokens_revoked: 2,
      });
    }
    return json({ message: "unexpected" }, 500);
  };

  await withScratch("p1-delete-cli-transport", async (root) => {
    const database = `${root}/todo.db`;
    sessionFile(database, { profile: "default" }).save("sess_owner_token");

    const live = await runCli(
      ["profile", "delete", "Work", "--with-tasks", "--format", "json"],
      http,
      database,
    );
    expect(live.exitCode).toBe(0);
    expect(JSON.parse(live.text)).toMatchObject({
      operation_position: { generation: "gen-1", seq: 9 },
      profile: { id: "prof-work", name: "Work" },
      dry_run: false,
      tasks_affected: 1,
    });

    const dry = await runCli(
      [
        "profile",
        "delete",
        "planning/Review + South",
        "--dry-run",
        "--format",
        "json",
      ],
      http,
      database,
    );
    expect(dry.exitCode).toBe(0);
    const parsedDry = JSON.parse(dry.text);
    expect(parsedDry.operation_position).toBeUndefined();
    expect(parsedDry.profile.id).toBe("planning/Review + South");

    refuseNotEmpty = true;
    const refused = await runCli(
      ["profile", "delete", "Work", "--format", "json"],
      http,
      database,
    );
    expect(refused.exitCode).toBe(2);
    expect(JSON.parse(refused.text)).toMatchObject({
      code: "profile_not_empty",
      details: { visible_task_count: 3 },
      exit_code: 2,
    });

    expect(seen.filter(({ method }) => method === "DELETE")).toEqual([
      {
        method: "DELETE",
        path: "/profiles/prof-work",
        auth: "Bearer sess_owner_token",
        body: { with_tasks: true, dry_run: false },
      },
      {
        method: "DELETE",
        path: "/profiles/planning%2FReview%20%2B%20South",
        auth: "Bearer sess_owner_token",
        body: { with_tasks: false, dry_run: true },
      },
      {
        method: "DELETE",
        path: "/profiles/prof-work",
        auth: "Bearer sess_owner_token",
        body: { with_tasks: false, dry_run: false },
      },
    ]);
  });
});
