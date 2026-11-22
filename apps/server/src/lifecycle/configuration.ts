import { execFileSync } from "node:child_process";
import {
  ManagedServerConfiguration as Configuration,
  type ManagedServerConfiguration,
} from "@todo/contract/lifecycle";
import { Schema } from "effect";

const managedPlist = Schema.Struct({
  ProgramArguments: Schema.Array(Schema.String),
  EnvironmentVariables: Schema.Struct({
    TODO_DB: Schema.String,
    TODO_PORT: Schema.String,
  }),
});

/**
 * What an installed plist will run, read back from the file with the system's
 * plist tool (by its own absolute path, as candidate 15 did). The program is
 * the only argument, the database and the program are absolute, and the port is
 * decimal digits from 0 to 65535; anything else is not a configuration this
 * server wrote.
 */
export function readConfiguration(path: string): ManagedServerConfiguration {
  const plist = Schema.decodeUnknownSync(managedPlist)(
    JSON.parse(
      execFileSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", path], {
        encoding: "utf8",
      }),
    ),
  );
  const port = plist.EnvironmentVariables.TODO_PORT;
  if (plist.ProgramArguments.length !== 1 || !/^\d+$/u.test(port))
    throw new Error("Invalid managed LaunchAgent configuration");
  try {
    return Schema.decodeUnknownSync(Configuration)({
      executable: plist.ProgramArguments[0],
      database: plist.EnvironmentVariables.TODO_DB,
      port: Number(port),
    });
  } catch {
    throw new Error("Invalid managed LaunchAgent configuration");
  }
}
