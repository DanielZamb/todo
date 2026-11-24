import { invalidArgs } from "./output.ts";

// The input of `todo server …` (P2 36eba94c), before the managed-server module sees it. The module owns every rule about what a
// database path or a port may be; this only turns text into values and fills the defaults.
export const serverActions = [
  "status",
  "install",
  "update",
  "repair",
  "restart",
  "uninstall",
] as const;
export type ServerAction = (typeof serverActions)[number];

export const defaultServerPort = 4311;

/** `--port` text as a number: decimal digits only. Whether the number is allowed is the module's rule, not this one's. */
export function parsePortText(text: string) {
  if (!/^\d{1,5}$/u.test(text))
    throw invalidArgs("--port must be a whole number from 0 to 65535.");
  return Number(text);
}

/**
 * What `install` asks for. The database is `--db` (the shared flag that names the database), else `TODO_DB` as the server host reads it, else the rewrite's own
 * `<home>/.todo/todo.db`; the port is `--port`, else 4311.
 */
export function installRequest({
  database,
  port,
  env,
  home,
}: {
  readonly database: string | undefined;
  readonly port: string | undefined;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly home: string;
}) {
  return {
    database: database ?? env.TODO_DB ?? `${home}/.todo/todo.db`,
    port: port === undefined ? defaultServerPort : parsePortText(port),
  };
}
