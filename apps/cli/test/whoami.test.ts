import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { expect, it } from "@effect/vitest";
import { createClient, HttpRefusal } from "@todo/client-core";
import { CONTRACT_MAJOR, CONTRACT_MAJOR_HEADER } from "@todo/contract";
import { Effect } from "effect";
import { Command } from "effect/cli";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { prepareArgv } from "../src/argv.ts";
import { type CommandHost, cliRoot } from "../src/command-context.ts";
import { renderFailure } from "../src/failure-output.ts";
import { asCliFailure } from "../src/output.ts";
import { manualPage, schemaOutput } from "../src/reference.ts";
import { sessionCommands } from "../src/session-commands.ts";
import { sessionFile } from "../src/session-files.ts";
import { cliTrace } from "../src/trace.ts";

type FakeWhoamiServer = {
  readonly whoami: (credential: string | null) => unknown;
  readonly profiles: (credential: string | null) => readonly {
    readonly id: string;
    readonly name: string;
  }[];
};

async function invokeWhoamiHost(
  argv: readonly string[],
  localFactory: ReturnType<CommandHost["local"]>,
  output: string[],
  now: () => number = () => Date.parse("2030-01-01T00:00:00Z"),
) {
  const host: CommandHost = {
    trace: cliTrace(prepareArgv(argv).command, "dev"),
    write: (text) =>
      Effect.sync(() => {
        output.push(text);
      }),
    graphMermaid: false,
    now,
    local: () => localFactory,
  };
  const program = cliRoot.pipe(
    Command.withSubcommands([...sessionCommands(host)]),
  );
  const format = argv.includes("json")
    ? "json"
    : argv.includes("table")
      ? "table"
      : "md";
  try {
    await Effect.runPromise(
      Command.runWith(program as never, {
        version: "test",
        renderErrors: false,
      })(argv).pipe(Effect.provide(BunServices.layer)) as never,
    );
    return {
      exitCode: 0 as const,
      stdout: output.join(""),
    };
  } catch (error) {
    const failure = asCliFailure(error);
    return {
      exitCode: failure.exitCode,
      code: failure.code,
      message: failure.message,
      rendered: renderFailure(failure, format),
    };
  }
}

async function runWhoami(
  argv: readonly string[],
  database: string,
  server?: FakeWhoamiServer,
  now?: () => number,
) {
  const output: string[] = [];
  const calls: string[] = [];
  const seenCredentials: Array<string | null> = [];
  let connectCount = 0;

  const localFactory = {
    database,
    mode: "server",
    async connect() {
      connectCount += 1;
      return {
        client: {
          signOut() {
            calls.push("client.signOut");
          },
          setScope({ credential }: { credential: string | null }) {
            seenCredentials.push(credential);
            return {
              async request(
                fn: (api: unknown) => Effect.Effect<unknown, unknown>,
              ) {
                const api = {
                  signIn: {
                    signIn() {
                      calls.push("signIn.signIn");
                      return Effect.fail(new Error("must not signIn"));
                    },
                  },
                  credentials: {
                    whoami() {
                      calls.push("credentials.whoami");
                      try {
                        return Effect.succeed({
                          headers: { "cache-control": "no-store" },
                          body: server?.whoami(credential),
                        });
                      } catch (error) {
                        return Effect.fail(error);
                      }
                    },
                    issueToken() {
                      calls.push("credentials.issueToken");
                      return Effect.fail(new Error("must not issueToken"));
                    },
                  },
                  reads: {
                    profiles() {
                      calls.push("reads.profiles");
                      try {
                        return Effect.succeed(
                          server?.profiles(credential) ?? [],
                        );
                      } catch (error) {
                        return Effect.fail(error);
                      }
                    },
                  },
                };
                return Effect.runPromise(fn(api));
              },
            };
          },
        },
        async initialize() {
          calls.push("local.initialize");
          throw new Error("must not initialize");
        },
      };
    },
  } as unknown as ReturnType<CommandHost["local"]>;

  const result = await invokeWhoamiHost(argv, localFactory, output, now);
  return {
    ...result,
    calls,
    seenCredentials,
    connectCount,
  };
}

