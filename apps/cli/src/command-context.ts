import { homedir } from "node:os";
import {
  type createClient,
  createManagedServer,
  type ManagedServer,
  serverDestination,
} from "@todo/client-core";
import type { Effect } from "effect";
import { Option } from "effect";
import { Command } from "effect/cli";
import { sharedFlags } from "./argv.ts";
import { readConfig } from "./config.ts";
import { nodeManagedServerPorts } from "./managed-server-ports.ts";
import {
  type CliFailure,
  type Format,
  invalidArgs,
  withHost,
} from "./output.ts";
import { withGuide } from "./reference.ts";
import { remoteServer } from "./remote-server.ts";
import {
  localServer,
  resolveDatabase,
  resolveSiblingServer,
} from "./server-host.ts";
import { remoteSessionFile, sessionFile } from "./session-files.ts";
import type { cliTrace } from "./trace.ts";

export const cliRoot = Command.make("todo").pipe(
  withGuide("todo"),
  Command.withSharedFlags(sharedFlags),
);

export type CliWriter = (
  text: string,
  stream?: NodeJS.WriteStream,
  final?: boolean,
) => Effect.Effect<void, CliFailure>;

export type ManagedServerTarget = {
  readonly home: string;
  readonly copyFolder: string;
  readonly server: ManagedServer;
};

/** The remote host a command names, or undefined for the server on this computer. */
export function remoteName(cfg: {
  readonly remote?: Option.Option<string> | undefined;
}) {
  const name = cfg.remote && Option.getOrUndefined(cfg.remote);
  return name === undefined || name.toLowerCase() === "local"
    ? undefined
    : name;
}

export type ServerTarget = {
  readonly db: Option.Option<string>;
  readonly remote?: Option.Option<string> | undefined;
};

/** The server a command talks to: the one on this computer, or a remote host over its routes. */
export type CliServer = Pick<
  ReturnType<typeof localServer>,
  "database" | "initialize" | "resetPassphrase"
> & {
  /** The stored name of the remote host. */
  readonly remote?: string;
  /** Stores a credential for the remote host, unless its name stands for another one by now. */
  saveCredential?(save: () => void): void;
  connect(): Promise<
    Pick<
      Awaited<ReturnType<ReturnType<typeof localServer>["connect"]>>,
      "client" | "health"
    >
  >;
};

export type CommandHost = {
  readonly directory?: string;
  readonly trace: ReturnType<typeof cliTrace>;
  readonly write: CliWriter;
  readonly graphMermaid: boolean;
  readonly now?: () => number;
  local(cfg: ServerTarget): CliServer;
  readonly connectServer?: (baseUrl: string) => ReturnType<typeof createClient>;
  readonly managedServer?: (label?: string) => ManagedServerTarget;
  /** The remote host that this command changed something on. */
  readonly savedOn?: () => string | undefined;
  /** Ends what a command left open, such as a request that nobody waits for any more. */
  readonly close?: () => Promise<void>;
};

export function createManagedServerTarget(
  home: string,
  label?: string,
  execPath: string = process.execPath,
): ManagedServerTarget {
  return {
    home,
    copyFolder: serverDestination(home).directory,
    server: createManagedServer(
      nodeManagedServerPorts({
        home,
        bundled: resolveSiblingServer(execPath),
        environment: process.env,
      }),
      label === undefined ? {} : { label },
    ),
  };
}

export function commandHost(
  directory: string,
  trace: ReturnType<typeof cliTrace>,
  write: CliWriter,
  graphMermaid = false,
  options: {
    readonly home?: string;
    readonly format?: Format;
    readonly managedServer?: (label?: string) => ManagedServerTarget;
  } = {},
): CommandHost {
  const hostHome = options.home ?? homedir();
  const remotes: Array<ReturnType<typeof remoteServer>> = [];
  const savedOn = () => remotes.find((server) => server.saved())?.remote;
  return {
    directory,
    trace,
    write(text, stream, final) {
      const saved =
        options.format === "json" && stream !== process.stderr
          ? savedOn()
          : undefined;
      return write(
        saved === undefined ? text : withHost(text, saved),
        stream,
        final,
      );
    },
    savedOn,
    graphMermaid,
    local(cfg: ServerTarget) {
      const remote = remoteName(cfg);
      if (remote !== undefined) {
        if (Option.isSome(cfg.db))
          throw invalidArgs(
            "--db names a database on this computer; it cannot be combined with --remote.",
          );
        const server = remoteServer({
          directory,
          name: remote,
          options: trace.request(),
          observe: trace.observe,
        });
        remotes.push(server);
        return server;
      }
      const database = resolveDatabase(
        Option.getOrUndefined(cfg.db),
        readConfig(directory).db_path ?? undefined,
        process.env,
        hostHome,
      );
      return localServer({
        database,
        home: hostHome,
        options: trace.request(),
        observe: trace.observe,
        startSpan: () => trace.start("server_start"),
      });
    },
    async close() {
      await Promise.all(remotes.splice(0).map((server) => server.close()));
    },
    managedServer(label?: string): ManagedServerTarget {
      if (options.managedServer) return options.managedServer(label);
      return createManagedServerTarget(hostHome, label);
    },
  };
}

export function selectedSession(
  database: string,
  cfg: {
    readonly profile: string;
    readonly credentialProfile: Option.Option<string>;
    readonly remote?: Option.Option<string> | undefined;
  },
) {
  const credentialProfile = Option.getOrUndefined(cfg.credentialProfile);
  const remote = remoteName(cfg);
  const selection = {
    profile: cfg.profile,
    ...(credentialProfile === undefined ? {} : { credentialProfile }),
    ...(remote === undefined ? {} : { remote }),
  };
  return remote === undefined
    ? sessionFile(database, selection)
    : remoteSessionFile(database, selection);
}
