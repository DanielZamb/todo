import { BunServices } from "@effect/platform-bun";
import { HttpRefusal } from "@todo/client-core";
import { CredentialInfo, IssuedCredential } from "@todo/contract";
import { Effect, Schema } from "effect";
import { CliError, Command } from "effect/cli";
import { afterAll, expect, it, vi } from "vitest";
import { withScratch } from "../../../harness/src/scratch.ts";
import { prepareArgv } from "../src/argv.ts";
import { cliRoot } from "../src/command-context.ts";
import { renderFailure } from "../src/failure-output.ts";
import { asCliFailure, invalidArgs } from "../src/output.ts";
import { sessionFile } from "../src/session-files.ts";
import { tokenCommand } from "../src/token-commands.ts";
import { cliTrace } from "../src/trace.ts";

// P2 b23ba420: exercises `todo token issue|list|revoke` through `prepareArgv`, Effect CLI parsing,
// and `tokenCommand` against an in-memory mock (zero ports, zero binaries).

vi.useFakeTimers();
vi.setSystemTime(new Date("2030-11-24T00:00:00.000Z"));
afterAll(() => vi.useRealTimers());

const decodeIssued = Schema.decodeUnknownSync(IssuedCredential);
const decodeInfo = Schema.decodeUnknownSync(CredentialInfo);

const issuedReply = decodeIssued({
  operation_position: { generation: "gen-tok", seq: 6 },
  id: "cred-1",
  kind: "token",
  name: "ci-reader",
  profile: "work",
  scope: "read-only",
  created_at: "2030-11-24T00:00:00.000Z",
  expires_at: "2031-02-22T00:00:00.000Z",
  revoked_at: null,
  credential: "tok_once",
});

const listReply = [
  decodeInfo({
    id: "cred-1",
    kind: "token",
    name: "ci-reader",
    profile: "work",
    scope: "read-only",
    created_at: "2030-11-24T00:00:00.000Z",
    expires_at: "2031-02-22T00:00:00.000Z",
    revoked_at: null,
  }),
];

function makeMock(handlers: {
  readonly issueToken?: (input: unknown) => Promise<unknown>;
  readonly listTokens?: () => Promise<unknown>;
  readonly revokeToken?: (input: unknown) => Promise<unknown>;
  readonly refuse?: () => unknown;
}) {
  const calls: { route: string; input?: unknown }[] = [];
  let signOuts = 0;
  let connects = 0;
  const api = {
    credentials: {
      issueToken: (input: unknown) => {
        calls.push({ route: "credentials.issueToken", input });
        if (handlers.refuse) return Promise.reject(handlers.refuse());
        return handlers.issueToken
          ? handlers.issueToken(input)
          : Promise.resolve(issuedReply);
      },
      listTokens: () => {
        calls.push({ route: "credentials.listTokens" });
        if (handlers.refuse) return Promise.reject(handlers.refuse());
        return handlers.listTokens
          ? handlers.listTokens()
          : Promise.resolve(listReply);
      },
      revokeToken: (input: unknown) => {
        calls.push({ route: "credentials.revokeToken", input });
        if (handlers.refuse) return Promise.reject(handlers.refuse());
        return handlers.revokeToken
          ? handlers.revokeToken(input)
          : Promise.resolve();
      },
    },
  };
  const client = {
    setScope: () => ({
      request: async (fn: (a: typeof api) => Promise<unknown>) => fn(api),
    }),
    signOut: () => {
      signOuts++;
    },
  };
  return {
    calls,
    get connects() {
      return connects;
    },
    get signOuts() {
      return signOuts;
    },
    connect: async () => {
      connects++;
      return { client };
    },
  };
}

async function runTokenCli(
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
  const app = cliRoot.pipe(Command.withSubcommands([tokenCommand(host)]));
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
    return {
      exitCode: failure.exitCode,
      text: renderFailure(failure, format),
    };
  }
}

async function withSession(fn: (database: string) => Promise<void>) {
  return withScratch("p2-tokens", async (root) => {
    const database = `${root}/todo.db`;
    sessionFile(database, { profile: "default" }).save("ses_owner");
    await fn(database);
  });
}

