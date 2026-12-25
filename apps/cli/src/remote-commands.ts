import { readdirSync } from "node:fs";
import {
  addRemoteHost,
  addRemoteRoute,
  findRemoteHost,
  parseRemoteRoute,
  type RemoteHosts,
  removeRemoteHost,
  removeRemoteRoute,
  reorderRemoteRoutes,
  routeLabel,
  routeProvesHost,
  selectRemoteHost,
} from "@todo/client-core";
import { Effect, Option, Redacted } from "effect";
import { Argument, Command, Flag, Prompt } from "effect/cli";
import { booleanFlag } from "./argv.ts";
import { selectionFromConfig } from "./auth-recovery.ts";
import {
  type CommandHost,
  cliRoot,
  remoteName,
  selectedSession,
} from "./command-context.ts";
import { withWorkingCredential } from "./credential-use.ts";
import {
  asCliFailure,
  type Format,
  generatedAt,
  invalidArgs,
  PrintedFailure,
  printJson,
} from "./output.ts";
import { readPassphrase } from "./passphrase.ts";
import { withGuide } from "./reference.ts";
import { remoteServer } from "./remote-server.ts";
import {
  RemoteListResponse,
  RemoteRemoveResponse,
  RemoteResponse,
  RemoteStatusResponse,
  RemoteUseResponse,
  remoteListOutput,
  remoteOutput,
  remoteStatus,
  remoteStatusOutput,
  remoteView,
} from "./remote-shape.ts";
import {
  changeRemotes,
  forgetRemoteCredentials,
  readRemotes,
  remoteDatabase,
  saveRemoteCredential,
} from "./remote-store.ts";
import { remoteToken } from "./session-files.ts";

const attempt = <A>(run: () => A) =>
  Effect.try({ try: run, catch: (error) => asCliFailure(error) });

function hasCredential(directory: string, name: string) {
  try {
    return readdirSync(`${remoteDatabase(directory, name)}.credentials`).some(
      (file) => file.startsWith("session-"),
    );
  } catch {
    return false;
  }
}

const view = (directory: string, hosts: RemoteHosts, name: string) => {
  const remote = findRemoteHost(hosts, name);
  return remoteView(hosts, remote, hasCredential(directory, remote.name));
};

/** An Access Token as a server issues it. What was given instead is never repeated. */
function parseToken(text: string) {
  const token = text.trim();
  if (!/^tok_[0-9a-f]{64}$/u.test(token))
    throw invalidArgs(
      "That is not an Access Token. Issue one on the host with todo token issue <name> --scope read-write, and pass it on the first line of stdin.",
    );
  return token;
}

function tokenFromInput() {
  let text: string;
  try {
    text = readPassphrase();
  } catch {
    throw invalidArgs("no Access Token provided on stdin");
  }
  return parseToken(text);
}

function warnPlain(addresses: readonly string[]) {
  for (const address of new Set(addresses)) {
    const route = parseRemoteRoute(address);
    if (!routeProvesHost(route) && route.kind === "lan")
      process.stderr.write(
        `warning: ${routeLabel(route)} ${route.url} is not encrypted, so others on that network can read the Tasks and the credential sent over it. Nothing on it stops somebody there who pretends to be the host either. Prefer an Access Token over todo login: it can do less, and todo token revoke ends it.\n`,
      );
  }
}

/** Every route gets the credential of the host, so an address of another computer would get it too. */
function warnAdded(name: string, address: string) {
  const route = parseRemoteRoute(address);
  process.stderr.write(
    `warning: the credential stored for ${name} is sent over this route too, so it must lead to the same Todo server as the others${routeProvesHost(route) ? ". Commands take the server that answers at this https:// address for the host" : ""}\n`,
  );
}

