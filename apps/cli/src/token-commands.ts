import { HttpRefusal } from "@todo/client-core";
import { Forbidden, QueryRejected, Unauthorized } from "@todo/contract";
import { Effect, Option, Schema } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import {
  type AuthSelection,
  ownerLogin,
  selectionFromConfig,
} from "./auth-recovery.ts";
import {
  type CommandHost,
  cliRoot,
  selectedSession,
} from "./command-context.ts";
import { asCliFailure, CliFailure, invalidArgs } from "./output.ts";
import { withGuide } from "./reference.ts";
import {
  parseTokenIssueInput,
  parseTokenName,
  renderTokenIssue,
  renderTokenList,
  renderTokenRevoke,
} from "./token-shape.ts";

type TokenOp = "issue" | "list" | "revoke";

function tokenFailure(
  error: unknown,
  operation: TokenOp,
  selection?: AuthSelection,
) {
  if (error instanceof HttpRefusal) {
    if (error.status === 400) {
      const rejected = Schema.decodeUnknownOption(QueryRejected)(error.body);
      if (Option.isSome(rejected)) return invalidArgs(rejected.value.message);
    }
    if (error.status === 401) {
      const auth = Schema.decodeUnknownOption(Unauthorized)(error.body);
      if (Option.isSome(auth) && auth.value.message === "invalid_request") {
        if (operation === "revoke")
          return new CliFailure(
            3,
            "not_found",
            "Access Token not found; run todo token list",
          );
        if (operation === "issue")
          return invalidArgs(
            "Token request was refused: name may already exist, Profile may not exist, or expiry may be in the past.",
          );
      }
    }
    if (error.status === 403) {
      const forbidden = Schema.decodeUnknownOption(Forbidden)(error.body);
      if (
        Option.isSome(forbidden) &&
        forbidden.value.message === "owner_required"
      )
        return new CliFailure(
          3,
          "forbidden",
          `Owner Session required to manage Access Tokens; sign in with ${ownerLogin(selection)}`,
        );
    }
    if (error.status === 404 && operation === "revoke")
      return new CliFailure(
        3,
        "not_found",
        "Access Token not found; run todo token list",
      );
  }
  return asCliFailure(error, selection);
}

type OwnerSettings = Parameters<CommandHost["local"]>[0] &
  Parameters<typeof selectedSession>[1];

async function scopedOwner<A>(
  host: CommandHost,
  cfg: OwnerSettings,
  operation: TokenOp,
  run: (
    scope: ReturnType<
      Awaited<
        ReturnType<ReturnType<CommandHost["local"]>["connect"]>
      >["client"]["setScope"]
    >,
  ) => Promise<A>,
) {
  const local = host.local(cfg);
  const credential = selectedSession(local.database, cfg).read();
  const { client } = await local.connect();
  const scope = client.setScope({ credential, profile: null });
  try {
    return await run(scope);
  } catch (error) {
    throw tokenFailure(error, operation, {
      ...selectionFromConfig(cfg),
      ownerOnly: true,
    });
  } finally {
    client.signOut();
  }
}

/** `todo token issue|list|revoke`: Owner-only Access Token management commands. */
export function tokenCommand(host: CommandHost) {
  const issue = Command.make(
    "issue",
    {
      name: Argument.String("name"),
      scope: Flag.String("scope").pipe(Flag.withDefault("read-only")),
      targetProfile: Flag.String("target-profile").pipe(Flag.optional),
      expiresAt: Flag.String("expires-at").pipe(Flag.optional),
    },
    (input) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const payload = yield* Effect.try({
          try: () => parseTokenIssueInput(input),
          catch: asCliFailure,
        });
        const issued = yield* Effect.tryPromise({
          try: () =>
            scopedOwner(host, cfg, "issue", (scope) =>
              scope.request(
                (api) => api.credentials.issueToken({ payload }),
                host.trace.request(),
              ),
            ),
          catch: asCliFailure,
        });
        yield* host.write(renderTokenIssue(issued, cfg.format));
      }),
  ).pipe(withGuide("token issue"));

  const list = Command.make("list", {}, () =>
    Effect.gen(function* () {
      const cfg = yield* cliRoot;
      const tokens = yield* Effect.tryPromise({
        try: () =>
          scopedOwner(host, cfg, "list", (scope) =>
            scope.request(
              (api) => api.credentials.listTokens(),
              host.trace.request(),
            ),
          ),
        catch: asCliFailure,
      });
      yield* host.write(renderTokenList(tokens, cfg.format));
    }),
  ).pipe(withGuide("token list"));

  const revoke = Command.make(
    "revoke",
    { name: Argument.String("name") },
    ({ name }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const tokenName = yield* Effect.try({
          try: () => parseTokenName(name),
          catch: asCliFailure,
        });
        yield* Effect.tryPromise({
          try: () =>
            scopedOwner(host, cfg, "revoke", (scope) =>
              scope.request(
                (api) =>
                  api.credentials.revokeToken({ params: { name: tokenName } }),
                host.trace.request(),
              ),
            ),
          catch: asCliFailure,
        });
        yield* host.write(renderTokenRevoke(tokenName, cfg.format));
      }),
  ).pipe(withGuide("token revoke"));

  return Command.make("token").pipe(
    Command.withSubcommands([issue, list, revoke]),
    withGuide("token"),
  );
}