it("routes `token issue`, `token list`, and `token revoke` through api.credentials and calls client.signOut()", async () => {
  await withSession(async (database) => {
    const mock = makeMock({});

    const issueRes = await runTokenCli(
      [
        "token",
        "issue",
        "ci-reader",
        "--scope",
        "read-write",
        "--target-profile",
        "work",
        "--expires-at",
        "2031-02-22T00:00:00.000Z",
        "--format",
        "json",
      ],
      mock,
      database,
    );
    expect(issueRes.exitCode).toBe(0);
    expect(mock.calls[0]?.input).toEqual({
      payload: {
        name: "ci-reader",
        profile: "work",
        scope: "read-write",
        expires_at: "2031-02-22T00:00:00.000Z",
      },
    });
    const issuedParsed = JSON.parse(issueRes.text) as Record<string, unknown>;
    expect(issuedParsed.credential).toBe("tok_once");
    expect(issuedParsed.operation_position).toEqual({
      generation: "gen-tok",
      seq: 6,
    });

    const listRes = await runTokenCli(
      ["token", "list", "--format", "json"],
      mock,
      database,
    );
    expect(listRes.exitCode).toBe(0);
    const listParsed = JSON.parse(listRes.text) as {
      tokens: Record<string, unknown>[];
    };
    expect(listParsed.tokens).toHaveLength(1);
    expect(listParsed.tokens[0]).not.toHaveProperty("credential");

    const revokeRes = await runTokenCli(
      ["token", "revoke", "ci-reader", "--format", "json"],
      mock,
      database,
    );
    expect(revokeRes.exitCode).toBe(0);
    expect(mock.calls[2]?.input).toEqual({ params: { name: "ci-reader" } });
    expect(JSON.parse(revokeRes.text)).toEqual({
      generated_at: "2030-11-24T00:00:00Z",
      status: "revoked",
      name: "ci-reader",
    });

    const revokeMd = await runTokenCli(
      ["token", "revoke", "ci-reader", "--format", "md"],
      mock,
      database,
    );
    expect(revokeMd.exitCode).toBe(0);
    expect(revokeMd.text).toBe("revoked ci-reader\n");
    expect(mock.signOuts).toBe(4);
  });
});

it("refuses invalid token arguments before connecting and maps 403/401/400/404 refusals with signOut", async () => {
  await withSession(async (database) => {
    const parserMock = makeMock({});
    for (const badArgs of [
      ["token", "issue", "", "--format", "json"],
      ["token", "issue", "ci-bot", "--scope", "admin", "--format", "json"],
      ["token", "issue", "ci-bot", "--target-profile", "", "--format", "json"],
      ["token", "issue", "ci-bot", "--expires-at", "bad", "--format", "json"],
      ["token", "revoke", "", "--format", "json"],
    ]) {
      const res = await runTokenCli(badArgs, parserMock, database);
      expect(res.exitCode, badArgs.join(" ")).toBe(2);
      expect(JSON.parse(res.text).code, badArgs.join(" ")).toBe("invalid_args");
    }
    expect(parserMock.connects).toBe(0);

    const ownerOnlyMock = makeMock({
      refuse: () =>
        new HttpRefusal(403, {
          _tag: "Forbidden",
          exit_code: 3,
          exit_meaning: "not found or auth missing",
          message: "owner_required",
        }),
    });
    const ownerRes = await runTokenCli(
      ["token", "list", "--format", "json"],
      ownerOnlyMock,
      database,
    );
    expect(ownerRes.exitCode).toBe(3);
    expect(JSON.parse(ownerRes.text)).toMatchObject({
      code: "forbidden",
      message:
        "Owner Session required to manage Access Tokens; sign in with todo login",
    });

    const invalidIssueMock = makeMock({
      refuse: () =>
        new HttpRefusal(401, {
          _tag: "Unauthorized",
          exit_code: 3,
          exit_meaning: "not found or auth missing",
          message: "invalid_request",
        }),
    });
    const invalidIssueRes = await runTokenCli(
      ["token", "issue", "dup-name", "--format", "json"],
      invalidIssueMock,
      database,
    );
    expect(invalidIssueRes.exitCode).toBe(2);
    expect(JSON.parse(invalidIssueRes.text).code).toBe("invalid_args");

    const missingRevokeRes = await runTokenCli(
      ["token", "revoke", "missing-bot", "--format", "json"],
      invalidIssueMock,
      database,
    );
    expect(missingRevokeRes.exitCode).toBe(3);
    expect(JSON.parse(missingRevokeRes.text)).toMatchObject({
      code: "not_found",
      message: "Access Token not found; run todo token list",
    });

    const queryRejectedMock = makeMock({
      refuse: () =>
        new HttpRefusal(400, {
          exit_code: 2,
          exit_meaning: "validation or usage",
          generated_at: "2030-11-24T00:00:00Z",
          code: "invalid_args",
          message: "server rejected token input",
        }),
    });
    const rejectedRes = await runTokenCli(
      ["token", "issue", "ci-bot", "--format", "json"],
      queryRejectedMock,
      database,
    );
    expect(rejectedRes.exitCode).toBe(2);
    expect(JSON.parse(rejectedRes.text).message).toBe(
      "server rejected token input",
    );

    const expiredMock = makeMock({
      refuse: () =>
        new HttpRefusal(401, {
          _tag: "Unauthorized",
          exit_code: 3,
          exit_meaning: "not found or auth missing",
          message: "expired",
        }),
    });
    const expiredRes = await runTokenCli(
      ["token", "list", "--format", "json"],
      expiredMock,
      database,
    );
    expect(expiredRes.exitCode).toBe(3);
    expect(JSON.parse(expiredRes.text).code).toBe("auth_required");

    expect(ownerOnlyMock.signOuts).toBe(1);
    expect(invalidIssueMock.signOuts).toBe(2);
    expect(queryRejectedMock.signOuts).toBe(1);
    expect(expiredMock.signOuts).toBe(1);
  });
});
