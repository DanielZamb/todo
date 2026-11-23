import { invalidArgs, runtimeFailure } from "../failures.ts";
import { reservedPorts } from "./contract-standins.ts";
import type { ManagedServerPorts } from "./ports.ts";

// The rules that say no before anything is copied, written or run (P2 36eba94c). Each is pure but for `refuseRealHome`, which asks
// the file port for the two real paths.

// The managed server is not installed into the person's own home folder until the switch to this app. There is no flag, no
// environment variable and no option for it: the only switch is this constant, and M8-6 flips it by a commit. A test pins it.
export const managedServerCutover = false;

export const realHomeMessage =
  "The managed server isn't installed into your own home folder yet. That comes with the switch to this app, and only you can decide when that happens.";

/** The refusal for a service whose HOME is the account's home, both as real paths, before the switch; nothing otherwise. */
export function realHomeRefusal(
  home: string,
  accountHome: string,
  cutover: boolean,
): string | undefined {
  return !cutover && home === accountHome ? realHomeMessage : undefined;
}

/** Throws the refusal when the service's HOME is the account's, by real path: `HOME=` and a link to the real home do not pass. */
export async function refuseRealHome(
  ports: Pick<ManagedServerPorts, "home" | "realHome" | "files">,
) {
  const resolve = (path: string) =>
    ports.files.realpath(path).then(normalizedPath, () => normalizedPath(path));
  const [home, accountHome] = await Promise.all([
    resolve(ports.home),
    resolve(ports.realHome()),
  ]);
  const refusal = realHomeRefusal(home, accountHome, managedServerCutover);
  if (refusal !== undefined)
    throw runtimeFailure("managed_server_refused", refusal);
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

const inside = (path: string, folder: string) =>
  path === folder || path.startsWith(`${folder}/`);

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
