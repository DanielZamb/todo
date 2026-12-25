import { userInfo } from "node:os";
import {
  findRemoteHost,
  HttpRefusal,
  parseRemoteRoute,
  routeProvesHost,
} from "@todo/client-core";
import { Passphrase, TooManySignIns, Unauthorized } from "@todo/contract";
import { Effect, Option, Redacted, Schema } from "effect";
import { Command, Flag, Prompt } from "effect/cli";
import { booleanFlag } from "./argv.ts";
import { formatWhoamiLine, selectionFromConfig } from "./auth-recovery.ts";
import {
  type CommandHost,
  cliRoot,
  remoteName,
  selectedSession,
} from "./command-context.ts";
import { isRejected, withWorkingCredential } from "./credential-use.ts";
import { verifyMacPassword } from "./macos-password.ts";
import {
  asCliFailure,
  CliFailure,
  generatedAt,
  invalidArgs,
  iso,
  printJson,
  profileNotFound,
} from "./output.ts";
import { readPassphrase } from "./passphrase.ts";
import { shellQuote } from "./profile-shape.ts";
import {
  LoginResponse,
  ResetPassphraseResponse,
  StatusResponse,
  WhoamiResponse,
  withGuide,
} from "./reference.ts";
import { refuseRemote } from "./remote-server.ts";
import { readRemotes } from "./remote-store.ts";
import {
  type ResetSecrets,
  readResetInput,
  resetIsInteractive,
  resetNeedsMacos,
  resetNeedsStdin,
  resetPassphraseFlow,
  resetPassphrasesDiffer,
  resetSucceeded,
} from "./reset-passphrase.ts";
import { type DiscoveryScope, resolveVisibleProfile } from "./task-scope.ts";

const defaultPromptPassword = (message: string) =>
  Prompt.Password({ message }).pipe(Effect.map(Redacted.value));

export type ResetPassphraseRuntime = {
  readonly supported?: () => boolean;
  readonly isTTY: () => boolean;
  readonly username: () => string;
  readonly readStdin: () => ResetSecrets;
  readonly verify: (password: string) => Promise<boolean>;
  readonly promptPassword: typeof defaultPromptPassword;
};

const defaultResetRuntime: ResetPassphraseRuntime = {
  supported: () => process.platform === "darwin",
  isTTY: () => Boolean(process.stdin.isTTY),
  username: () => userInfo().username,
  readStdin: readResetInput,
  verify: verifyMacPassword,
  promptPassword: defaultPromptPassword,
};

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

/** The passphrase needs a route that proves its host. Without one it still goes out, after this warning. */
function warnPlainRoutes(host: CommandHost, remote: string | undefined) {
  if (remote === undefined || host.directory === undefined) return;
  const { name, routes } = findRemoteHost(readRemotes(host.directory), remote);
  if (!routes.some((route) => routeProvesHost(parseRemoteRoute(route))))
    process.stderr.write(
      `warning: ${name} has only plain HTTP routes, so the passphrase crosses the network unencrypted; prefer an https:// route or an Access Token\n`,
    );
}

/** A Profile is created on the host itself, so a remote sign-in names one that is there. */
async function requireRemoteProfile(
  scope: DiscoveryScope,
  profile: string,
  remote: string,
  host: CommandHost,
) {
  const profiles = await scope.request(
    (api) => api.reads.profiles({ query: {} }),
    host.trace.request(),
  );
  if (profiles.some(({ id, name }) => id === profile || name === profile))
    return;
  throw new CliFailure(
    3,
    "not_found",
    `${remote} has no Profile named ${JSON.stringify(profile)}, and it is created only on the host itself. Pass one of these with --profile: ${profiles.map(({ name }) => shellQuote(name)).join(", ") || "none yet"}.`,
  );
}

