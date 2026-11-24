import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { reservedPorts } from "@todo/contract";

const portMessage =
  "TODO_PORT must be a decimal port from 0 to 65535, excluding 4310 and 14310.";

const isReservedPort = (port: number) =>
  (reservedPorts as readonly number[]).includes(port);

/** A port the server may listen on, or that a service may be installed for. */
export const isAllowedPort = (port: number) =>
  Number.isInteger(port) && port >= 0 && port <= 65535 && !isReservedPort(port);

/** A TODO_PORT value: decimal digits only, and an allowed port. */
export function parsePort(value: string) {
  const port = Number(value);
  if (!/^\d{1,5}$/u.test(value) || !isAllowedPort(port))
    throw new Error(portMessage);
  return port;
}

export function serverConfig(env: NodeJS.ProcessEnv) {
  const database = env.TODO_DB ?? join(homedir(), ".todo", "todo.db");
  if (!isAbsolute(database)) throw new Error("TODO_DB must be absolute");
  const port = parsePort(env.TODO_PORT ?? "4311");
  const allowedHosts = new Set(
    env.TODO_ALLOWED_HOSTS?.split(",")
      .map((host) => host.trim().toLowerCase())
      .filter(Boolean),
  );
  const recordingEnabled = env.TODO_DIAGNOSTICS_RECORDING !== "0";
  return {
    database: resolve(database),
    port,
    allowedHosts,
    recordingEnabled,
  };
}
