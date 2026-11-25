// The client's requests for a public CLI call between two Driver steps, and the supervisor's answers
// (journeys.ts, Segment). The client prints `{"kind":"cli-request","n":1,"argv":[...]}` on its stdout; the
// supervisor runs the call where the Store is and writes `cli-done 1` to the client's stdin.
export type CliRequest = {
  readonly n: number;
  readonly argv: readonly string[];
};

export const cliDone = (n: number) => `cli-done ${n}`;

// The requests in the client's stdout that were not served yet, in order. A line still being written (it has
// no closing brace yet) waits for the next read.
export function newRequests(
  stdout: string,
  served: ReadonlySet<number>,
): CliRequest[] {
  const found: CliRequest[] = [];
  for (const line of stdout.split("\n")) {
    if (!line.includes('"kind":"cli-request"') || !line.endsWith("}")) continue;
    const request = JSON.parse(line) as CliRequest;
    if (!served.has(request.n)) found.push(request);
  }
  return found;
}

// `{id}` is the Task the seed made.
export const withTask = (argv: readonly string[], task: string) =>
  argv.map((arg) => (arg === "{id}" ? task : arg));

/** Substitutes `{id}` (previous Task of `currentRole`) and `{<role>}` tokens in CLI seed arguments. */
export function resolveSeedArgv(
  argv: readonly string[],
  ids: Readonly<Record<string, string>>,
  currentRole?: string,
): string[] {
  const currentId =
    currentRole !== undefined && ids[currentRole] !== undefined
      ? ids[currentRole]
      : Object.values(ids).at(-1);
  return argv.map((arg) => {
    const match = /^\{([a-z0-9-]+)\}$/u.exec(arg);
    if (!match) return arg;
    const token = match[1] as string;
    const resolved = token === "id" ? currentId : ids[token];
    if (resolved === undefined)
      throw new Error(`Unresolved CLI seed placeholder ${arg}`);
    return resolved;
  });
}
