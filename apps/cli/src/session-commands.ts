import { HttpRefusal } from "@todo/client-core";
import { Passphrase, TooManySignIns, Unauthorized } from "@todo/contract";
import { Effect, Option, Redacted, Schema } from "effect";
import { Command, Flag, Prompt } from "effect/cli";
import { booleanFlag } from "./argv.ts";
import {
  type CommandHost,
  cliRoot,
  selectedSession,
} from "./command-context.ts";
import {
  asCliFailure,
  CliFailure,
  generatedAt,
  invalidArgs,
  iso,
  printJson,
} from "./output.ts";
import { readPassphrase } from "./passphrase.ts";
import { LoginResponse, StatusResponse, withGuide } from "./reference.ts";

function signInFailure(error: unknown) {
  if (error instanceof HttpRefusal) {
    const limit = Schema.decodeUnknownOption(TooManySignIns)(error.body);
    if (Option.isSome(limit)) {
      const until = limit.value.locked_until;
      return until
        ? new CliFailure(
            3,
            "sign_in_locked",
            `sign-in is locked after 10 wrong passphrases until ${iso(until)}; wait, or run todo reset-passphrase`,
          )
        : new CliFailure(
            3,
            "sign_in_busy",
            "too many sign-in attempts are in progress; retry in a moment",
          );
    }
    const auth = Schema.decodeUnknownOption(Unauthorized)(error.body);
    if (Option.isSome(auth) && auth.value.message === "invalid_passphrase")
      return new CliFailure(3, "auth_required", "incorrect owner passphrase");
  }
  return asCliFailure(error);
}

export function sessionCommands(host: CommandHost) {
  const login = Command.make(
    "login",
    {
      username: Flag.String("username").pipe(Flag.optional),
      passwordStdin: booleanFlag("password-stdin"),
    },
    ({ passwordStdin }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const passphrase =
          process.stdin.isTTY && !passwordStdin && cfg.format !== "json"
            ? Redacted.value(
                yield* Prompt.Password({ message: "Owner passphrase" }),
              )
            : yield* Effect.try({ try: readPassphrase, catch: asCliFailure });
        if (!passphrase)
          return yield* Effect.fail(
            invalidArgs("no password provided on stdin"),
          );
        if (!Schema.is(Passphrase)({ passphrase }))
          return yield* Effect.fail(
            new CliFailure(3, "auth_required", "invalid or expired session"),
          );
        const expires_at = yield* Effect.tryPromise({
          try: async () => {
            const local = host.local(cfg);
            const { client } = await local.connect();
            const scope = client.setScope({ credential: null, profile: null });
            const issued = await scope.request(
              (api) => api.signIn.signIn({ payload: { passphrase } }),
              host.trace.request(),
            );
            await local.initialize(
              { profile: cfg.profile },
              host.trace.request(),
            );
            selectedSession(local.database, cfg).save(issued.credential);
            return iso(issued.expires_at);
          },
          catch: signInFailure,
        });
        yield* host.write(
          cfg.format === "json"
            ? printJson(LoginResponse, {
                generated_at: generatedAt(),
                owner: "owner",
                profile: cfg.profile,
                expires_at,
              })
            : `logged in as owner (expires ${expires_at})\n`,
        );
      }),
  ).pipe(withGuide("login"));

  const logout = Command.make("logout", {}, () =>
    Effect.gen(function* () {
      const cfg = yield* cliRoot;
      yield* Effect.tryPromise({
        try: async () => {
          const local = host.local(cfg);
          const file = selectedSession(local.database, cfg);
          if (Option.isNone(cfg.credentialProfile) && !file.exists()) return;
          const credential = file.read();
          const { client } = await local.connect();
          const scope = client.setScope({ credential, profile: null });
          await scope.request(
            (api) => api.credentials.signOut(),
            host.trace.request(),
          );
          file.remove(credential);
        },
        catch: asCliFailure,
      });
      yield* host.write(
        cfg.format === "json"
          ? printJson(StatusResponse, {
              generated_at: generatedAt(),
              status: "logged_out",
            })
          : "logged out\n",
      );
    }),
  ).pipe(withGuide("logout"));
  return [login, logout] as const;
}
