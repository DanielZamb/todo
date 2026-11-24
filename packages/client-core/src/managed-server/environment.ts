// The environment every server verb runs with (P2 36eba94c): the host's, without any TODO_* key, with HOME, PATH containing
// `/bin`, optional service label, and for an install/repair the database and port. Nothing else is added.
export type ServerEnvironment = {
  readonly base: Readonly<Record<string, string>>;
  readonly home: string;
  readonly path: string;
  readonly label?: string;
  readonly configuration?: { readonly database: string; readonly port: number };
};

/** Ensures `/bin` is in PATH so `launchctl` resolves by name while preserving any leading test entries. */
export function ensureBinInPath(path: string | undefined): string {
  const parts = (path ?? "")
    .split(":")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  if (!parts.includes("/bin")) parts.push("/bin");
  return parts.join(":");
}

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
  environment.PATH = ensureBinInPath(path);
  if (label !== undefined) environment.TODO_SERVICE_LABEL = label;
  if (configuration !== undefined) {
    environment.TODO_DB = configuration.database;
    environment.TODO_PORT = String(configuration.port);
  }
  return environment;
}