it("prints candidate 15 parity JSON, Markdown, and table output across profile names and --credential-profile", async () => {
  const scratch = createScratchDirectory("cli-whoami-ok-");
  try {
    const database = join(scratch.path, "todo.db");
    sessionFile(database, { profile: "work-cred" }).save("ses_owner_token");
    sessionFile(database, { profile: "Work Space" }).save(
      "ses_workspace_token",
    );
    sessionFile(database, { profile: "default" }).save("ses_default_token");

    const server: FakeWhoamiServer = {
      whoami: () => ({
        id: "cred-1",
        kind: "session",
        name: null,
        profile: null,
        scope: "read-write",
        created_at: "2030-01-01T00:00:00.000Z",
        expires_at: "2030-01-08T00:00:00.000Z",
        revoked_at: null,
        extra_additive_field: "must-not-leak",
      }),
      profiles: () => [
        { id: "default", name: "Default" },
        { id: "work-id", name: "Work Space" },
      ],
    };

    const jsonRes = await runWhoami(
      [
        "whoami",
        "--profile",
        "Work Space",
        "--credential-profile",
        "work-cred",
        "--format",
        "json",
      ],
      database,
      server,
    );
    expect(jsonRes.exitCode).toBe(0);
    expect(jsonRes.seenCredentials).toEqual(["ses_owner_token"]);
    expect(jsonRes.calls).toEqual([
      "credentials.whoami",
      "reads.profiles",
      "client.signOut",
    ]);
    const parsed = JSON.parse(jsonRes.stdout ?? "") as Record<string, unknown>;
    expect(Object.keys(parsed)).toEqual([
      "generated_at",
      "owner",
      "profile",
      "expires_at",
    ]);
    expect(parsed).toMatchObject({
      owner: "owner",
      profile: "work-id",
      expires_at: "2030-01-08T00:00:00Z",
    });

    const mdRes = await runWhoami(
      ["whoami", "--profile", "Work Space"],
      database,
      server,
    );
    expect(mdRes.exitCode).toBe(0);
    expect(mdRes.seenCredentials).toEqual(["ses_workspace_token"]);
    expect(mdRes.stdout).toBe(
      "owner (work-id) expires 2030-01-08T00:00:00Z (in 7d)\n",
    );

    const tableRes = await runWhoami(
      ["whoami", "--format", "table"],
      database,
      server,
    );
    expect(tableRes.exitCode).toBe(0);
    expect(tableRes.seenCredentials).toEqual(["ses_default_token"]);
    expect(tableRes.stdout).toBe(
      "owner (default) expires 2030-01-08T00:00:00Z (in 7d)\n",
    );

    const soonAt = () => Date.parse("2030-01-07T11:30:00Z");
    const soonMd = await runWhoami(
      [
        "whoami",
        "--profile",
        "Work Space",
        "--credential-profile",
        "work-cred",
      ],
      database,
      server,
      soonAt,
    );
    expect(soonMd.exitCode).toBe(0);
    expect(soonMd.stdout).toBe(
      "owner (work-id) expires 2030-01-08T00:00:00Z (in 12h 30m; renew with todo login --profile 'Work Space' --credential-profile work-cred)\n",
    );

    const soonTable = await runWhoami(
      ["whoami", "--format", "table"],
      database,
      server,
      soonAt,
    );
    expect(soonTable.exitCode).toBe(0);
    expect(soonTable.stdout).toBe(
      "owner (default) expires 2030-01-08T00:00:00Z (in 12h 30m; renew with todo login --profile default)\n",
    );

    const soonJson = await runWhoami(
      ["whoami", "--format", "json"],
      database,
      server,
      soonAt,
    );
    expect(soonJson.exitCode).toBe(0);
    expect(
      Object.keys(JSON.parse(soonJson.stdout ?? "") as Record<string, unknown>),
    ).toEqual(["generated_at", "owner", "profile", "expires_at"]);
  } finally {
    scratch.remove();
  }
});

