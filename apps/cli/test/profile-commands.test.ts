import { BunServices } from "@effect/platform-bun";
import { HttpRefusal } from "@todo/client-core";
import { exitStatus } from "@todo/contract";
import { Effect } from "effect";
import { CliError, Command } from "effect/cli";
import { afterAll, expect, it, vi } from "vitest";
import { withScratch } from "../../../harness/src/scratch.ts";
import { prepareArgv } from "../src/argv.ts";
import { cliRoot } from "../src/command-context.ts";
import { renderFailure } from "../src/failure-output.ts";
import { asCliFailure, invalidArgs } from "../src/output.ts";
import { profileCommands } from "../src/profile-commands.ts";
import { sessionFile } from "../src/session-files.ts";
import { cliTrace } from "../src/trace.ts";

// P2 bf9ff7ab: exercises `todo profile list`, `todo profile delete`, and `todo lookup` through Effect's CLI parser and
// `profileCommands(host)` against an in-memory client (zero ports, zero binaries).

vi.useFakeTimers();
vi.setSystemTime(new Date("2030-01-01T00:00:00.000Z"));
afterAll(() => vi.useRealTimers());

type Call = { readonly route: string; readonly input: unknown };

interface MockHandlers {
  readonly profiles?: (input: {
    readonly query: { readonly include_projects?: "true" | "false" };
  }) => Promise<unknown>;
  readonly deleteProfile?: (input: {
    readonly params: { readonly profile: string };
    readonly payload: {
      readonly with_tasks: boolean;
      readonly dry_run: boolean;
    };
  }) => Promise<unknown>;
  readonly lookup?: (input: {
    readonly query: { readonly prefix: string };
  }) => Promise<unknown>;
}

function makeMock(handlers: MockHandlers) {
  const calls: Call[] = [];
  let connects = 0;
  const api = {
    reads: {
      profiles: (input: {
        readonly query: { readonly include_projects?: "true" | "false" };
      }) => {
        calls.push({ route: "reads.profiles", input });
        return handlers.profiles
          ? handlers.profiles(input)
          : Promise.resolve([]);
      },
      deleteProfile: (input: {
        readonly params: { readonly profile: string };
        readonly payload: {
          readonly with_tasks: boolean;
          readonly dry_run: boolean;
        };
      }) => {
        calls.push({ route: "reads.deleteProfile", input });
        return handlers.deleteProfile
          ? handlers.deleteProfile(input)
          : Promise.reject(new Error("unexpected deleteProfile"));
      },
      lookup: (input: { readonly query: { readonly prefix: string } }) => {
        calls.push({ route: "reads.lookup", input });
        return handlers.lookup ? handlers.lookup(input) : Promise.resolve([]);
      },
    },
  };
  const client = {
    setScope: ({
      credential,
      profile,
    }: {
      readonly credential: string;
      readonly profile: null;
    }) => {
      calls.push({ route: "setScope", input: { credential, profile } });
      return {
        request: async (fn: (a: typeof api) => Promise<unknown>) => fn(api),
      };
    },
  };
  return {
    calls,
    get connects() {
      return connects;
    },
    connect: async () => {
      connects++;
      return { client };
    },
  };
}