/** `todo remote`: named hosts, their routes and their credentials. None of it changes a server. */
export function remoteCommand(host: CommandHost, directory: string) {
  const print = (format: Format, name: string, hosts: RemoteHosts) => {
    const remote = view(directory, hosts, name);
    return host.write(
      format === "json"
        ? printJson(RemoteResponse, { generated_at: generatedAt(), remote })
        : remoteOutput(remote),
    );
  };

  const add = Command.make(
    "add",
    {
      name: Argument.String("name"),
      addresses: Argument.String("address").pipe(Argument.atLeast(1)),
      tokenStdin: booleanFlag("token-stdin"),
      use: booleanFlag("use"),
    },
    ({ name, addresses, tokenStdin, use }) =>
      Effect.gen(function* () {
        const { format } = yield* cliRoot;
        const hosts = yield* attempt(() => {
          const change = (stored: RemoteHosts) => {
            const added = addRemoteHost(stored, name, addresses);
            return use ? selectRemoteHost(added, name) : added;
          };
          change(readRemotes(directory));
          const token = tokenStdin ? tokenFromInput() : undefined;
          const changed = changeRemotes(directory, change, () => {
            // A folder left by an earlier host of this name must not reach the new one.
            forgetRemoteCredentials(directory, name);
            if (token !== undefined)
              remoteToken(remoteDatabase(directory, name)).save(token);
          });
          warnPlain(findRemoteHost(changed, name).routes);
          return changed;
        });
        yield* print(format, name, hosts);
      }),
  ).pipe(withGuide("remote add"), Command.withAlias("link"));

  const list = Command.make("list", {}, () =>
    Effect.gen(function* () {
      const { format } = yield* cliRoot;
      const hosts = yield* attempt(() => readRemotes(directory));
      const remotes = hosts.remotes.map(({ name }) =>
        view(directory, hosts, name),
      );
      warnPlain(hosts.remotes.flatMap(({ routes }) => routes));
      yield* host.write(
        format === "json"
          ? printJson(RemoteListResponse, {
              generated_at: generatedAt(),
              selected: hosts.selected,
              remotes,
            })
          : remoteListOutput(remotes),
      );
    }),
  ).pipe(withGuide("remote list"));

  const status = Command.make(
    "status",
    { name: Argument.String("name").pipe(Argument.optional) },
    ({ name }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const report = yield* Effect.tryPromise({
          try: () => checkRemote(cfg, Option.getOrUndefined(name)),
          catch: (error) => asCliFailure(error),
        });
        yield* host.write(
          cfg.format === "json"
            ? printJson(RemoteStatusResponse, report)
            : remoteStatusOutput(report, cfg.profile),
        );
        if (report.active === null)
          return yield* Effect.fail(
            new PrintedFailure(1, "server_required", "No route answers."),
          );
        if (report.auth === "rejected")
          return yield* Effect.fail(
            new PrintedFailure(
              3,
              "auth_required",
              "The credential is rejected.",
            ),
          );
        if (report.problem !== null)
          return yield* Effect.fail(
            new PrintedFailure(1, "runtime_error", report.problem),
          );
      }),
  ).pipe(withGuide("remote status"));

  async function checkRemote(
    cfg: Effect.Success<typeof cliRoot>,
    named: string | undefined,
  ) {
    const hosts = readRemotes(directory);
    const only =
      hosts.remotes.length === 1 ? hosts.remotes[0]?.name : undefined;
    const wanted = named ?? remoteName(cfg) ?? hosts.selected ?? only;
    if (wanted === undefined)
      throw invalidArgs(
        hosts.remotes.length === 0
          ? "No remote host is stored yet. Add one with todo remote add <name> <address>."
          : `Name the remote host. Stored: ${hosts.remotes.map(({ name }) => name).join(", ")}.`,
      );
    const server = remoteServer({
      directory,
      name: wanted,
      options: host.trace.request(),
      observe: host.trace.observe,
    });
    const { ladder, database, remote } = server;
    const target = { ...cfg, remote: Option.some(remote) };
    const session = selectedSession(database, target);
    let stored: string | null = null;
    let problem: string | null = null;
    let reached = false;
    try {
      // A credential that cannot be read must not hide what is known about the routes.
      try {
        stored = session.exists() ? session.read() : null;
      } catch (error) {
        problem = asCliFailure(error).message;
      }
      await server.check();
      reached = true;
      if (stored !== null)
        await withWorkingCredential(
          session,
          stored,
          selectionFromConfig(target),
          (credential) =>
            server.client
              .setScope({ credential, profile: null })
              .request((api) => api.credentials.whoami(), host.trace.request()),
        );
    } catch (error) {
      // Without a route the report says why, route by route.
      if (reached) problem = asCliFailure(error).message;
    }
    // Asked last, so that it names the route which that request used.
    const diagnostics = ladder.diagnostics();
    await server.close();
    return {
      ...remoteStatus(generatedAt(), remote, diagnostics),
      auth:
        diagnostics.auth === "none" && stored !== null
          ? ("unknown" as const)
          : diagnostics.auth,
      problem: diagnostics.auth === "rejected" ? null : problem,
    };
  }

  const use = Command.make(
    "use",
    {
      name: Argument.String("name").pipe(Argument.optional),
      clear: booleanFlag("clear"),
    },
    ({ name, clear }) =>
      Effect.gen(function* () {
        const { format } = yield* cliRoot;
        const target = Option.getOrUndefined(name);
        const { selected } = yield* attempt(() => {
          if ((target === undefined) === !clear)
            throw invalidArgs(
              "Pass either the name of a remote host or --clear.",
            );
          return changeRemotes(directory, (hosts) =>
            selectRemoteHost(
              hosts,
              target === undefined || target.toLowerCase() === "local"
                ? null
                : target,
            ),
          );
        });
        yield* host.write(
          format === "json"
            ? printJson(RemoteUseResponse, {
                generated_at: generatedAt(),
                selected,
              })
            : selected === null
              ? "Commands use the server on this computer\n"
              : `Commands use ${selected} unless they name another host\n`,
        );
      }),
  ).pipe(withGuide("remote use"));

  const token = Command.make(
    "token",
    { name: Argument.String("name") },
    ({ name }) =>
      Effect.gen(function* () {
        const { format } = yield* cliRoot;
        const hosts = yield* attempt(() => readRemotes(directory));
        const remote = yield* attempt(() => findRemoteHost(hosts, name));
        const value =
          process.stdin.isTTY && format !== "json"
            ? Redacted.value(
                yield* Prompt.Password({ message: "Access Token" }),
              )
            : undefined;
        yield* attempt(() => {
          const token =
            value === undefined ? tokenFromInput() : parseToken(value);
          saveRemoteCredential(directory, remote, () =>
            remoteToken(remoteDatabase(directory, remote.name)).save(token),
          );
        });
        yield* print(format, remote.name, hosts);
      }),
  ).pipe(withGuide("remote token"));

  const remove = Command.make(
    "remove",
    { name: Argument.String("name") },
    ({ name }) =>
      Effect.gen(function* () {
        const { format } = yield* cliRoot;
        const { stored, wasDefault } = yield* attempt(() => {
          let stored = name;
          let wasDefault = false;
          changeRemotes(
            directory,
            (hosts) => {
              stored = findRemoteHost(hosts, name).name;
              wasDefault = hosts.selected === stored;
              return removeRemoteHost(hosts, stored);
            },
            () => forgetRemoteCredentials(directory, stored),
          );
          return { stored, wasDefault };
        });
        const now = wasDefault
          ? "Commands that name no host use this computer now\n"
          : "";
        if (format === "json") process.stderr.write(now);
        yield* host.write(
          format === "json"
            ? printJson(RemoteRemoveResponse, {
                generated_at: generatedAt(),
                status: "removed",
                name: stored,
              })
            : `Removed remote host ${stored} and its stored credentials\n${now}`,
        );
      }),
  ).pipe(withGuide("remote remove"), Command.withAlias("unlink"));

  const changeRoutes = (
    name: string,
    change: (hosts: RemoteHosts) => RemoteHosts,
  ) =>
    Effect.gen(function* () {
      const { format } = yield* cliRoot;
      const hosts = yield* attempt(() => changeRemotes(directory, change));
      yield* print(format, name, hosts);
    });

  const routeAdd = Command.make(
    "add",
    {
      name: Argument.String("name"),
      address: Argument.String("address"),
      position: Flag.Int("position").pipe(Flag.optional),
    },
    ({ name, address, position }) =>
      changeRoutes(name, (hosts) =>
        addRemoteRoute(hosts, name, address, Option.getOrUndefined(position)),
      ).pipe(
        Effect.tap(() =>
          attempt(() => {
            warnPlain([address]);
            warnAdded(
              findRemoteHost(readRemotes(directory), name).name,
              address,
            );
          }),
        ),
      ),
  ).pipe(withGuide("remote route add"));

  const routeRemove = Command.make(
    "remove",
    { name: Argument.String("name"), route: Argument.String("route") },
    ({ name, route }) =>
      changeRoutes(name, (hosts) => removeRemoteRoute(hosts, name, route)),
  ).pipe(withGuide("remote route remove"));

  const routeReorder = Command.make(
    "reorder",
    {
      name: Argument.String("name"),
      routes: Argument.String("route").pipe(Argument.atLeast(1)),
    },
    ({ name, routes }) =>
      changeRoutes(name, (hosts) => reorderRemoteRoutes(hosts, name, routes)),
  ).pipe(withGuide("remote route reorder"));

  const route = Command.make("route").pipe(
    withGuide("remote route"),
    Command.withSubcommands([routeAdd, routeRemove, routeReorder]),
  );

  return Command.make("remote").pipe(
    withGuide("remote"),
    Command.withSubcommands([add, list, status, use, token, remove, route]),
  );
}
