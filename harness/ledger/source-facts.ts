import { Schema } from "effect";
import type { Fact } from "./inventory.ts";

type Json = Schema.Json;
type ObjectValue = { readonly [key: string]: Json };

const isObject = (value: Json | undefined): value is ObjectValue =>
  !!value && typeof value === "object" && !Array.isArray(value);
export const object = (value: Json | undefined): ObjectValue =>
  isObject(value) ? value : {};
const array = (value: Json | undefined): readonly Json[] =>
  Array.isArray(value) ? value : [];
export const decodeJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Json),
);
export const slug = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
export const flagId = (command: string, flag: string) =>
  `cli.flag.${slug(command)}.${flag.startsWith("--") ? "" : "short-"}${slug(flag)}`;

export function operations(document: Json) {
  return Object.entries(object(object(document).paths)).flatMap(
    ([path, methods]) =>
      Object.entries(object(methods)).flatMap(([method, raw]) => {
        const spec = object(raw);
        return typeof spec.operationId !== "string"
          ? []
          : [
              {
                name: spec.operationId,
                id: `http.operation.${spec.operationId.toLowerCase()}`,
                route: `${method.toUpperCase()} ${path}`,
                responses: object(spec.responses),
              },
            ];
      }),
  );
}

export function flagFacts(fixture: Json): Fact[] {
  return Object.entries(object(object(fixture).commands)).flatMap(
    ([command, record]) => [
      { id: `cli.command.${slug(command)}`, value: command },
      ...array(object(record).flags).map((flag) => {
        if (typeof flag !== "string")
          throw new Error(`Invalid flag for ${command}`);
        return { id: flagId(command, flag), value: `${command} ${flag}` };
      }),
    ],
  );
}

export function serverCliFacts(source: string): Fact[] {
  const verbList = source.match(
    /command !== undefined\s*&&\s*!\[([^\]]+)\]\.includes\(command\)/u,
  )?.[1];
  const version = source.match(
    /if \(command === "(--[a-z-]+)" && process\.argv\.length === 3\) \{\s*process\.stdout\.write\([^;]+\);\s*return;\s*\}/u,
  )?.[1];
  const usage = source.match(/new Error\("(Usage: todo-server [^"]+)"\)/u)?.[1];
  if (!verbList || !version || !usage || !source.includes("Layer.launch("))
    throw new Error("Unrecognized candidate 15 todo-server argv dispatch");
  const verbs = Schema.decodeUnknownSync(
    Schema.fromJsonString(Schema.Array(Schema.String)),
  )(`[${verbList}]`);
  return [
    { id: "cli.server.serve", value: "todo-server" },
    { id: "cli.server.version", value: `todo-server ${version}` },
    ...verbs.map((verb) => ({
      id: `cli.server.${verb}`,
      value: `todo-server ${verb}`,
    })),
    { id: "cli.server.usage", value: usage },
  ];
}

export function helpFlags(text: string) {
  const flags = ["FLAGS", "GLOBAL FLAGS"].flatMap((name) => {
    const lines =
      text.match(
        new RegExp(`\\n${name}\\n([\\s\\S]*?)(?=\\n[A-Z][A-Z ]+\\n|$)`),
      )?.[1] ?? "";
    return lines
      .split("\n")
      .filter((line) => /^\s+--/.test(line))
      .flatMap((line) =>
        [...line.matchAll(/--[\w-]+|-[hv]\b/g)].map((match) => match[0]),
      );
  });
  return [...new Set(flags)].sort();
}

function pointerToken(key: string) {
  return key.replaceAll("~", "~0").replaceAll("/", "~1");
}

export function taskPaths(schema: Json | undefined, document: Json) {
  const paths = new Set<string>();
  function visit(
    value: Json | undefined,
    path: string,
    refs: readonly string[],
  ) {
    const node = object(value);
    const ref = node.$ref;
    if (
      typeof ref === "string" &&
      ref.startsWith("#/") &&
      !refs.includes(ref)
    ) {
      let target: Json | undefined = document;
      for (const key of ref.slice(2).split("/"))
        target =
          object(target)[key.replaceAll("~1", "/").replaceAll("~0", "~")];
      visit(target, path, [...refs, ref]);
    }
    const props = object(node.properties);
    if (
      "entity_version" in props &&
      "row_version" in props &&
      "title" in props &&
      "status" in props
    )
      paths.add(path || "/");
    for (const [key, child] of Object.entries(props))
      visit(child, `${path}/${pointerToken(key)}`, refs);
    if (node.items) visit(node.items, `${path}/[]`, refs);
    for (const keyword of ["allOf", "anyOf", "oneOf"])
      for (const member of array(node[keyword])) visit(member, path, refs);
  }
  visit(schema, "", []);
  return [...paths].sort();
}

export function httpTaskPaths(document: Json) {
  return operations(document).flatMap(({ name, responses }) =>
    Object.entries(responses).flatMap(([status, response]) => {
      const schema = object(
        object(object(response).content)["application/json"],
      ).schema;
      return taskPaths(schema, document).map((path) => ({
        name,
        status,
        path,
        value: `${name} ${status} ${path}`,
      }));
    }),
  );
}

export function cliTaskPaths(schemas: Json) {
  return Object.entries(object(schemas)).flatMap(([name, schema]) =>
    taskPaths(schema, schema ?? null).map((path) => ({
      name,
      path,
      value: `${name} ${path}`,
    })),
  );
}

export const versionId = (
  surface: "cli" | "http",
  name: string,
  status: string,
  path: string,
) =>
  [
    surface,
    "task-version",
    slug(name),
    status,
    path === "/"
      ? "body"
      : path
          .slice(1)
          .split("/")
          .map((part) => (part === "[]" ? "item" : slug(part)))
          .join("."),
  ]
    .filter(Boolean)
    .join(".");