async function runProfileCli(
  argv: readonly string[],
  mock: ReturnType<typeof makeMock>,
  database: string,
) {
  const { args, format, validate } = prepareArgv(argv);
  const written: string[] = [];
  const host = {
    trace: cliTrace(undefined, "test"),
    write: (text: string) =>
      Effect.sync(() => {
        written.push(text);
      }),
    local: () => ({
      database,
      connect: mock.connect,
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
    const failure = CliError.isCliError(error)
      ? invalidArgs(
          error._tag === "ShowHelp"
            ? error.errors.map(({ message }) => message).join("; ") ||
                "a subcommand is required; run todo --help"
            : String(error),
        )
      : asCliFailure(error);
    return { exitCode: failure.exitCode, text: renderFailure(failure, format) };
  }
}

async function withSession(
  fn: (database: string) => Promise<void>,
  options: {
    readonly profile?: string;
    readonly credentialProfile?: string;
  } = {},
) {
  return withScratch("p2-profiles", async (root) => {
    const database = `${root}/todo.db`;
    sessionFile(database, {
      profile: options.profile ?? "default",
      ...(options.credentialProfile
        ? { credentialProfile: options.credentialProfile }
        : {}),
    }).save("sess_owner_token");
    await fn(database);
  });
}

const workProfile = {
  id: "prof-work",
  name: "Work",
  created_at: "2030-01-01T00:00:00.000Z",
  updated_at: "2030-01-01T00:00:00.000Z",
};

const defaultProfile = {
  id: "default",
  name: "default",
  created_at: "2030-01-01T00:00:00.000Z",
  updated_at: "2030-01-01T00:00:00.000Z",
};

it("runs `todo profile list` and `--projects` in json, md, and table and drops server extras", async () => {
  await withSession(async (database) => {
    const mock = makeMock({
      profiles: async ({ query }) =>
        query.include_projects === "true"
          ? [
              {
                ...defaultProfile,
                open_task_count: 1,
                inbox_task_count: 1,
                visible_task_count: 2,
                projects: [{ id: "proj-1", name: "Ops", server_extra: true }],
                extra_field: "drop-me",
              },
              {
                ...workProfile,
                open_task_count: 0,
                inbox_task_count: 0,
                visible_task_count: 0,
                projects: [],
              },
            ]
          : [
              {
                ...defaultProfile,
                open_task_count: 1,
                inbox_task_count: 1,
                visible_task_count: 2,
                extra_field: "drop-me",
              },
            ],
    });

    const jsonRes = await runProfileCli(
      ["profile", "list", "--format", "json"],
      mock,
      database,
    );
    expect(jsonRes.exitCode).toBe(0);
    const parsed = JSON.parse(jsonRes.text);
    expect(parsed.generated_at).toBe("2030-01-01T00:00:00Z");
    expect(parsed.operation_position).toBeUndefined();
    expect(Object.keys(parsed.profiles[0])).not.toContain("extra_field");
    expect(parsed.profiles[0].visible_task_count).toBe(2);

    const mdRes = await runProfileCli(["profile", "list"], mock, database);
    expect(mdRes).toEqual({
      exitCode: 0,
      text: "- default (2 Tasks)\n",
    });

    const tableRes = await runProfileCli(
      ["profile", "list", "--format", "table"],
      mock,
      database,
    );
    expect(tableRes).toEqual({
      exitCode: 0,
      text: "- default (2 Tasks)\n",
    });

    const dirRes = await runProfileCli(
      ["profile", "list", "--projects"],
      mock,
      database,
    );
    expect(dirRes).toEqual({
      exitCode: 0,
      text: "## default (default)\n\n- Ops (proj-1)\n\n## Work (prof-work)\n\nNo Projects\n",
    });

    const dirJson = await runProfileCli(
      ["profile", "list", "--projects", "--format", "json"],
      mock,
      database,
    );
    expect(JSON.parse(dirJson.text).profiles[0].projects).toEqual([
      { id: "proj-1", name: "Ops" },
    ]);
    expect(JSON.parse(dirJson.text).profiles[1].projects).toEqual([]);
    expect(mock.calls.filter((c) => c.route === "setScope")).toHaveLength(5);
    expect(
      mock.calls
        .filter((c) => c.route === "setScope")
        .every((c) => (c.input as { profile: null }).profile === null),
    ).toBe(true);
  });
});

it("resolves `profile delete` by name or id, lifts operation_position only on live JSON, and omits on dry-run", async () => {
  await withSession(async (database) => {
    const deleteCalls: unknown[] = [];
    const mock = makeMock({
      profiles: async () => [
        {
          ...defaultProfile,
          open_task_count: 0,
          inbox_task_count: 0,
          visible_task_count: 0,
        },
        {
          ...workProfile,
          open_task_count: 1,
          inbox_task_count: 1,
          visible_task_count: 1,
        },
      ],
      deleteProfile: async (input) => {
        deleteCalls.push(input);
        return {
          operation_position: {
            generation: "gen-1",
            seq: 9,
            extra_pos: "drop",
          },
          generated_at: "2030-01-01T00:00:00.000Z",
          profile: { ...workProfile, extra_prof: "drop" },
          dry_run: input.payload.dry_run,
          tasks_affected: 1,
          sessions_revoked: 0,
          access_tokens_revoked: 2,
          extra_report: "drop",
        };
      },
    });

    const liveJson = await runProfileCli(
      ["profile", "delete", "Work", "--with-tasks", "--format", "json"],
      mock,
      database,
    );
    expect(liveJson.exitCode).toBe(0);
    expect(deleteCalls[0]).toEqual({
      params: { profile: "prof-work" },
      payload: { with_tasks: true, dry_run: false },
    });
    expect(Object.keys(JSON.parse(liveJson.text))).toEqual([
      "operation_position",
      "generated_at",
      "profile",
      "dry_run",
      "tasks_affected",
      "sessions_revoked",
      "access_tokens_revoked",
    ]);
    expect(JSON.parse(liveJson.text)).toMatchObject({
      operation_position: { generation: "gen-1", seq: 9 },
      dry_run: false,
      tasks_affected: 1,
      sessions_revoked: 0,
      access_tokens_revoked: 2,
    });

    const dryJson = await runProfileCli(
      ["profile", "delete", "prof-work", "--dry-run", "--format", "json"],
      mock,
      database,
    );
    expect(dryJson.exitCode).toBe(0);
    expect(deleteCalls[1]).toEqual({
      params: { profile: "prof-work" },
      payload: { with_tasks: false, dry_run: true },
    });
    expect(Object.keys(JSON.parse(dryJson.text))).toEqual([
      "generated_at",
      "profile",
      "dry_run",
      "tasks_affected",
      "sessions_revoked",
      "access_tokens_revoked",
    ]);

    const mdLive = await runProfileCli(
      ["profile", "delete", "Work", "--with-tasks"],
      mock,
      database,
    );
    expect(mdLive).toEqual({
      exitCode: 0,
      text: 'Deleted Profile "Work"; 1 Tasks; 2 Access Tokens revoked\n',
    });

    const tableDry = await runProfileCli(
      ["profile", "delete", "Work", "--dry-run", "--format", "table"],
      mock,
      database,
    );
    expect(tableDry).toEqual({
      exitCode: 0,
      text: 'Would delete Profile "Work"; 1 Tasks; 2 Access Tokens revoked\n',
    });
  });
});

it("forwards unlisted non-empty names on `profile delete`, refuses empty names cleanly, and maps all server refusals", async () => {
  await withSession(async (database) => {
    const mockNotFound = makeMock({
      profiles: async () => [
        {
          ...defaultProfile,
          open_task_count: 0,
          inbox_task_count: 0,
          visible_task_count: 0,
        },
      ],
      deleteProfile: async () => {
        throw new HttpRefusal(404, {
          ...exitStatus(3),
          generated_at: "2030-01-01T00:00:00Z",
          code: "not_found",
          message: "Profile not found; run todo profile list",
        });
      },
    });
    const unlisted = await runProfileCli(
      ["profile", "delete", "ghost", "--format", "json"],
      mockNotFound,
      database,
    );
    expect(unlisted.exitCode).toBe(3);
    expect(
      mockNotFound.calls.some((c) => c.route === "reads.deleteProfile"),
    ).toBe(true);
    expect(JSON.parse(unlisted.text)).toMatchObject({
      code: "not_found",
      message: "Profile not found; run todo profile list",
      exit_code: 3,
    });

    const empty = await runProfileCli(
      ["profile", "delete", "", "--format", "json"],
      mockNotFound,
      database,
    );
    expect(empty.exitCode).toBe(3);
    expect(JSON.parse(empty.text)).toMatchObject({
      code: "not_found",
      message: "Profile not found; run todo profile list",
      exit_code: 3,
    });

    const mockNotEmpty = makeMock({
      profiles: async () => [
        {
          ...defaultProfile,
          open_task_count: 1,
          inbox_task_count: 1,
          visible_task_count: 1,
        },
      ],
      deleteProfile: async () => {
        throw new HttpRefusal(422, {
          ...exitStatus(2),
          generated_at: "2030-01-01T00:00:00Z",
          code: "profile_not_empty",
          message:
            "Profile has 3 visible Tasks; use --with-tasks to delete them recoverably first",
          details: { visible_task_count: 3 },
        });
      },
    });
    const notEmpty = await runProfileCli(
      ["profile", "delete", "default", "--format", "json"],
      mockNotEmpty,
      database,
    );
    expect(notEmpty.exitCode).toBe(2);
    expect(JSON.parse(notEmpty.text)).toMatchObject({
      code: "profile_not_empty",
      details: { visible_task_count: 3 },
      exit_code: 2,
    });

    const mockLast = makeMock({
      profiles: async () => [
        {
          ...defaultProfile,
          open_task_count: 0,
          inbox_task_count: 0,
          visible_task_count: 0,
        },
      ],
      deleteProfile: async () => {
        throw new HttpRefusal(422, {
          ...exitStatus(2),
          generated_at: "2030-01-01T00:00:00Z",
          code: "last_profile",
          message:
            "The last remaining Profile cannot be deleted; create another Profile first",
          details: { visible_task_count: 0 },
        });
      },
    });
    const last = await runProfileCli(
      ["profile", "delete", "default", "--format", "json"],
      mockLast,
      database,
    );
    expect(last.exitCode).toBe(2);
    expect(JSON.parse(last.text)).toMatchObject({
      code: "last_profile",
      details: { visible_task_count: 0 },
      exit_code: 2,
    });

    const mockForbidden = makeMock({
      profiles: async () => [],
      deleteProfile: async () => {
        throw new HttpRefusal(403, {
          _tag: "Forbidden",
          message: "owner_required",
          ...exitStatus(3),
        });
      },
    });
    const forbidden = await runProfileCli(
      ["profile", "delete", "default", "--format", "json"],
      mockForbidden,
      database,
    );
    expect(forbidden.exitCode).toBe(3);
    expect(JSON.parse(forbidden.text)).toMatchObject({
      code: "auth_required",
      message: "invalid or expired session; run todo login --profile default",
      exit_code: 3,
    });

    const mockUnauthorized = makeMock({
      profiles: async () => [],
      deleteProfile: async () => {
        throw new HttpRefusal(401, {
          _tag: "Unauthorized",
          message: "expired",
          ...exitStatus(3),
        });
      },
    });
    const unauth = await runProfileCli(
      ["profile", "delete", "default", "--format", "json"],
      mockUnauthorized,
      database,
    );
    expect(unauth.exitCode).toBe(3);
    expect(JSON.parse(unauth.text)).toMatchObject({
      code: "auth_required",
      message: "invalid or expired session; run todo login --profile default",
      exit_code: 3,
    });
  });
});

it("validates `todo lookup --prefix` before session/connect, preserves prefix case, and formats json/md/table", async () => {
  await withSession(
    async (database) => {
      const mock = makeMock({
        lookup: async () => [
          {
            profile: { id: "prof-work", name: "Work", extra_p: 1 },
            task_id: "45a312ac-0000-4000-8000-000000000001",
            title: "Audit log",
            project: null,
            extra_m: 1,
          },
        ],
      });

      const missing = await runProfileCli(
        ["lookup", "--format", "json"],
        mock,
        database,
      );
      expect(missing.exitCode).toBe(2);
      expect(mock.connects).toBe(0);

      for (const bad of ["", " 45", "xyz", "a".repeat(37)]) {
        const invalid = await runProfileCli(
          ["lookup", `--prefix=${bad}`, "--format", "json"],
          mock,
          database,
        );
        expect(invalid.exitCode, bad).toBe(2);
        expect(JSON.parse(invalid.text)).toMatchObject({
          code: "invalid_args",
          message: "--prefix must contain 1 to 36 hex digits or hyphens",
        });
        expect(mock.connects).toBe(0);
      }

      const jsonRes = await runProfileCli(
        [
          "lookup",
          "--prefix",
          "45A3",
          "--credential-profile",
          "admin key",
          "--format",
          "json",
        ],
        mock,
        database,
      );
      expect(jsonRes.exitCode).toBe(0);
      const parsed = JSON.parse(jsonRes.text);
      expect(parsed.prefix).toBe("45A3");
      expect(parsed.operation_position).toBeUndefined();
      expect(parsed.matches).toEqual([
        {
          profile: { id: "prof-work", name: "Work" },
          task_id: "45a312ac-0000-4000-8000-000000000001",
          title: "Audit log",
          project: null,
        },
      ]);

      const mdRes = await runProfileCli(
        ["lookup", "--prefix", "45A3", "--credential-profile", "admin key"],
        mock,
        database,
      );
      expect(mdRes).toEqual({
        exitCode: 0,
        text: "Work | prof-work | 45a312ac-0000-4000-8000-000000000001 | Audit log | No Project | todo show 45a312ac-0000-4000-8000-000000000001 --profile prof-work --credential-profile 'admin key'\n",
      });

      const tableRes = await runProfileCli(
        [
          "lookup",
          "--prefix",
          "45A3",
          "--credential-profile",
          "admin key",
          "--format",
          "table",
        ],
        mock,
        database,
      );
      expect(tableRes).toEqual({
        exitCode: 0,
        text: "Profile\tProfile id\tTask id\tTitle\tProject\tShow\nWork\tprof-work\t45a312ac-0000-4000-8000-000000000001\tAudit log\tNo Project\ttodo show 45a312ac-0000-4000-8000-000000000001 --profile prof-work --credential-profile 'admin key'\n",
      });
    },
    { credentialProfile: "admin key" },
  );

  await withSession(async (database) => {
    const emptyMock = makeMock({ lookup: async () => [] });
    const emptyJson = await runProfileCli(
      ["lookup", "--prefix", "ab", "--format", "json"],
      emptyMock,
      database,
    );
    expect(JSON.parse(emptyJson.text).matches).toEqual([]);
    const emptyMd = await runProfileCli(
      ["lookup", "--prefix", "ab"],
      emptyMock,
      database,
    );
    expect(emptyMd).toEqual({ exitCode: 0, text: "No matches\n" });

    const bareGroup = await runProfileCli(
      ["profile", "--format", "json"],
      emptyMock,
      database,
    );
    expect(bareGroup.exitCode).toBe(2);
    expect(JSON.parse(bareGroup.text).code).toBe("invalid_args");
  });
});