it("supports read-only profile-scoped Tokens for their target Profile and refuses mismatched or missing Profiles with exit 3", async () => {
  const scratch = createScratchDirectory("cli-whoami-scope-");
  try {
    const database = join(scratch.path, "todo.db");
    sessionFile(database, { profile: "ci" }).save("tok_ci_readonly");

    const server: FakeWhoamiServer = {
      whoami: () => ({
        id: "cred-tok",
        kind: "token",
        name: "ci-read",
        profile: "work",
        scope: "read-only",
        created_at: "2030-01-01T00:00:00Z",
        expires_at: "2030-02-01T00:00:00Z",
        revoked_at: null,
      }),
      profiles: () => [
        { id: "work", name: "work" },
        { id: "other", name: "other" },
      ],
    };

    const allowed = await runWhoami(
      ["whoami", "--profile", "work", "--credential-profile", "ci"],
      database,
      server,
    );
    expect(allowed.exitCode).toBe(0);
    expect(allowed.stdout).toBe(
      "owner (work) expires 2030-02-01T00:00:00Z (in 31d)\n",
    );

    const mismatched = await runWhoami(
      ["whoami", "--profile", "other", "--credential-profile", "ci"],
      database,
      server,
    );
    expect(mismatched.exitCode).toBe(3);
    expect(mismatched.code).toBe("not_found");
    expect(mismatched.message).toBe(
      "Profile not found; run todo init --profile <name>",
    );

    const missing = await runWhoami(
      ["whoami", "--profile", "ghost", "--credential-profile", "ci"],
      database,
      server,
    );
    expect(missing.exitCode).toBe(3);
    expect(missing.code).toBe("not_found");
  } finally {
    scratch.remove();
  }
});

it("fails with auth_required without connecting, mutating, minting, or writing HOME when missing, revoked, or expired", async () => {
  const scratch = createScratchDirectory("cli-whoami-refuse-");
  try {
    const database = join(scratch.path, ".todo", "todo.db");

    // 1. Missing credential: fails before local.connect() and leaves scratch HOME completely empty.
    const missingDefault = await runWhoami(
      ["whoami", "--format", "json"],
      database,
    );
    expect(missingDefault.exitCode).toBe(3);
    expect(missingDefault.code).toBe("auth_required");
    expect(missingDefault.message).toBe("run todo login --profile default");
    expect(missingDefault.connectCount).toBe(0);
    expect(missingDefault.calls).toEqual([]);
    expect(readdirSync(scratch.path)).toEqual([]);

    const missingProfileCred = await runWhoami(
      ["whoami", "--credential-profile", "alt"],
      database,
    );
    expect(missingProfileCred.exitCode).toBe(3);
    expect(missingProfileCred.code).toBe("auth_required");
    expect(missingProfileCred.message).toBe(
      'No stored credential for credential Profile "alt". Run todo login --profile default --credential-profile alt.',
    );
    expect(missingProfileCred.connectCount).toBe(0);

    // 2. Stored revoked/expired credential: server 401 -> auth_required without deleting or modifying stored file.
    const file = sessionFile(database, { profile: "default" });
    file.save("tok_revoked_or_expired");
    const credDir = `${database}.credentials`;
    const [credEntry] = readdirSync(credDir);
    const credPath = join(credDir, credEntry as string);
    const beforeBytes = readFileSync(credPath, "utf8");
    const beforeMode = statSync(credPath).mode & 0o777;

    for (const detail of ["revoked", "expired", "invalid_credential"]) {
      const revoked = await runWhoami(
        ["whoami", "--format", "json"],
        database,
        {
          whoami() {
            throw new HttpRefusal(401, {
              _tag: "Unauthorized",
              message: detail,
              code: "unauthorized",
              exit_code: 3,
              exit_meaning: "not found or auth missing",
              generated_at: "2030-01-01T00:00:00Z",
            });
          },
          profiles: () => [],
        },
      );
      expect(revoked.exitCode).toBe(3);
      expect(revoked.code).toBe("auth_required");
      expect(revoked.message).toBe(
        "invalid or expired session; run todo login --profile default",
      );
      expect(revoked.calls).toEqual(["credentials.whoami", "client.signOut"]);
    }

    expect(readFileSync(credPath, "utf8")).toBe(beforeBytes);
    expect(statSync(credPath).mode & 0o777).toBe(beforeMode);
  } finally {
    scratch.remove();
  }
});

it("publishes manual page and schema metadata matching candidate 15", () => {
  const page = manualPage("whoami");
  expect(page).toContain("# todo man whoami");
  expect(page).toContain("todo whoami");
  expect(page).toContain("A stored credential is required.");
  expect(schemaOutput("whoami", false)).toMatchObject({
    type: "object",
    required: ["generated_at", "owner", "profile", "expires_at"],
  });
});

