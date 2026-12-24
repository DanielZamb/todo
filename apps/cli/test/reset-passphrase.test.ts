import { BunServices } from "@effect/platform-bun";
import { expect, it } from "@effect/vitest";
import { ClientFailure } from "@todo/client-core";
import { Effect } from "effect";
import { Command } from "effect/cli";
import { prepareArgv } from "../src/argv.ts";
import { cliRoot } from "../src/command-context.ts";
import { asCliFailure, CliFailure } from "../src/output.ts";
import {
  macPasswordRefused,
  parseResetInput,
  resetIsInteractive,
  resetNeedsBoth,
  resetNeedsStdin,
  resetPassphraseFlow,
  resetPassphrasesDiffer,
  resetSucceeded,
} from "../src/reset-passphrase.ts";
import {
  type ResetPassphraseRuntime,
  sessionCommands,
} from "../src/session-commands.ts";
import { cliTrace } from "../src/trace.ts";

it("reads the macOS password from the first line and the new passphrase from the second, dropping only a trailing carriage return", () => {
  expect(parseResetInput("mac pw\nnew passphrase 123\n")).toEqual({
    account: "mac pw",
    next: "new passphrase 123",
  });
  expect(parseResetInput("mac pw\r\nnew passphrase 123\r\n")).toEqual({
    account: "mac pw",
    next: "new passphrase 123",
  });
  // Nothing is trimmed, a third line is ignored, and a missing line is empty.
  expect(parseResetInput("  mac pw \n new passphrase \nignored\n")).toEqual({
    account: "  mac pw ",
    next: " new passphrase ",
  });
  expect(parseResetInput("only one line\n")).toEqual({
    account: "only one line",
    next: "",
  });
  expect(parseResetInput("")).toEqual({ account: "", next: "" });
  expect(parseResetInput("a\r\r\nb\r")).toEqual({ account: "a\r", next: "b" });
});

it("prompts only on a terminal, without --password-stdin, and never for JSON", () => {
  const input = { isTTY: true, passwordStdin: false, format: "md" };
  expect(resetIsInteractive(input)).toBe(true);
  expect(resetIsInteractive({ ...input, isTTY: false })).toBe(false);
  expect(resetIsInteractive({ ...input, passwordStdin: true })).toBe(false);
  expect(resetIsInteractive({ ...input, format: "json" })).toBe(false);
  expect(resetIsInteractive({ ...input, format: "table" })).toBe(true);
});

const failure = (error: CliFailure) => ({
  exitCode: error.exitCode,
  code: error.code,
  message: error.message,
});

it("says each refusal in candidate 15's words and exit code", () => {
  expect(failure(resetNeedsStdin())).toEqual({
    exitCode: 2,
    code: "invalid_args",
    message:
      "pass --password-stdin with the macOS account password on the first line and the new owner passphrase on the second",
  });
  expect(failure(resetPassphrasesDiffer())).toEqual({
    exitCode: 2,
    code: "invalid_args",
    message: "the two new passphrases differ",
  });
  expect(failure(resetNeedsBoth())).toEqual({
    exitCode: 2,
    code: "invalid_args",
    message:
      "both the macOS account password and the new owner passphrase are required",
  });
  expect(failure(macPasswordRefused())).toEqual({
    exitCode: 3,
    code: "auth_required",
    message: "macOS did not accept that login password for this account",
  });
});

it("says how many Sessions were revoked, in the singular for one", () => {
  expect(resetSucceeded(0)).toBe(
    "owner passphrase reset; 0 Sessions revoked. Run todo login.\n",
  );
  expect(resetSucceeded(1)).toBe(
    "owner passphrase reset; 1 Session revoked. Run todo login.\n",
  );
  expect(resetSucceeded(2)).toBe(
    "owner passphrase reset; 2 Sessions revoked. Run todo login.\n",
  );
});

function flow(
  secrets: { account: string; next: string },
  verdict: boolean,
  revoked = 3,
) {
  const calls: string[] = [];
  const result = resetPassphraseFlow({
    secrets,
    verify: async (password) => {
      calls.push(`verify ${password}`);
      return verdict;
    },
    send: async (passphrase) => {
      calls.push(`send ${passphrase}`);
      return { sessions_revoked: revoked };
    },
  });
  return { calls, result };
}

it("proves the macOS password first and sends the new passphrase only after it", async () => {
  const ok = flow({ account: "mac pw", next: "new passphrase 123" }, true);
  expect(await ok.result).toEqual({ sessions_revoked: 3 });
  expect(ok.calls).toEqual(["verify mac pw", "send new passphrase 123"]);
});

it("sends nothing when macOS does not accept the password", async () => {
  const refused = flow({ account: "wrong", next: "new passphrase 123" }, false);
  await expect(refused.result).rejects.toMatchObject({
    exitCode: 3,
    code: "auth_required",
    message: "macOS did not accept that login password for this account",
  });
  expect(refused.calls).toEqual(["verify wrong"]);
});

