import { isManagedServiceLabel, reservedPorts } from "@todo/contract/lifecycle";
import { invalidArgs, runtimeFailure } from "../failures.ts";
import type { ManagedServerFiles, ManagedServerPorts } from "./ports.ts";

// The rules that say no before anything is copied, written or run (P2 36eba94c). Each is pure but for `refuseRealHome` and
// `refuseRealHomeDatabase`, which ask the file port for canonical paths.

// The managed server installs into the person's own home folder after M8-6 cutover while still protecting legacy `.todo-cli` and
// `Application Support/Todo` folders. There is no CLI flag, environment variable, or option for it: the switch is this constant, and tests pin it.
export const managedServerCutover = true;

export const realHomeMessage =
  "The managed server isn't installed into your own home folder yet. That comes with the switch to this app, and only you can decide when that happens.";

export const realHomeDatabaseMessage =
  "Cannot point a managed server install at the legacy Todo-cli or Application Support Todo folder.";

/** The refusal for a service whose HOME is the account's home, both as real paths, before the switch; nothing otherwise. */
export function realHomeRefusal(
  home: string,
  accountHome: string,
  cutover: boolean,
): string | undefined {
  return !cutover && home === accountHome ? realHomeMessage : undefined;
}

/** An absolute path with `.`, `..` and repeated slashes resolved, by its text alone (no link is followed). */
export function normalizedPath(path: string): string {
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return `/${parts.join("/")}`;
}

/**
 * Resolves symlinks via `realpath` when the target exists, or resolves the deepest existing ancestor and re-attaches remaining
 * path segments so symlinks on parent folders (e.g. `/var` or a linked directory) cannot hide the real target.
 */
export async function canonicalPath(
  path: string,
  files: Pick<ManagedServerFiles, "realpath">,
): Promise<string> {
  const normalized = normalizedPath(path);
  try {
    return normalizedPath(await files.realpath(path));
  } catch {
    let cursor = normalized;
    const tail: string[] = [];
    while (cursor !== "/") {
      const slash = cursor.lastIndexOf("/");
      tail.unshift(cursor.slice(slash + 1));
      cursor = slash <= 0 ? "/" : cursor.slice(0, slash);
      try {
        const resolved = normalizedPath(await files.realpath(cursor));
        const prefix = resolved === "/" ? "" : resolved;
        return `${prefix}/${tail.join("/")}`;
      } catch {
        // Keep walking up until an ancestor resolves.
      }
    }
    return normalized;
  }
}

/** Throws `real_home_refused` when the service's HOME is the account's, by real path: `HOME=` and links to the real home fail pre-cutover. */
export async function refuseRealHome(
  ports: Pick<ManagedServerPorts, "home" | "realHome" | "files">,
  cutover: boolean = managedServerCutover,
) {
  const [home, accountHome] = await Promise.all([
    canonicalPath(ports.home, ports.files),
    canonicalPath(ports.realHome(), ports.files),
  ]);
  const refusal = realHomeRefusal(home, accountHome, cutover);
  if (refusal !== undefined) throw runtimeFailure("real_home_refused", refusal);
}

const inside = (path: string, folder: string) =>
  path === folder || path.startsWith(`${folder}/`);

/** Refuses installs whose database path resolves inside protected real-home folders (`.todo-cli` and `Application Support/Todo` post-cutover, plus `.todo` pre-cutover). */
export async function refuseRealHomeDatabase(
  database: string,
  ports: Pick<ManagedServerPorts, "realHome" | "files">,
  cutover: boolean = managedServerCutover,
) {
  const [resolvedDb, accountHome] = await Promise.all([
    canonicalPath(database, ports.files),
    canonicalPath(ports.realHome(), ports.files),
  ]);
  const prefix = accountHome === "/" ? "" : accountHome;
  const protectedFolders = cutover
    ? [`${prefix}/.todo-cli`, `${prefix}/Library/Application Support/Todo`]
    : [
        `${prefix}/.todo`,
        `${prefix}/.todo-cli`,
        `${prefix}/Library/Application Support/Todo`,
      ];
  if (protectedFolders.some((folder) => inside(resolvedDb, folder)))
    throw runtimeFailure("real_home_refused", realHomeDatabaseMessage);
}

/** Refuses any non-managed LaunchAgent label before touching files or child binaries. */
export function checkManagedLabel(label: string) {
  if (!isManagedServiceLabel(label))
    throw runtimeFailure(
      "managed_server_refused",
      `That LaunchAgent label (${JSON.stringify(label)}) is not ours. Only com.todo.server or com.todo.server.<suffix> is managed.`,
    );
}

const isPort = (port: number) =>
  Number.isInteger(port) && port >= 0 && port <= 65535;

/** A port from 0 to 65535 that is not one of the reserved two. */
export function checkPort(port: number) {
  if (!isPort(port) || (reservedPorts as readonly number[]).includes(port))
    throw invalidArgs(
      `Choose a port from 0 to 65535, other than ${reservedPorts.join(" and ")}.`,
    );
}

/** What an install is given: an absolute database path outside the old app's data folder, and a port that is not reserved. */
export function checkInstallInput(
  input: { readonly database: string; readonly port: number },
  home: string,
) {
  const { database, port } = input;
  if (!database.startsWith("/") || database.includes("\0"))
    throw invalidArgs("Choose an absolute database path.");
  checkPort(port);
  if (inside(normalizedPath(database), `${normalizedPath(home)}/.todo-cli`))
    throw invalidArgs(
      "That database path is inside the old app's data folder. Choose another path.",
    );
}

export const serverProgramName = "todo-server";
// The SQLite Engine sidecar the program loads from its own folder (ADR-0027); `@todo/store` owns the name, which client-core cannot import.
export const engineSidecarName = "libtodo-sqlite3.dylib";

/** Where the managed server's two files live: one folder in the rewrite's own home, never a candidate 15 path. */
export function serverDestination(home: string) {
  const directory = `${normalizedPath(home)}/.todo/server`;
  return {
    directory,
    program: `${directory}/${serverProgramName}`,
    sidecar: `${directory}/${engineSidecarName}`,
  };
}

/** Whether `executable` is the program in the managed folder: a repair copies files only there. */
export const isManagedProgram = (executable: string, home: string) =>
  normalizedPath(executable) === serverDestination(home).program;
