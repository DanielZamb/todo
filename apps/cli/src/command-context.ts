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
import type { CliFailure } from "./output.ts";
import { withGuide } from "./reference.ts";
import {
  localServer,
  resolveDatabase,
  resolveSiblingServer,
} from "./server-host.ts";
import { sessionFile } from "./session-files.ts";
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

export type CommandHost = {
  readonly directory?: string;
  readonly trace: ReturnType<typeof cliTrace>;
  readonly write: CliWriter;
  readonly graphMermaid: boolean;
  readonly now?: () => number;
  local(cfg: {
    readonly db: Option.Option<string>;
  }): ReturnType<typeof localServer>;
  readonly connectServer?: (baseUrl: string) => ReturnType<typeof createClient>;
  readonly managedServer?: (label?: string) => ManagedServerTarget;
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
    readonly managedServer?: (label?: string) => ManagedServerTarget;
  } = {},
): CommandHost {
  const hostHome = options.home ?? homedir();
  return {
    directory,
    trace,
    write,
    graphMermaid,
    local(cfg: { readonly db: Option.Option<string> }) {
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
  },
) {
  const credentialProfile = Option.getOrUndefined(cfg.credentialProfile);
  return sessionFile(database, {
    profile: cfg.profile,
    ...(credentialProfile === undefined ? {} : { credentialProfile }),
  });
}