it("asks for both secrets before it asks macOS anything", async () => {
  for (const secrets of [
    { account: "", next: "new passphrase 123" },
    { account: "mac pw", next: "" },
    { account: "", next: "" },
  ]) {
    const missing = flow(secrets, true);
    await expect(missing.result).rejects.toMatchObject({
      exitCode: 2,
      code: "invalid_args",
      message:
        "both the macOS account password and the new owner passphrase are required",
    });
    expect(missing.calls).toEqual([]);
  }
});

it("passes the server's refusal through untouched", async () => {
  const send = async () => {
    throw new CliFailure(3, "auth_required", "invalid or expired session");
  };
  await expect(
    resetPassphraseFlow({
      secrets: { account: "mac pw", next: "short" },
      verify: async () => true,
      send,
    }),
  ).rejects.toMatchObject({
    exitCode: 3,
    message: "invalid or expired session",
  });
});

async function runResetCommand(
  argv: readonly string[],
  options: {
    readonly supported?: boolean;
    readonly isTTY?: boolean;
    readonly username?: string;
    readonly secrets?: { readonly account: string; readonly next: string };
    readonly prompts?: readonly string[];
    readonly verifyResult?: boolean;
    readonly reply?:
      | {
          readonly kind: "passphrase_reset";
          readonly sessions_revoked: number;
          readonly operation_position?: {
            readonly generation: string;
            readonly seq: number;
          };
        }
      | Error;
  } = {},
) {
  const events: string[] = [];
  const promptMessages: string[] = [];
  const written: string[] = [];
  const replies = [...(options.prompts ?? [])];
  const { args, validate } = prepareArgv(argv);
  validate();
  const host = {
    trace: cliTrace("reset-passphrase", "test"),
    write: (text: string) =>
      Effect.sync(() => {
        written.push(text);
      }),
    local: () => ({
      database: "/fixture/private/todo.db",
      connect: async () => {
        events.push("connect");
        return { client: {} };
      },
      resetPassphrase: async ({
        passphrase,
      }: {
        readonly passphrase: string;
      }) => {
        events.push(`reset:${passphrase}`);
        if (options.reply instanceof Error) throw options.reply;
        return (
          options.reply ?? {
            kind: "passphrase_reset" as const,
            sessions_revoked: 1,
          }
        );
      },
    }),
  } as never;
  const runtime: ResetPassphraseRuntime = {
    ...(options.supported !== undefined && {
      supported: () => options.supported === true,
    }),
    isTTY: () => options.isTTY ?? false,
    username: () => options.username ?? "alice",
    readStdin: () => {
      events.push("readStdin");
      return (
        options.secrets ?? { account: "mac pw", next: "new-passphrase-123" }
      );
    },
    verify: async (password) => {
      events.push(`verify:${password}`);
      return options.verifyResult ?? true;
    },
    promptPassword: (message) =>
      Effect.sync(() => {
        promptMessages.push(message);
        return replies.shift() ?? "";
      }),
  };
  const app = cliRoot.pipe(
    Command.withSubcommands(sessionCommands(host, runtime)),
  );
  try {
    await Effect.runPromise(
      Command.runWith(app, { version: "test", renderErrors: false })([
        ...args,
      ]).pipe(Effect.provide(BunServices.layer)),
    );
    return { exitCode: 0, stdout: written.join(""), events, promptMessages };
  } catch (error) {
    const cliError = asCliFailure(error);
    return {
      exitCode: cliError.exitCode,
      code: cliError.code,
      message: cliError.message,
      events,
      promptMessages,
    };
  }
}

it("wires --password-stdin to local.resetPassphrase after verify and omits operation_position from JSON stdout", async () => {
  const result = await runResetCommand(
    ["reset-passphrase", "--password-stdin", "--format", "json"],
    {
      secrets: { account: "mac-secret", next: "next-passphrase-123" },
      reply: {
        kind: "passphrase_reset",
        sessions_revoked: 2,
        operation_position: { generation: "initial", seq: 9 },
      },
    },
  );
  expect(result.exitCode).toBe(0);
  expect(result.events).toEqual([
    "readStdin",
    "verify:mac-secret",
    "connect",
    "reset:next-passphrase-123",
  ]);
  const body = JSON.parse(result.stdout ?? "{}") as Record<string, unknown>;
  expect(Object.keys(body)).toEqual([
    "generated_at",
    "status",
    "sessions_revoked",
  ]);
  expect(body).toMatchObject({
    status: "passphrase_reset",
    sessions_revoked: 2,
  });
  expect("operation_position" in body).toBe(false);
});

