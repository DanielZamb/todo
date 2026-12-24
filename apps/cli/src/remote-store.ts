import { randomUUID } from "node:crypto";
import { readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  emptyRemoteHosts,
  findRemoteHost,
  formatRemoteHosts,
  parseRemoteHosts,
  type RemoteHosts,
  type RouteMemory,
  replaceRemoteHost,
} from "@todo/client-core";
import { makePrivateDirectory, replaceFile } from "@todo/private-files";
import { withSessionFileLock } from "./session-file-lock.ts";

export const REMOTES_FILE = "remotes.json";

/** Reads the stored remote hosts. It creates nothing. */
export function readRemotes(directory: string): RemoteHosts {
  let text: string;
  try {
    text = readFileSync(join(directory, REMOTES_FILE), "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return emptyRemoteHosts;
    throw error;
  }
  return parseRemoteHosts(text);
}

/** Reads, changes and replaces the list under one lock, so that two commands cannot undo each other. */
export function changeRemotes(
  directory: string,
  change: (hosts: RemoteHosts) => RemoteHosts,
): RemoteHosts {
  // A change that is refused, such as an unknown name, creates no folder either.
  change(readRemotes(directory));
  makePrivateDirectory(directory, { recursive: true });
  return withSessionFileLock(directory, () => {
    const before = readRemotes(directory);
    const after = change(before);
    if (formatRemoteHosts(after) === formatRemoteHosts(before)) return after;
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
    return after;
  });
}

/** Keeps what a finished command learned about the routes. Losing it only costs time, so a failure is dropped. */
export function rememberRoute(
  directory: string,
  name: string,
  { last_route, confirmed_build }: RouteMemory,
) {
  try {
    changeRemotes(directory, (hosts) => {
      const remote = findRemoteHost(hosts, name);
      return replaceRemoteHost(hosts, {
        ...remote,
        last_route:
          last_route !== null && remote.routes.includes(last_route)
            ? last_route
            : null,
        confirmed_build,
      });
    });
  } catch {
    // The command itself has already succeeded.
  }
}

/** Where the credentials of a remote host live: beside the list, in a private folder of their own. */
export const remoteDatabase = (directory: string, name: string) =>
  join(directory, `remote-${name.toLowerCase()}`);

export function forgetRemoteCredentials(directory: string, name: string) {
  rmSync(`${remoteDatabase(directory, name)}.credentials`, {
    recursive: true,
    force: true,
  });
}