it("decodes real WithHeaders GET /auth/session and GET /profiles via in-memory createClient and maps 401 before profile resolution", async () => {
  const scratch = createScratchDirectory("cli-whoami-wire-");
  try {
    const database = join(scratch.path, "todo.db");
    sessionFile(database, { profile: "Work Space" }).save("ses_wire_token");

    let rejectSession = false;
    const seenRequests: Array<{
      readonly method: string;
      readonly pathname: string;
      readonly authorization: string | null;
    }> = [];

    const jsonResponse = (
      status: number,
      body: unknown,
      extraHeaders: Record<string, string> = {},
    ) =>
      new Response(JSON.stringify(body), {
        status,
        headers: {
          "content-type": "application/json",
          [CONTRACT_MAJOR_HEADER]: String(CONTRACT_MAJOR),
          ...extraHeaders,
        },
      });

    const client = createClient({
      baseUrl: "http://127.0.0.1:4311",
      http: async (request) => {
        const url = new URL(request.url);
        seenRequests.push({
          method: request.method,
          pathname: url.pathname,
          authorization: request.headers.get("authorization"),
        });
        if (request.method === "GET" && url.pathname === "/auth/session") {
          if (rejectSession) {
            return jsonResponse(401, {
              _tag: "Unauthorized",
              message: "revoked",
              code: "unauthorized",
              exit_code: 3,
              exit_meaning: "not found or auth missing",
              generated_at: "2030-01-01T00:00:00Z",
            });
          }
          return jsonResponse(
            200,
            {
              id: "cred-wire",
              kind: "session",
              name: null,
              profile: null,
              scope: "read-write",
              created_at: "2030-01-01T00:00:00.000Z",
              expires_at: "2030-01-08T00:00:00.000Z",
              revoked_at: null,
              extra_wire_field: "must-not-leak",
            },
            { "cache-control": "no-store" },
          );
        }
        if (request.method === "GET" && url.pathname === "/profiles") {
          return jsonResponse(200, [
            {
              id: "work-id",
              name: "Work Space",
              created_at: "2030-01-01T00:00:00Z",
              updated_at: "2030-01-01T00:00:00Z",
              open_task_count: 0,
              inbox_task_count: 0,
            },
          ]);
        }
        throw new Error(
          `Unexpected wire request: ${request.method} ${url.pathname}`,
        );
      },
    });

    const localFactory = {
      database,
      mode: "server",
      async connect() {
        return {
          client,
          async initialize() {
            throw new Error("must not initialize");
          },
        };
      },
    } as unknown as ReturnType<CommandHost["local"]>;

    const wireJson = await invokeWhoamiHost(
      ["whoami", "--profile", "Work Space", "--format", "json"],
      localFactory,
      [],
    );
    expect(wireJson.exitCode).toBe(0);
    expect(seenRequests).toEqual([
      {
        method: "GET",
        pathname: "/auth/session",
        authorization: "Bearer ses_wire_token",
      },
      {
        method: "GET",
        pathname: "/profiles",
        authorization: "Bearer ses_wire_token",
      },
    ]);
    const parsed = JSON.parse(wireJson.stdout ?? "") as Record<string, unknown>;
    expect(Object.keys(parsed)).toEqual([
      "generated_at",
      "owner",
      "profile",
      "expires_at",
    ]);
    expect(parsed).toMatchObject({
      owner: "owner",
      profile: "work-id",
      expires_at: "2030-01-08T00:00:00Z",
    });

    const wireMd = await invokeWhoamiHost(
      ["whoami", "--profile", "Work Space"],
      localFactory,
      [],
    );
    expect(wireMd.exitCode).toBe(0);
    expect(wireMd.stdout).toBe(
      "owner (work-id) expires 2030-01-08T00:00:00Z (in 7d)\n",
    );

    seenRequests.length = 0;
    rejectSession = true;
    const wire401 = await invokeWhoamiHost(
      ["whoami", "--profile", "Work Space", "--format", "json"],
      localFactory,
      [],
    );
    expect(wire401.exitCode).toBe(3);
    expect(wire401.code).toBe("auth_required");
    expect(wire401.message).toBe(
      "invalid or expired session; run todo login --profile 'Work Space'",
    );
    expect(seenRequests).toEqual([
      {
        method: "GET",
        pathname: "/auth/session",
        authorization: "Bearer ses_wire_token",
      },
    ]);
  } finally {
    scratch.remove();
  }
});
