import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

// P2 56ed3610: the CLI prints candidate 15's way, `encodeResponse(schema, value)`, a schema encode, so a key the schema
// does not name is not printed. `printJson` (output.ts) is that print. The raw `json(value)` it is built on prints whatever
// object it is handed, so nothing outside output.ts may call it or import it: a command that printed a decoded server object
// through it would print every field the server adds. This test reads the source of every module of the CLI.
const source = join(import.meta.dirname, "..", "src");

const withoutComments = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

/** What a module of the CLI does with the raw printer: a call, or an import of it from output.ts. */
const rawPrints = (text: string) => {
  const code = withoutComments(text);
  const found: string[] = [];
  for (const match of code.matchAll(/(?<![\w.$])json\s*\(/g))
    found.push(`calls json( at ${match.index}`);
  for (const match of code.matchAll(
    /import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*"\.\/output\.ts"/g,
  ))
    if (/(^|[\s,])(type\s+)?json(?=[\s,]|$)/.test(match[1] ?? ""))
      found.push(`imports json from output.ts at ${match.index}`);
  return found;
};

it.each([
  ["a call as an argument", "yield* write(json(value));", 1],
  ["a call that is returned", "return json(report);", 1],
  ["a call on a new line", "const text =\n  json(\n    value,\n  );", 1],
  ["the schema print", "return printJson(Report, value);", 0],
  ["a method of that name", "const body = await response.json();", 0],
  ["a longer name", "const rejson = (value: unknown) => rejson(value);", 0],
  ["a comment", "// json(report) is what it printed\nconst a = 1;", 0],
  ["a block comment", "/** prints with json(value) */\nconst a = 1;", 0],
  ["a format name", 'if (format === "json") return text;', 0],
  [
    "an import of the raw printer",
    'import { type Format, json } from "./output.ts";',
    1,
  ],
  [
    "an import on several lines",
    'import {\n  generatedAt,\n  json,\n  printJson,\n} from "./output.ts";',
    1,
  ],
  [
    "an import of the schema print",
    'import { type Format, printJson } from "./output.ts";',
    0,
  ],
  ["an import of another module", 'import { json } from "./other.ts";', 0],
] as const)("tells %s", (_name, text, expected) => {
  expect(rawPrints(text)).toHaveLength(expected);
});

const modules = readdirSync(source).filter((name) => name.endsWith(".ts"));

it("reads every module of the CLI", () => {
  expect(modules).toContain("output.ts");
  expect(modules).toContain("task-output.ts");
  expect(modules.length).toBeGreaterThan(20);
});

it("keeps the raw printer in output.ts, where printJson is built on it", () => {
  const output = readFileSync(join(source, "output.ts"), "utf8");
  expect(output).toMatch(/export const json = /);
  expect(output).toMatch(/export const printJson = /);
});

it.each(modules.filter((name) => name !== "output.ts"))(
  "%s prints no object raw",
  (name) => {
    expect(rawPrints(readFileSync(join(source, name), "utf8"))).toEqual([]);
  },
);