it("says it needs macOS where there is no macOS password to check, and reads no secret", async () => {
  for (const format of ["json", "md"])
    expect(
      await runResetCommand(
        ["reset-passphrase", "--password-stdin", "--format", format],
        { supported: false, isTTY: true },
      ),
    ).toEqual({
      exitCode: 1,
      code: "unsupported",
      message:
        "todo reset-passphrase checks the macOS login password, so it runs only on macOS",
      events: [],
      promptMessages: [],
    });
});

it.each([
  [0, "md", "owner passphrase reset; 0 Sessions revoked. Run todo login.\n"],
  [1, "md", "owner passphrase reset; 1 Session revoked. Run todo login.\n"],
  [3, "table", "owner passphrase reset; 3 Sessions revoked. Run todo login.\n"],
] as const)(
  "prints candidate 15 reset text for %d revoked sessions in %s",
  async (revoked, format, expectedText) => {
    const result = await runResetCommand(
      ["reset-passphrase", "--password-stdin", "--format", format],
      {
        reply: { kind: "passphrase_reset", sessions_revoked: revoked },
      },
    );
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe(expectedText);
  },
);

it("refuses reset-passphrase without --password-stdin when non-TTY or requesting JSON", async () => {
  for (const [argv, isTTY] of [
    [["reset-passphrase", "--format", "md"], false],
    [["reset-passphrase", "--format", "json"], true],
    [["reset-passphrase", "--format", "json"], false],
  ] as const) {
    const result = await runResetCommand(argv, { isTTY });
    expect(result).toMatchObject({
      exitCode: 2,
      code: "invalid_args",
      message:
        "pass --password-stdin with the macOS account password on the first line and the new owner passphrase on the second",
      events: [],
    });
  }
});

it("refuses missing lines, failed macOS verification, and server/transport failures in order", async () => {
  const missing = await runResetCommand(
    ["reset-passphrase", "--password-stdin", "--format", "json"],
    { secrets: { account: "mac-only", next: "" } },
  );
  expect(missing).toMatchObject({
    exitCode: 2,
    code: "invalid_args",
    message:
      "both the macOS account password and the new owner passphrase are required",
    events: ["readStdin"],
  });

  const denied = await runResetCommand(
    ["reset-passphrase", "--password-stdin", "--format", "json"],
    { verifyResult: false },
  );
  expect(denied).toMatchObject({
    exitCode: 3,
    code: "auth_required",
    message: "macOS did not accept that login password for this account",
    events: ["readStdin", "verify:mac pw"],
  });

  const refused = await runResetCommand(
    ["reset-passphrase", "--password-stdin", "--format", "json"],
    {
      reply: new ClientFailure(
        { code: "auth_required", exitCode: 3 },
        "invalid or expired session",
      ),
    },
  );
  expect(refused).toMatchObject({
    exitCode: 3,
    code: "auth_required",
    message: "invalid or expired session",
  });

  const uncertain = await runResetCommand(
    ["reset-passphrase", "--password-stdin", "--format", "json"],
    {
      reply: new ClientFailure(
        { code: "write_outcome_unknown", exitCode: 1 },
        "The server may have applied this command. Inspect History before retrying.",
      ),
    },
  );
  expect(uncertain).toMatchObject({
    exitCode: 1,
    code: "write_outcome_unknown",
    message:
      "The server may have applied this command. Inspect History before retrying.",
  });
});

it("prompts in candidate 15 order on interactive TTY and rejects differing new passphrases before verify or connect", async () => {
  for (const format of ["md", "table"] as const) {
    const ok = await runResetCommand(["reset-passphrase", "--format", format], {
      isTTY: true,
      username: "alice",
      prompts: ["mac-login-pw", "new-owner-passphrase", "new-owner-passphrase"],
      reply: { kind: "passphrase_reset", sessions_revoked: 1 },
    });
    expect(ok.exitCode).toBe(0);
    expect(ok.promptMessages).toEqual([
      "macOS login password for alice",
      "New owner passphrase",
      "Repeat the new passphrase",
    ]);
    expect(ok.events).toEqual([
      "verify:mac-login-pw",
      "connect",
      "reset:new-owner-passphrase",
    ]);
    expect(ok.stdout).toBe(
      "owner passphrase reset; 1 Session revoked. Run todo login.\n",
    );
  }

  const mismatch = await runResetCommand(
    ["reset-passphrase", "--format", "md"],
    {
      isTTY: true,
      username: "alice",
      prompts: ["mac-login-pw", "new-pass-one", "new-pass-two"],
    },
  );
  expect(mismatch).toMatchObject({
    exitCode: 2,
    code: "invalid_args",
    message: "the two new passphrases differ",
    events: [],
    promptMessages: [
      "macOS login password for alice",
      "New owner passphrase",
      "Repeat the new passphrase",
    ],
  });
});
