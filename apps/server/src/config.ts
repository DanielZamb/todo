import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

export function serverConfig(env: NodeJS.ProcessEnv) {
  const database = env.TODO_DB ?? join(homedir(), ".todo", "todo.db");
  if (!isAbsolute(database)) throw new Error("TODO_DB must be absolute");
  const value = env.TODO_PORT ?? "4311";
  const port = Number(value);
  if (
    !/^\d{1,5}$/u.test(value) ||
    port > 65535 ||
    port === 4310 ||
    port === 14310
  ) {
    throw new Error(
      "TODO_PORT must be a decimal port from 0 to 65535, excluding 4310 and 14310.",
    );
  }
  const allowedHosts = new Set(
    env.TODO_ALLOWED_HOSTS?.split(",")
      .map((host) => host.trim().toLowerCase())
      .filter(Boolean),
  );
  return { database: resolve(database), port, allowedHosts };
}
