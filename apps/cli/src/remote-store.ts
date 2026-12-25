import { randomUUID } from "node:crypto";
import {
  readFileSync,
  realpathSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  ClientFailure,
  emptyRemoteHosts,
  findRemoteHost,
  formatRemoteHosts,
  parseRemoteHosts,
  type RemoteHost,
  type RemoteHosts,
  type RouteMemory,
  type RouteRests,
  replaceRemoteHost,
} from "@todo/client-core";
import { makePrivateDirectory, replaceFile } from "@todo/private-files";
import { readFileIfPresent } from "@todo/private-files/read";
import { Schema } from "effect";
import { CliFailure } from "./output.ts";
import { withSessionFileLock } from "./session-file-lock.ts";

export const REMOTES_FILE = "remotes.json";

/**
 * A list that cannot be read stops the command. Without it, the host that commands use by default is unknown, and a new
 * Task would land on this computer.
 */
function unreadableList(path: string, error: unknown) {
  if (!(error instanceof Error)) return error;
  return new CliFailure(
    1,
    "runtime_error",
    `${error instanceof ClientFailure ? error.message : `The list of remote hosts cannot be read: ${error.message}`} The file is ${path}. If you cannot repair it, move it away and add each host again with todo remote add. Commands then use this computer until you choose the default again with todo remote use <name>. Meanwhile --remote local still works.`,
  );
}

/** Reads the stored remote hosts. It creates nothing. */
export function readRemotes(directory: string): RemoteHosts {
  const path = join(directory, REMOTES_FILE);
  try {
    const text = readFileIfPresent(path);
    return text === undefined ? emptyRemoteHosts : parseRemoteHosts(text);
  } catch (error) {
    throw unreadableList(path, error);
  }
}

/** Runs `use` while no other command changes the list. The folder may be a link, but a lock needs the folder itself. */
const withRemotesLock = <A>(directory: string, use: () => A) =>
  withSessionFileLock(realpathSync(directory), use);

/**
 * Reads, changes and replaces the list under one lock, so that two commands cannot undo each other. `then` runs under
 * the same lock once the list is stored.
 */
export function changeRemotes(
  directory: string,
  change: (hosts: RemoteHosts) => RemoteHosts,
  then?: (hosts: RemoteHosts) => void,
): RemoteHosts {
  // A change that is refused, such as an unknown name, creates no folder either.
  change(readRemotes(directory));
  makePrivateDirectory(directory, { recursive: true });
  return withRemotesLock(directory, () => {
    const before = readRemotes(directory);
    const after = change(before);
    if (formatRemoteHosts(after) !== formatRemoteHosts(before)) {
      const temporary = join(directory, `remotes-${randomUUID()}.tmp`);
      writeFileSync(temporary, formatRemoteHosts(after), {
        flag: "wx",
        mode: 0o600,
      });
      try {
        replaceFile(temporary, join(directory, REMOTES_FILE));
      } catch (error) {
        unlinkSync(temporary);
        throw error;
      }
    }
    then?.(after);
    return after;
  });
}

const sameRoutes = (left: RemoteHost, right: RemoteHost) =>
  left.routes.join() === right.routes.join();

/**
 * Stores a credential for `host`, the entry that the command started from. A prompt can stay open for long, and by then
 * the name may be gone or stand for another computer, also one behind the same routes.
 */
export function saveRemoteCredential(
  directory: string,
  host: RemoteHost,
  save: () => void,
) {
  const stored = () =>
    readRemotes(directory).remotes.find(({ name }) => name === host.name);
  const isSame = () => {
    const now = stored();
    return (
      now !== undefined &&
      sameRoutes(now, host) &&
      (host.confirmed_host_id === null ||
        now.confirmed_host_id === host.confirmed_host_id)
    );
  };
  const refuse = () =>
    new CliFailure(
      1,
      "runtime_error",
      `${host.name} was removed or got other routes or another host id while this command was running, so its credential was not stored. Check todo remote list and run the command again.`,
    );
  if (!isSame()) throw refuse();
  withRemotesLock(directory, () => {
    if (!isSame()) throw refuse();
    save();
  });
}

/**
 * Keeps what a command learned about `host`, the entry it started from, and returns the entry that is stored now, or
 * undefined when another command replaced it. Losing it only costs time, so a failure is dropped.
 */
export function rememberRoute(
  directory: string,
  host: RemoteHost,
  { last_route, confirmed_host_id, confirmed_build }: RouteMemory,
): RemoteHost | undefined {
  let replaced = false;
  try {
    const hosts = changeRemotes(directory, (hosts) => {
      const stored = findRemoteHost(hosts, host.name);
      // The same name can stand for another computer by now.
      replaced =
        !sameRoutes(stored, host) ||
        stored.confirmed_host_id !== host.confirmed_host_id ||
        stored.confirmed_build !== host.confirmed_build;
      if (replaced) return hosts;
      return replaceRemoteHost(hosts, {
        ...stored,
        last_route,
        confirmed_host_id: confirmed_host_id ?? stored.confirmed_host_id,
        confirmed_build: confirmed_build ?? stored.confirmed_build,
      });
    });
    return replaced ? undefined : findRemoteHost(hosts, host.name);
  } catch {
    // The command itself has already succeeded.
    return host;
  }
}

/** Where the credentials of a remote host live: beside the list, in a private folder of their own. */
export const remoteDatabase = (directory: string, name: string) =>
  join(directory, `remote-${name.toLowerCase()}`);

const restsFile = (directory: string, name: string) =>
  `${remoteDatabase(directory, name)}.cooldown.json`;
const decodeRests = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Record(
      Schema.String,
      Schema.Struct({
        strikes: Schema.Number,
        struck_at: Schema.Number,
        until: Schema.Number,
      }),
    ),
  ),
);

/** Which routes failed requests a moment ago, so that the next command does not run into them again. */
export function readRests(directory: string, name: string): RouteRests {
  try {
    return decodeRests(readFileSync(restsFile(directory, name), "utf8"));
  } catch {
    return {};
  }
}

/** Keeps it for the next command. It is worth a minute at most, so a folder that cannot be written loses it. */
export function saveRests(directory: string, name: string, rests: RouteRests) {
  const path = restsFile(directory, name);
  const temporary = `${path}-${randomUUID()}.tmp`;
  try {
    if (Object.keys(rests).length === 0) {
      rmSync(path, { force: true });
      return;
    }
    writeFileSync(temporary, `${JSON.stringify(rests)}\n`, {
      flag: "wx",
      mode: 0o600,
    });
    replaceFile(temporary, path);
  } catch {
    try {
      rmSync(temporary, { force: true });
    } catch {
      // Nothing was written.
    }
  }
}

export function forgetRemoteCredentials(directory: string, name: string) {
  rmSync(restsFile(directory, name), { force: true });
  rmSync(`${remoteDatabase(directory, name)}.credentials`, {
    recursive: true,
    force: true,
  });
}