export function sessionCommands(
  host: CommandHost,
  resetRuntime: ResetPassphraseRuntime = defaultResetRuntime,
) {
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
            warnPlainRoutes(host, remoteName(cfg));
            const { client } = await local.connect();
            const scope = client.setScope({ credential: null, profile: null });
            const issued = await scope.request(
              (api) => api.signIn.signIn({ payload: { passphrase } }),
              host.trace.request(),
            );
            const save = () =>
              selectedSession(local.database, cfg).save(issued.credential);
            if (local.remote === undefined) {
              await local.initialize(
                { profile: cfg.profile },
                host.trace.request(),
              );
              save();
            } else {
              const signedIn = client.setScope({
                credential: issued.credential,
                profile: null,
              });
              try {
                await requireRemoteProfile(
                  signedIn,
                  cfg.profile,
                  local.remote,
                  host,
                );
                if (local.saveCredential) local.saveCredential(save);
                else save();
              } catch (error) {
                // Nothing keeps this Session, so the host should not either.
                await signedIn
                  .request(
                    (api) => api.credentials.signOut(),
                    host.trace.request(),
                  )
                  .catch(() => {});
                throw error;
              }
            }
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
          // A token is the host's to revoke, with todo token revoke. Signing out only forgets it here.
          if (local.remote !== undefined && !credential.startsWith("ses_")) {
            file.remove(credential);
            return;
          }
          const { client } = await local.connect();
          const scope = client.setScope({ credential, profile: null });
          await scope
            .request((api) => api.credentials.signOut(), host.trace.request())
            .catch((error: unknown) => {
              // The host ended this Session already, and all that is left of it is the file here.
              if (local.remote === undefined || !isRejected(error)) throw error;
            });
          file.remove(credential);
        },
        catch: (error) => asCliFailure(error, selectionFromConfig(cfg)),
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

  const whoami = Command.make("whoami", {}, () =>
    Effect.gen(function* () {
      const cfg = yield* cliRoot;
      const selection = selectionFromConfig(cfg);
      const identity = yield* Effect.tryPromise({
        try: async () => {
          const local = host.local(cfg);
          const session = selectedSession(local.database, cfg);
          const stored = session.read();
          const { client } = await local.connect();
          try {
            const {
              value: { scope, info },
            } = await withWorkingCredential(
              session,
              stored,
              selection,
              async (credential) => {
                const scope = client.setScope({ credential, profile: null });
                const { body } = await scope.request(
                  (api) => api.credentials.whoami(),
                  host.trace.request(),
                );
                return { scope, info: body };
              },
            );
            const { found } = await resolveVisibleProfile(
              scope,
              cfg.profile,
              host.trace.request(),
            );
            if (!found || (info.profile !== null && found.id !== info.profile))
              throw profileNotFound(remoteName(cfg));
            return { profile: found.id, expires_at: iso(info.expires_at) };
          } finally {
            client.signOut();
          }
        },
        catch: (error) => asCliFailure(error, selection),
      });
      yield* host.write(
        cfg.format === "json"
          ? printJson(WhoamiResponse, {
              generated_at: generatedAt(),
              owner: "owner",
              profile: identity.profile,
              expires_at: identity.expires_at,
            })
          : formatWhoamiLine({
              profileId: identity.profile,
              expiresAt: identity.expires_at,
              nowMs: host.now?.() ?? Date.now(),
              selection,
            }),
      );
    }),
  ).pipe(withGuide("whoami"));

  const resetPassphrase = Command.make(
    "reset-passphrase",
    { passwordStdin: booleanFlag("password-stdin") },
    ({ passwordStdin }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        yield* Effect.try({
          try: () => refuseRemote("todo reset-passphrase", remoteName(cfg)),
          catch: asCliFailure,
        });
        if (resetRuntime.supported?.() === false)
          return yield* Effect.fail(resetNeedsMacos());
        let secrets: ResetSecrets;
        if (
          resetIsInteractive({
            isTTY: resetRuntime.isTTY(),
            passwordStdin,
            format: cfg.format,
          })
        ) {
          const account = yield* resetRuntime.promptPassword(
            `macOS login password for ${resetRuntime.username()}`,
          );
          const next = yield* resetRuntime.promptPassword(
            "New owner passphrase",
          );
          const repeated = yield* resetRuntime.promptPassword(
            "Repeat the new passphrase",
          );
          if (next !== repeated)
            return yield* Effect.fail(resetPassphrasesDiffer());
          secrets = { account, next };
        } else if (passwordStdin) {
          secrets = yield* Effect.try({
            try: resetRuntime.readStdin,
            catch: asCliFailure,
          });
        } else {
          return yield* Effect.fail(resetNeedsStdin());
        }
        const reset = yield* Effect.tryPromise({
          try: () =>
            resetPassphraseFlow({
              secrets,
              verify: resetRuntime.verify,
              send: async (passphrase) => {
                const local = host.local(cfg);
                await local.connect();
                return local.resetPassphrase(
                  { passphrase },
                  host.trace.request(),
                );
              },
            }),
          catch: asCliFailure,
        });
        yield* host.write(
          cfg.format === "json"
            ? printJson(ResetPassphraseResponse, {
                generated_at: generatedAt(),
                status: "passphrase_reset",
                sessions_revoked: reset.sessions_revoked,
              })
            : resetSucceeded(reset.sessions_revoked),
        );
      }),
  ).pipe(withGuide("reset-passphrase"));
  return [login, logout, whoami, resetPassphrase] as const;
}
