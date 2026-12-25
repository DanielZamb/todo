import { randomUUID } from "node:crypto";
import { readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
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
import { Schema } from "effect";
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
        stored.routes.join() !== host.routes.join() ||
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
