import { homedir } from "node:os";
import type { Effect } from "effect";
import { Option } from "effect";
import { Command } from "effect/cli";
import { sharedFlags } from "./argv.ts";
import { readConfig } from "./config.ts";
import type { CliFailure } from "./output.ts";
import { withGuide } from "./reference.ts";
import { localServer, resolveDatabase } from "./server-host.ts";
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

export function commandHost(
  directory: string,
  trace: ReturnType<typeof cliTrace>,
  write: CliWriter,
  graphMermaid = false,
) {
  return {
    trace,
    write,
    graphMermaid,
    local(cfg: { readonly db: Option.Option<string> }) {
      const database = resolveDatabase(
        Option.getOrUndefined(cfg.db),
        readConfig(directory).db_path ?? undefined,
        process.env,
        homedir(),
      );
      return localServer({
        database,
        options: trace.request(),
        observe: trace.observe,
        startSpan: () => trace.start("server_start"),
      });
    },
  };
}

export type CommandHost = ReturnType<typeof commandHost>;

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
