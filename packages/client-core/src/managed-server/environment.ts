// The environment every server verb runs with (P2 36eba94c): the host's, without any TODO_* key, with HOME, PATH and the service's
// label set, and for an install or a repair the database and the port. Nothing else is added.
export type ServerEnvironment = {
  readonly base: Readonly<Record<string, string>>;
  readonly home: string;
  readonly path: string;
  readonly label: string;
  readonly configuration?: { readonly database: string; readonly port: number };
};

export function serverEnvironment({
  base,
  home,
  path,
  label,
  configuration,
}: ServerEnvironment): Record<string, string> {
  const environment: Record<string, string> = {};
  for (const [key, value] of Object.entries(base))
    if (!key.startsWith("TODO_")) environment[key] = value;
  environment.HOME = home;
  environment.PATH = path;
  environment.TODO_SERVICE_LABEL = label;
  if (configuration !== undefined) {
    environment.TODO_DB = configuration.database;
    environment.TODO_PORT = String(configuration.port);
  }
  return environment;
}
