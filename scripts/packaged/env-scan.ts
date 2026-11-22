export type EnvReads = {
  readonly names: ReadonlyArray<string>;
  /** A read whose variable name is not a literal, or a rest of a destructure. */
  readonly dynamic: ReadonlyArray<string>;
};

const source = String.raw`(?:process\.env|Bun\.env|import\.meta\.env)`;
const dotted = new RegExp(`${source}\\.([A-Za-z_][A-Za-z0-9_]*)`, "g");
const quoted = new RegExp(
  `${source}\\[\\s*(["'\`])([A-Za-z_][A-Za-z0-9_]*)\\1\\s*\\]`,
  "g",
);
const computed = new RegExp(`${source}\\[\\s*([^\\]"'\`\\s][^\\]]*)\\]`, "g");
const destructured = new RegExp(
  `\\{([^{}]*)\\}\\s*=\\s*${source}(?![A-Za-z0-9_.\\[])`,
  "g",
);
const fromNodeProcess = /from\s*["'](?:node:)?process["']/;
const bareEnv = /(?<![A-Za-z0-9_.$])env\.([A-Za-z_][A-Za-z0-9_]*)/g;

/**
 * Environment variables a source text reads: `process.env.X`, `Bun.env.X`,
 * `import.meta.env.X`, `env["X"]`, a destructure of any of them, and `env.X`
 * when the text imports `env` from node:process. A read the scan cannot name
 * is returned as dynamic so the caller can refuse it.
 */
export function scanEnvReads(text: string): EnvReads {
  const names = new Set<string>();
  const dynamic: string[] = [];
  for (const match of text.matchAll(dotted)) names.add(match[1] as string);
  for (const match of text.matchAll(quoted)) names.add(match[2] as string);
  for (const match of text.matchAll(computed))
    dynamic.push(`env[${(match[1] as string).trim()}]`);
  for (const match of text.matchAll(destructured)) {
    for (const part of (match[1] as string).split(",")) {
      const item = part.trim();
      if (item === "") continue;
      if (item.startsWith("...")) {
        dynamic.push(`{ ${item} } = env`);
        continue;
      }
      const name = item.split(/[:=]/)[0]?.trim();
      if (name) names.add(name);
    }
  }
  if (fromNodeProcess.test(text))
    for (const match of text.matchAll(bareEnv)) names.add(match[1] as string);
  return { names: [...names].sort(), dynamic };
}
