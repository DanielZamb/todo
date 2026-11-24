import { homedir } from "node:os";
import type { ManagedServer } from "@todo/client-core";
import { Effect, Option } from "effect";
import { Command, Flag } from "effect/cli";
import {
  type CommandHost,
  cliRoot,
  createManagedServerTarget,
} from "./command-context.ts";
import { readConfig } from "./config.ts";
import { asCliFailure, generatedAt, printJson } from "./output.ts";
import { withGuide } from "./reference.ts";
import { installRequest, type ServerAction } from "./server-input.ts";
import {
  ServerResponse,
  type ServerResult,
  serverResponse,
  serverText,
} from "./server-output.ts";

const optionalLabel = Flag.String("label").pipe(Flag.optional);
const optionalPort = Flag.String("port").pipe(Flag.optional);

function resolveTarget(host: CommandHost, label: Option.Option<string>) {
  const name = Option.getOrUndefined(label);
  return (
    host.managedServer?.(name) ?? createManagedServerTarget(homedir(), name)
  );
}

function respond(
  host: CommandHost,
  action: ServerAction,
  label: Option.Option<string>,
  run: (service: ManagedServer) => ReturnType<ManagedServer["status"]>,
) {
  return Effect.gen(function* () {
    const cfg = yield* cliRoot;
    const target = resolveTarget(host, label);
    const report = yield* Effect.tryPromise({
      try: () => run(target.server),
      catch: asCliFailure,
    });
    const result: ServerResult = {
      action,
      report,
      copyFolder: target.copyFolder,
    };
    if (cfg.format === "json") {
      yield* host.write(
        printJson(ServerResponse, serverResponse(result, generatedAt())),
      );
    } else {
      yield* host.write(serverText(result, cfg.format));
    }
  });
}

/** `todo server status|install|update|repair|restart|uninstall` subcommands. */
export function serverCommands(
  host: CommandHost,
  directory: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
) {
  const status = Command.make("status", { label: optionalLabel }, ({ label }) =>
    respond(host, "status", label, (server) => server.status()),
  ).pipe(withGuide("server status"));

  const install = Command.make(
    "install",
    { port: optionalPort, label: optionalLabel },
    ({ port, label }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const target = resolveTarget(host, label);
        const report = yield* Effect.tryPromise({
          try: async () => {
            const request = installRequest({
              database:
                Option.getOrUndefined(cfg.db) ??
                readConfig(directory).db_path ??
                undefined,
              port: Option.getOrUndefined(port),
              env,
              home: target.home,
            });
            return target.server.install(request);
          },
          catch: asCliFailure,
        });
        const result: ServerResult = {
          action: "install",
          report,
          copyFolder: target.copyFolder,
        };
        if (cfg.format === "json") {
          yield* host.write(
            printJson(ServerResponse, serverResponse(result, generatedAt())),
          );
        } else {
          yield* host.write(serverText(result, cfg.format));
        }
      }),
  ).pipe(withGuide("server install"));

  const update = Command.make("update", { label: optionalLabel }, ({ label }) =>
    respond(host, "update", label, (server) => server.update()),
  ).pipe(withGuide("server update"));

  const repair = Command.make("repair", { label: optionalLabel }, ({ label }) =>
    respond(host, "repair", label, (server) => server.repair()),
  ).pipe(withGuide("server repair"));

  const restart = Command.make(
    "restart",
    { label: optionalLabel },
    ({ label }) =>
      respond(host, "restart", label, (server) => server.restart()),
  ).pipe(withGuide("server restart"));

  const uninstall = Command.make(
    "uninstall",
    { label: optionalLabel },
    ({ label }) =>
      respond(host, "uninstall", label, (server) => server.uninstall()),
  ).pipe(withGuide("server uninstall"));

  return Command.make("server").pipe(
    withGuide("server"),
    Command.withSubcommands([
      status,
      install,
      update,
      repair,
      restart,
      uninstall,
    ]),
  );
}
